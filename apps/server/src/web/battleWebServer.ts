import { buildAssistantSystemPrompt } from '../Agent/prompts/assistantSystemPrompt.js';
import { LocalModStore, parsePluginConfig } from './localModStore.js';
import { resolveModBundle, availableBuiltinIds, composePromptPatches } from '../Battle/mods/index.js';
import { sanitizeAgentPromptPatch, type AgentPromptPatch } from '../Agent/prompts/promptCustomization.js';
import { buildDecisionAgentSystemPrompt } from '../Agent/prompts/decisionAgentSystemPrompt.js';
import type { PluginHost } from '../Battle/plugins/index.js';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDeepSeekAgent } from '../Agent/createDeepSeekAgent.js';
import { Agent } from '@earendil-works/pi-agent-core';
import { createWorldAgentWithPatch } from '../Agent/createWorldAgent.js';
import { prepareEncounterWithPatch } from '../Agent/prepareEncounter.js';
import { createNodePf2ePortraitResolver } from '../Battle/content/portraits/loadNodePf2eIndex.js';
import { AiCallLog } from '../Agent/telemetry/aiCallLog.js';
import { getAgentStats, setAgentLog, trackAgentMetrics } from '../Agent/telemetry/aiMetrics.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { BattleStreamEvent } from './battleActivity.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from './battlePageSession.js';
import type { BattleAction, BattleViewSnapshot, WebBattleDecisionAiRuntime, WebBattleRuntime } from './battlePageSession.js';

const defaultPublicDirectory = fileURLToPath(new URL('../../../battle-ui/', import.meta.url));
const mediaTypes = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'],
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.webp', 'image/webp'],
    ['.avif', 'image/avif'],
    ['.gif', 'image/gif'],
    ['.svg', 'image/svg+xml'],
]);

type DecisionAiMode = NonNullable<WebBattleDecisionAiRuntime['defaultMode']>;

export function createLoggedBattleRuntime(encounter: Encounter, agent: Agent, logDirectory?: string, decisionAiMode?: DecisionAiMode,
    assistantPromptPatch?: AgentPromptPatch): WebBattleRuntime {
    trackAgentMetrics(agent);
    const { world } = encounter;
    const flow = new BattleFlow(world);
    const log = new AiCallLog(logDirectory, () => ({
        round: world.battleState.round,
        phase: world.battleState.phase,
        currentUnitId: flow.currentUnitId,
    }));
    const subscriptions = new Map([[agent, setAgentLog(agent, log)]]);
    const decisionAi: WebBattleDecisionAiRuntime | undefined = decisionAiMode === undefined ? undefined : {
        defaultMode: decisionAiMode,
        buildSystemPrompt: (battle, spec) => buildDecisionAgentSystemPrompt(battle, spec),
        agentFactory: (prompt, tools) => trackAgentMetrics(createDeepSeekAgent(prompt, tools, process.env.DECISION_AI_MODEL)),
        onAgentCreated(decisionAgent) {
            if (decisionAgent instanceof Agent) subscriptions.set(decisionAgent, setAgentLog(decisionAgent, log));
        },
    };
    console.log('网页战斗日志：' + log.path);
    return {
        agent,
        decisionAi,
        assistant: {
            agentFactory: (prompt, tools) => trackAgentMetrics(createDeepSeekAgent(prompt, tools,
                process.env.ASSISTANT_MODEL ?? agent.state.model.id)),
            buildSystemPrompt: battle => buildAssistantSystemPrompt(battle, assistantPromptPatch),
            trackAgent(assistantAgent) {
                if (!(assistantAgent instanceof Agent)) return undefined;
                trackAgentMetrics(assistantAgent);
                const unsubscribe = setAgentLog(assistantAgent, log);
                subscriptions.set(assistantAgent, unsubscribe);
                return () => {
                    unsubscribe();
                    subscriptions.delete(assistantAgent);
                };
            },
        },
        recordPlayerInput: text => log.recordPlayerInput(text),
        async close() {
            const stats = getAgentStats(agent);
            for (const [tracked, unsubscribe] of subscriptions) {
                unsubscribe();
                if (tracked === agent) continue;
                const other = getAgentStats(tracked);
                for (const field of ['calls', 'failedCalls', 'missingUsageCalls', 'totalTokens', 'outputTokens', 'totalDurationMs'] as const) {
                    stats[field] += other[field];
                }
            }
            stats.averageDurationMs = stats.calls ? stats.totalDurationMs / stats.calls : 0;
            stats.outputTokensPerSecond = stats.totalDurationMs ? stats.outputTokens * 1000 / stats.totalDurationMs : 0;
            subscriptions.clear();
            log.close(stats);
        },
    };
}

function createLiveRuntime(encounter: Encounter, battlePromptPatch?: AgentPromptPatch, mode?: DecisionAiMode,
    assistantPromptPatch?: AgentPromptPatch): WebBattleRuntime {
    const agent = createWorldAgentWithPatch(encounter.world, encounter, battlePromptPatch);
    const enabled = process.env.DECISION_AI_ENABLED === '1' || mode === 'auto' || mode === 'all_npcs';
    return createLoggedBattleRuntime(encounter, agent, undefined, enabled ? mode ?? 'auto' : undefined, assistantPromptPatch);
}

export function createBattleWebServer({
    publicDirectory = defaultPublicDirectory,
    modsDirectory,
    createRuntime = createLiveRuntime,
    prepareFromDescription = prepareEncounterWithPatch,
}: {
    publicDirectory?: string;
    modsDirectory?: string;
    createRuntime?: typeof createLiveRuntime;
    prepareFromDescription?: typeof prepareEncounterWithPatch;
} = {}) {
    const modStore = new LocalModStore(modsDirectory);
    let battle: BattlePageSession | undefined;
    let unsubscribeBattle: (() => void) | undefined;
    let startingBattle = false;
    let runningOpeningTurn = false;
    const streamClients = new Set<ServerResponse>();
    const keepaliveTimer = setInterval(() => {
        for (const client of streamClients) {
            if (!client.writableEnded) client.write(': keepalive\n\n');
        }
    }, 15_000);
    keepaliveTimer.unref();

    function writeStreamEvent(client: ServerResponse, event: BattleStreamEvent<BattleViewSnapshot | null>): void {
        if (client.writableEnded) {
            streamClients.delete(client);
            return;
        }
        try {
            client.write(`data: ${JSON.stringify(event)}\n\n`);
        } catch {
            streamClients.delete(client);
        }
    }

    function broadcastStreamEvent(event: BattleStreamEvent<BattleViewSnapshot | null>): void {
        for (const client of streamClients) {
            writeStreamEvent(client, event);
        }
    }

    const server = createServer((request, response) => {
        void handleRequest(request, response).catch(error => {
            if (response.headersSent) {
                response.end();
                return;
            }
            const requestError = error instanceof WebBattleError ? error : new WebBattleError(500, '战斗服务器请求失败');
            if (requestError.status === 500) console.error(error);
            sendJson(response, requestError.status, { error: requestError.message, battle: battle?.view ?? null });
        });
    });
    server.requestTimeout = 0;
    server.on('close', () => {
        clearInterval(keepaliveTimer);
        for (const client of streamClients) {
            if (!client.writableEnded) client.end();
        }
        streamClients.clear();
        unsubscribeBattle?.();
        unsubscribeBattle = undefined;
        void battle?.close();
    });

    async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
        validateRequestOrigin(request);
        const { pathname } = new URL(request.url ?? '/', 'http://localhost');
        if (pathname === '/api/mods' && request.method === 'GET') {
            sendJson(response, 200, modStore.getState());
            return;
        }
        if (pathname === '/api/mods/import' && request.method === 'POST') {
            const raw = await readJson(request, 1024 * 1024);
            sendJson(response, 200, modStore.importMod(isRecord(raw) && 'package' in raw ? raw.package : raw));
            return;
        }
        if (pathname === '/api/mods/config' && request.method === 'PUT') {
            sendJson(response, 200, modStore.updateConfig(await readJson(request, 64 * 1024)));
            return;
        }
        if (pathname.startsWith('/api/mods/') && request.method === 'DELETE') {
            let id: string;
            try { id = decodeURIComponent(pathname.slice('/api/mods/'.length)); }
            catch { throw new WebBattleError(400, 'MOD ID 编码无效'); }
            sendJson(response, 200, modStore.removeImportedMod(id));
            return;
        }
        if (pathname === '/api/battle/stream') {
            if (request.method !== 'GET') throw new WebBattleError(405, '此接口支持 GET');
            response.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-store',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no',
                'X-Content-Type-Options': 'nosniff',
            });
            response.flushHeaders();
            streamClients.add(response);
            request.on('close', () => {
                streamClients.delete(response);
            });
            if (startingBattle && !runningOpeningTurn) {
                writeStreamEvent(response, { type: 'activity_start', scope: 'setup', label: '正在构建战场与角色…' });
            } else {
                writeStreamEvent(response, { type: 'battle_sync', battle: battle?.view ?? null });
            }
            return;
        }
        if (pathname === '/api/battle' || pathname === '/api/battle/start') {
            if (request.method === 'GET' && pathname === '/api/battle') {
                sendJson(response, 200, { battle: battle?.view ?? null });
                return;
            }
            if (request.method !== 'POST') throw new WebBattleError(405, '此接口支持 GET 和 POST');
            if (startingBattle || battle?.busy) throw new WebBattleError(409, '战斗正在开局或结算，请等待当前操作完成');
            startingBattle = true;
            try {
                const input = await readBattleStart(request);
                const resolvedMods = input.pluginConfig === undefined ? modStore.resolveForBattle()
                    : resolveModBundle(parsePluginConfig(input.pluginConfig), availableBuiltinIds);
                const setupPromptPatch = composePromptPatches(input.setupPromptPatch, resolvedMods.setupPromptPatches);
                const battlePromptPatch = composePromptPatches(input.battlePromptPatch, resolvedMods.battlePromptPatches);
                let newBattle: BattlePageSession;
                try {
                    const encounter = await prepareFromDescription(input.description, {
                        resolvedMods, setupPromptPatch,
                        portraitResolver: createNodePf2ePortraitResolver(),
                        onActivity: event => broadcastStreamEvent(event as BattleStreamEvent<BattleViewSnapshot | null>),
                    });
                    const runtime = createRuntime(encounter, battlePromptPatch, input.decisionAiMode, input.assistantPromptPatch);
                    newBattle = new BattlePageSession(encounter, runtime);
                } catch (error) {
                    throw new WebBattleError(503, error instanceof Error ? error.message : '无法创建战斗会话');
                }
                const previousBattle = battle;
                unsubscribeBattle?.();
                battle = newBattle;
                unsubscribeBattle = newBattle.subscribe(event => broadcastStreamEvent(event));
                void previousBattle?.close();
                runningOpeningTurn = true;
                await newBattle.start();
                sendJson(response, 200, { battle: newBattle.view });
            } finally {
                runningOpeningTurn = false;
                startingBattle = false;
            }
            return;
        }
        if (pathname === '/api/battle/action') {
            if (request.method !== 'POST') throw new WebBattleError(405, '此接口支持 POST');
            const { battleId, revision, action } = parseCommand(await readJson(request), battle?.pluginHost);
            const handlesOpeningTurn = runningOpeningTurn
                && ['assistantChat', 'assistantAbort', 'assistantClear', 'answerQuestion', 'setDecisionAiControl', 'setAllDecisionAiControl', 'settle'].includes(action.kind);
            if (startingBattle && !handlesOpeningTurn && action.kind !== 'rollback' && action.kind !== 'toggleCheckpointPin') {
                throw new WebBattleError(409, '正在准备新战斗，请等待开局完成');
            }
            const activeBattle = battle;
            if (!activeBattle || activeBattle.id !== battleId) throw new WebBattleError(409, '当前战斗已更换，请查看最新战斗');
            const { accepted } = await activeBattle.startAction(revision, action);
            sendJson(response, accepted ? 202 : 200, {
                battle: activeBattle.view,
                ...(accepted ? { accepted: true } : {}),
            });
            return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') throw new WebBattleError(405, '此路径支持 GET 和 HEAD');
        await sendAsset(response, pathname, publicDirectory, request.method === 'HEAD');
    }

    return server;
}

function validateRequestOrigin(request: IncomingMessage): void {
    const host = request.headers.host;
    if (!host || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(host)) {
        throw new WebBattleError(403, '请从本机地址打开战斗页');
    }
    const origin = request.headers.origin;
    if ((origin && origin !== 'http://' + host) || request.headers['sec-fetch-site'] === 'cross-site') {
        throw new WebBattleError(403, '请从战斗页面提交操作');
    }
}

function sendJson(response: ServerResponse, status: number, body: object): void {
    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });
    response.end(JSON.stringify(body));
}

async function sendAsset(response: ServerResponse, pathname: string, directory: string, headOnly: boolean): Promise<void> {
    let assetPath: string;
    try {
        assetPath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
    } catch {
        throw new WebBattleError(400, '资源路径无效');
    }
    const contentType = assetPath === 'assets/portraits/pf2e-index.json' || assetPath === 'assets/props/props.json'
        ? 'application/json; charset=utf-8'
        : mediaTypes.get(extname(assetPath).toLowerCase());
    if (!contentType || assetPath.includes('\\') || assetPath.includes('\0')
        || (assetPath.includes('/') && !assetPath.startsWith('assets/') && !assetPath.startsWith('src/'))) {
        throw new WebBattleError(404, '找不到资源');
    }

    let data: Buffer;
    try {
        const realDirectory = await realpath(directory);
        const requestedPath = resolve(realDirectory, assetPath);
        if (!isWithinDirectory(realDirectory, requestedPath)) throw new WebBattleError(404, '找不到资源');
        const realPath = await realpath(requestedPath);
        if (!isWithinDirectory(realDirectory, realPath)) throw new WebBattleError(404, '找不到资源');
        data = await readFile(realPath);
    } catch (error) {
        if (error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(String(error.code))) {
            throw new WebBattleError(404, '找不到资源');
        }
        throw error;
    }

    response.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': data.byteLength,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });
    response.end(headOnly ? undefined : data);
}

function isWithinDirectory(directory: string, filePath: string): boolean {
    const relativePath = relative(directory, filePath);
    return relativePath !== '' && relativePath !== '..' && !relativePath.startsWith('..' + sep) && !isAbsolute(relativePath);
}

async function readBattleStart(request: IncomingMessage) {
    if (!request.headers['transfer-encoding'] && Number(request.headers['content-length'] ?? 0) === 0) {
        throw new WebBattleError(400, '开局需要非空的 description 文本');
    }
    const input = await readJson(request, 64 * 1024);
    if (!isRecord(input) || !isId(input.description)) {
        throw new WebBattleError(400, '开局需要非空的 description 文本');
    }
    const mode = input.decisionAiMode;
    if (mode !== undefined && mode !== 'off' && mode !== 'auto' && mode !== 'all_npcs') {
        throw new WebBattleError(400, '无效的 decisionAiMode');
    }
    const decisionAiMode: DecisionAiMode | undefined = mode;
    return {
        decisionAiMode,
        description: input.description,
        pluginConfig: input.pluginConfig,
        assistantPromptPatch: input.assistantPromptPatch === undefined ? undefined : sanitizeAgentPromptPatch(input.assistantPromptPatch),
        setupPromptPatch: input.setupPromptPatch === undefined ? undefined : sanitizeAgentPromptPatch(input.setupPromptPatch),
        battlePromptPatch: input.battlePromptPatch === undefined ? undefined : sanitizeAgentPromptPatch(input.battlePromptPatch),
    };
}

async function readJson(request: IncomingMessage, maxBytes = 4096): Promise<unknown> {
    if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        throw new WebBattleError(415, '战斗请求需要 application/json');
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) {
            request.resume();
            throw new WebBattleError(413, '战斗请求数据太大');
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw new WebBattleError(400, '战斗请求 JSON 无效');
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value);
}

function isId(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function parseCommand(value: unknown, host?: PluginHost): { battleId: string; revision: number | undefined; action: BattleAction } {
    if (!isRecord(value) || !isId(value.battleId) || !isRecord(value.action)) {
        throw new WebBattleError(400, '战斗操作需要 battleId、revision 和 action');
    }
    const { battleId, revision, action } = value;
    const parsed = parseBattleAction(action, host);
    if (parsed.kind === 'rollback') return { battleId, revision: undefined, action: parsed };
    if (!isInteger(revision) || revision < 0) throw new WebBattleError(400, '战斗操作需要有效的 revision');
    return { battleId, revision, action: parsed };
}
