import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent } from '@earendil-works/pi-agent-core';
import { createWorldAgent } from '../Agent/createWorldAgent.js';
import { prepareEncounter } from '../Agent/prepareEncounter.js';
import { buildCustomEncounterPrompt } from '../Agent/prompts/customEncounterPrompt.js';
import { buildGoblinAmbushPrompt } from '../Agent/prompts/goblinAmbushScenarioPrompt.js';
import { AiCallLog } from '../Agent/telemetry/aiCallLog.js';
import { getAgentStats, setAgentLog, trackAgentMetrics } from '../Agent/telemetry/aiMetrics.js';
import { shutdownAgentRaindrop } from '../Agent/telemetry/raindrop.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createGoblinAmbush } from '../Battle/encounters/goblinAmbush.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { BattlePageSession, WebBattleError } from './battlePageSession.js';
import type { BattleAction, WebBattleRuntime } from './battlePageSession.js';

const defaultPublicDirectory = fileURLToPath(new URL('../../../../final/', import.meta.url));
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

export function createLoggedBattleRuntime(encounter: Encounter, agent: Agent, logDirectory?: string): WebBattleRuntime {
    trackAgentMetrics(agent);
    const { world } = encounter;
    const flow = new BattleFlow(world);
    const log = new AiCallLog(logDirectory, () => ({
        round: world.battleState.round,
        phase: world.battleState.phase,
        currentUnitId: flow.currentUnitId,
    }));
    const stopLogging = setAgentLog(agent, log);
    console.log('网页战斗日志：' + log.path);
    return {
        agent,
        recordPlayerInput: text => log.recordPlayerInput(text),
        async close() {
            stopLogging();
            try {
                log.close(getAgentStats(agent));
            } finally {
                await shutdownAgentRaindrop(agent);
            }
        },
    };
}

function createLiveRuntime(encounter: Encounter, source: 'preset' | 'description'): WebBattleRuntime {
    const prompt = source === 'preset' ? buildGoblinAmbushPrompt(encounter) : buildCustomEncounterPrompt(encounter);
    const agent = createWorldAgent(encounter.world, prompt);
    return createLoggedBattleRuntime(encounter, agent);
}

export function createBattleWebServer({
    publicDirectory = defaultPublicDirectory,
    createRuntime = createLiveRuntime,
    prepareFromDescription = prepareEncounter,
}: {
    publicDirectory?: string;
    createRuntime?: typeof createLiveRuntime;
    prepareFromDescription?: (description: string) => Promise<Encounter>;
} = {}) {
    let battle: BattlePageSession | undefined;
    let startingBattle = false;

    const server = createServer((request, response) => {
        void handleRequest(request, response).catch(error => {
            const requestError = error instanceof WebBattleError ? error : new WebBattleError(500, '战斗服务器请求失败');
            if (requestError.status === 500) console.error(error);
            sendJson(response, requestError.status, { error: requestError.message, battle: battle?.view ?? null });
        });
    });
    server.on('close', () => void battle?.close());

    async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
        validateRequestOrigin(request);
        const { pathname } = new URL(request.url ?? '/', 'http://localhost');
        if (pathname === '/api/battle') {
            if (request.method === 'GET') {
                sendJson(response, 200, { battle: battle?.view ?? null });
                return;
            }
            if (request.method !== 'POST') throw new WebBattleError(405, '此接口支持 GET 和 POST');
            if (startingBattle || battle?.busy) throw new WebBattleError(409, '战斗正在开局或结算，请等待当前操作完成');
            startingBattle = true;
            try {
                const description = await readBattleDescription(request);
                let newBattle: BattlePageSession;
                try {
                    const encounter = description === undefined ? createGoblinAmbush() : await prepareFromDescription(description);
                    const runtime = createRuntime(encounter, description === undefined ? 'preset' : 'description');
                    newBattle = new BattlePageSession(encounter, runtime);
                } catch (error) {
                    throw new WebBattleError(503, error instanceof Error ? error.message : '无法创建战斗会话');
                }
                const previousBattle = battle;
                battle = newBattle;
                void previousBattle?.close();
                await newBattle.start();
                sendJson(response, 200, { battle: newBattle.view });
            } finally {
                startingBattle = false;
            }
            return;
        }
        if (pathname === '/api/battle/action') {
            if (request.method !== 'POST') throw new WebBattleError(405, '此接口支持 POST');
            const { battleId, revision, action } = parseCommand(await readJson(request));
            if (startingBattle) throw new WebBattleError(409, '正在准备新战斗，请等待开局完成');
            const activeBattle = battle;
            if (!activeBattle || activeBattle.id !== battleId) throw new WebBattleError(409, '当前战斗已更换，请查看最新战斗');
            await activeBattle.act(revision, action);
            sendJson(response, 200, { battle: activeBattle.view });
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
    const contentType = mediaTypes.get(extname(assetPath).toLowerCase());
    if (!contentType || assetPath.includes('\\') || assetPath.includes('\0')
        || (assetPath.includes('/') && !assetPath.startsWith('assets/'))) {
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

async function readBattleDescription(request: IncomingMessage): Promise<string | undefined> {
    if (!request.headers['transfer-encoding'] && Number(request.headers['content-length'] ?? 0) === 0) {
        return undefined;
    }
    const input = await readJson(request, 64 * 1024);
    if (!isRecord(input) || !isId(input.description)) {
        throw new WebBattleError(400, '开局需要非空的 description 文本');
    }
    return input.description;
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

function parseCommand(value: unknown): { battleId: string; revision: number; action: BattleAction } {
    if (!isRecord(value) || !isId(value.battleId) || !isInteger(value.revision) || value.revision < 0 || !isRecord(value.action)) {
        throw new WebBattleError(400, '战斗操作需要 battleId、revision 和 action');
    }
    const { battleId, revision, action } = value;
    return { battleId, revision, action: parseAction(action) };
}

function parseAction(action: Record<string, unknown>): BattleAction {
    switch (action.kind) {
        case 'move':
            if (isInteger(action.x) && isInteger(action.y)) return { kind: 'move', x: action.x, y: action.y };
            break;
        case 'skill':
            if (isId(action.skillId) && isId(action.targetUnitId)) {
                return { kind: 'skill', skillId: action.skillId, targetUnitId: action.targetUnitId };
            }
            break;
        case 'endTurn':
        case 'continue':
            return { kind: action.kind };
    }
    throw new WebBattleError(400, '战斗操作类型或参数无效');
}
