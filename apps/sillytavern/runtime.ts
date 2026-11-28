import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { attachOperationScheduling } from '../server/src/Agent/attachOperationScheduling.js';
import { prepareEncounter } from '../server/src/Agent/prepareEncounter.js';
import { buildBattleSystemPrompt } from '../server/src/Agent/prompts/battleSystemPrompt.js';
import { createBattleTools } from '../server/src/Agent/tools/createBattleTools.js';
import { createGetWorldStateTool } from '../server/src/Agent/tools/getWorldStateTool.js';
import type { ActivityListener } from '../server/src/web/battleActivity.js';
import { BattlePageSession, WebBattleError } from '../server/src/web/battlePageSession.js';
import type { BattleAction } from '../server/src/web/battlePageSession.js';
import { BattleCallLog } from './battle-call-log.js';
import { formatBattleRecord } from './battle-record.js';
import type { BattleLogEntry } from './battle-record.js';

export interface ModelSettings {
    baseUrl: string;
    apiKey: string;
    model: string;
}

function createAgentFactory(settings: ModelSettings, signal: AbortSignal) {
    const baseUrl = new URL(settings.baseUrl.trim());
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(baseUrl.hostname);
    if ((baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && isLocal))
        || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
        throw new Error('API 地址须使用 HTTPS 或本机 HTTP，且不能包含凭据、查询字符串或片段');
    }
    baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    const apiKey = settings.apiKey.trim();
    const modelId = settings.model.trim();
    if (!apiKey || !modelId) throw new Error('请填写模型名称和 API 密钥');

    const models = createModels();
    models.setProvider(deepseekProvider());
    const template = models.getModel('deepseek', 'deepseek-flash');
    if (!template) throw new Error('无法加载 DeepSeek 配置');
    const model = {
        ...template,
        id: modelId,
        name: modelId,
        baseUrl: baseUrl.href.replace(/\/$/, ''),
    };
    return (systemPrompt: string, tools: AgentTool[]) => new Agent({
        initialState: { model, thinkingLevel: 'high', systemPrompt, tools },
        getApiKey: async () => apiKey,
        streamFn: (requestedModel, context, options) => models.streamSimple(requestedModel, context, {
            ...options,
            signal: options?.signal ? AbortSignal.any([signal, options.signal]) : signal,
        }),
    });
}

export async function createBattle(
    description: string,
    settings: ModelSettings,
    signal: AbortSignal,
    onActivity?: ActivityListener,
) {
    signal.throwIfAborted();
    const createAgent = createAgentFactory(settings, signal);
    const log = new BattleCallLog(settings.apiKey.trim());
    let stopSetupLogging: (() => void) | undefined;
    const encounter = await prepareEncounter(description, {
        onActivity,
        createAgent(systemPrompt, tools) {
            const agent = createAgent(systemPrompt, tools);
            stopSetupLogging = log.trackAgent(agent, 'setup');
            return agent;
        },
    }).finally(() => stopSetupLogging?.());
    signal.throwIfAborted();

    const { world } = encounter;
    const agent = attachOperationScheduling(createAgent(
        buildBattleSystemPrompt(encounter),
        [createGetWorldStateTool(world), ...createBattleTools(world)],
    ));
    const stopBattleLogging = log.trackAgent(agent, 'battle', () => ({
        round: world.battleState.round,
        phase: world.battleState.phase,
    }));
    const openingUnits = world.units.map(unit => ({ id: unit.id, name: unit.name, teamId: unit.teamId }));
    const battleLogs: BattleLogEntry[] = [];
    const pendingOperationRounds = new Map<string, number>();
    const unsubscribe = agent.subscribe(event => {
        if (event.type === 'tool_execution_start' && event.toolName === 'execute_operations') {
            pendingOperationRounds.set(event.toolCallId, world.battleState.round);
            return;
        }
        if (event.type !== 'tool_execution_end' || event.toolName !== 'execute_operations') return;
        const operationStartRound = pendingOperationRounds.get(event.toolCallId) ?? world.battleState.round;
        pendingOperationRounds.delete(event.toolCallId);
        if (event.isError || event.result.details?.status !== 'committed') return;
        const narration = event.result.details.narration;
        if (typeof narration === 'string' && narration.trim()) {
            battleLogs.push({ round: operationStartRound, text: narration.trim() });
        }
    });
    const session = new BattlePageSession(encounter, {
        agent,
        recordPlayerInput: text => log.write('player_input', { text }),
        async close() {
            unsubscribe();
            stopBattleLogging();
            log.write('session_end', { phase: world.battleState.phase, reason: world.battleState.endReason });
        },
    });
    log.write('battle_start', { battleId: session.id, title: encounter.title, participants: openingUnits });
    return {
        session,
        logJsonl: () => log.toJsonl(),
        record: () => {
            const view = session.view;
            const logs = battleLogs.length > 0
                ? battleLogs
                : view.narrations.map(entry => ({ round: 0, text: entry.text }));
            return formatBattleRecord({
                title: encounter.title,
                playerUnitIds: view.playerUnitIds,
                openingUnits,
                finalUnits: view.units,
                logs,
                endReason: view.endReason,
            });
        },
    };
}

function readAction(value: unknown): BattleAction {
    if (typeof value !== 'object' || value === null || !('kind' in value)) {
        throw new WebBattleError(400, '无法识别棋盘操作');
    }
    switch (value.kind) {
        case 'move':
            if ('x' in value && 'y' in value && typeof value.x === 'number' && typeof value.y === 'number'
                && Number.isInteger(value.x) && Number.isInteger(value.y)) {
                return { kind: value.kind, x: value.x, y: value.y };
            }
            break;
        case 'skill':
            if ('skillId' in value && 'targetUnitId' in value
                && typeof value.skillId === 'string' && typeof value.targetUnitId === 'string') {
                return { kind: value.kind, skillId: value.skillId, targetUnitId: value.targetUnitId };
            }
            break;
        case 'endTurn':
        case 'continue':
            return { kind: value.kind };
    }
    throw new WebBattleError(400, '无法识别棋盘操作');
}

export async function boardRequest(session: BattlePageSession | undefined, path: string, options?: RequestInit) {
    if (path === '/api/battle' && !options?.method) return Response.json({ battle: session?.view ?? null });
    if (path !== '/api/battle/action' || options?.method !== 'POST') return Response.json({}, { status: 404 });
    try {
        const command: unknown = typeof options.body === 'string' ? JSON.parse(options.body) : null;
        if (!session || typeof command !== 'object' || command === null || !('battleId' in command)
            || command.battleId !== session.id || !('revision' in command) || typeof command.revision !== 'number'
            || !('action' in command)) {
            throw new WebBattleError(409, '战斗状态已更换，请查看当前棋盘');
        }
        await session.act(command.revision, readAction(command.action));
        return Response.json({ battle: session.view });
    } catch (error) {
        return Response.json({
            battle: session?.view ?? null,
            error: error instanceof Error ? error.message : '棋盘操作失败',
        }, { status: error instanceof WebBattleError ? error.status : 500 });
    }
}
