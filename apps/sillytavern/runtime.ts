import { resolveModBundle, availableBuiltinIds, composePromptPatches, type PluginRuntimeConfig } from '../server/src/Battle/mods/index.js';
export { BUILTIN_PLUGIN_DESCRIPTORS, validateModPackage, resolveModBundle, composePromptPatches } from '../server/src/Battle/mods/index.js';
import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import type { Api, Model } from '@earendil-works/pi-ai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { googleProvider } from '@earendil-works/pi-ai/providers/google';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { attachOperationScheduling } from '../server/src/Agent/attachOperationScheduling.js';
import { prepareEncounter } from '../server/src/Agent/prepareEncounter.js';
import type { SetupParticipant } from '../server/src/Agent/prepareEncounter.js';
import {
    battleSystemPromptGroups,
    buildBattleRulesPrompt,
    buildBattleSystemPrompt,
} from '../server/src/Agent/prompts/battleSystemPrompt.js';
import {
    buildDecisionAgentRulesPrompt,
    buildDecisionAgentSystemPrompt,
    decisionAgentSystemPromptGroups,
} from '../server/src/Agent/prompts/decisionAgentSystemPrompt.js';
import { setupAgentPromptGroups } from '../server/src/Agent/prompts/definitions/setupAgentPromptGroups.js';
import {
    compactAgentPromptPatch,
    sanitizeAgentPromptPatch,
} from '../server/src/Agent/prompts/promptCustomization.js';
import type {
    AgentPromptPatch,
    PromptAgentRole,
    PromptGroupTemplate,
    PromptPresetOverrides,
} from '../server/src/Agent/prompts/promptCustomization.js';
import { buildSetupAgentRulesPrompt } from '../server/src/Agent/prompts/setupAgentPrompt.js';
import { createBattleTools } from '../server/src/Agent/tools/createBattleTools.js';
import { createGetWorldStateTool } from '../server/src/Agent/tools/getWorldStateTool.js';
import type { ActivityListener } from '../server/src/web/battleActivity.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from '../server/src/web/battlePageSession.js';
import type { BattleAction } from '../server/src/web/battlePageSession.js';
import { BattleCallLog } from './battle-call-log.js';
import { formatBattleRecord } from './battle-record.js';
import type { BattleLogEntry } from './battle-record.js';

export { prepareDestinyBattle } from './destiny-battle.js';

export type ProviderType = 'openai-compat' | 'deepseek' | 'anthropic' | 'google' | 'openrouter' | 'openai';
export type PresetThinkingLevel = 'off' | 'low' | 'medium' | 'high';

const SETUP_TIMEOUT_MS = 300_000;

export interface ModelSettings {
    provider?: ProviderType;
    baseUrl: string;
    apiKey: string;
    model: string;
    thinkingLevel?: PresetThinkingLevel;
}

export interface BattleModelConfig {
    setup: ModelSettings;
    battle: ModelSettings;
    decisionAi?: ModelSettings;
}

const DEFAULT_BASE_URLS: Record<ProviderType, string> = {
    'openai-compat': 'https://api.openai.com/v1',
    deepseek: 'https://api.deepseek.com',
    anthropic: 'https://api.anthropic.com',
    google: 'https://generativelanguage.googleapis.com/v1beta',
    openrouter: 'https://openrouter.ai/api/v1',
    openai: 'https://api.openai.com/v1',
};

function normalizeBaseUrl(rawUrl: string, provider: ProviderType): string {
    const trimmed = (rawUrl || DEFAULT_BASE_URLS[provider] || '').trim();
    if (!trimmed) throw new Error('请填写 API 地址');
    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error('API 地址格式不正确，请包含 https:// 或 http://');
    }
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal))
        || parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('API 地址须使用 HTTPS 或本机 HTTP，且不能包含凭据、查询字符串或片段');
    }
    parsed.pathname = parsed.pathname
        .replace(/\/+$/, '')
        .replace(/\/chat\/completions$/, '')
        .replace(/\/responses$/, '')
        .replace(/\/messages$/, '');
    return parsed.href.replace(/\/$/, '');
}

function createRegisteredModels() {
    const models = createModels();
    models.setProvider(deepseekProvider());
    models.setProvider(openaiProvider());
    models.setProvider(anthropicProvider());
    models.setProvider(googleProvider());
    models.setProvider(openrouterProvider());
    return models;
}

function buildModelFromSettings(
    models: ReturnType<typeof createRegisteredModels>,
    settings: ModelSettings,
): { model: Model<Api>; apiKey: string; thinkingLevel: PresetThinkingLevel } {
    const provider: ProviderType = settings.provider ?? 'openai-compat';
    const baseUrl = normalizeBaseUrl(settings.baseUrl, provider);
    const apiKey = settings.apiKey.trim();
    const modelId = settings.model.trim();
    const thinkingLevel: PresetThinkingLevel = settings.thinkingLevel ?? 'high';
    if (!apiKey || !modelId) throw new Error('请填写模型名称和 API 密钥');

    const enableReasoning = thinkingLevel !== 'off';

    if (provider === 'deepseek') {
        const template = models.getModel('deepseek', modelId) ?? models.getModel('deepseek', 'deepseek-flash');
        if (!template) throw new Error('无法加载 DeepSeek 模型模板');
        return {
            apiKey,
            thinkingLevel,
            model: {
                ...template,
                id: modelId,
                name: modelId,
                baseUrl,
                reasoning: enableReasoning,
            },
        };
    }

    if (provider === 'openai-compat') {
        // 复用 openai-completions 协议，但移除 DeepSeek 专属 compat 以最大程度兼容各类中转站与 OpenAI 兼容服务。
        const template = models.getModel('deepseek', 'deepseek-flash');
        if (!template) throw new Error('无法加载 OpenAI 兼容协议模板');
        return {
            apiKey,
            thinkingLevel,
            model: {
                ...template,
                id: modelId,
                name: modelId,
                api: 'openai-completions',
                provider: 'deepseek',
                baseUrl,
                reasoning: enableReasoning,
                thinkingLevelMap: undefined,
                compat: {
                    supportsStore: false,
                    supportsDeveloperRole: false,
                    maxTokensField: 'max_tokens',
                    supportsStrictMode: false,
                },
            },
        };
    }

    if (provider === 'openai') {
        const existing = models.getModel('openai', modelId) ?? models.getModels('openai').find(m => m.api === 'openai-responses');
        if (!existing) throw new Error('无法加载 OpenAI 模型模板');
        return {
            apiKey,
            thinkingLevel,
            model: {
                ...existing,
                id: modelId,
                name: modelId,
                baseUrl,
                reasoning: enableReasoning,
            },
        };
    }

    if (provider === 'anthropic') {
        const existing = models.getModel('anthropic', modelId) ?? models.getModels('anthropic')[0];
        if (!existing) throw new Error('无法加载 Anthropic 模型模板');
        return {
            apiKey,
            thinkingLevel,
            model: {
                ...existing,
                id: modelId,
                name: modelId,
                baseUrl,
                reasoning: enableReasoning,
            },
        };
    }

    if (provider === 'google') {
        const existing = models.getModel('google', modelId) ?? models.getModels('google')[0];
        if (!existing) throw new Error('无法加载 Google Gemini 模型模板');
        return {
            apiKey,
            thinkingLevel,
            model: {
                ...existing,
                id: modelId,
                name: modelId,
                baseUrl,
                reasoning: enableReasoning,
            },
        };
    }

    // openrouter
    const existing = models.getModel('openrouter', modelId)
        ?? models.getModels('openrouter').find(m => m.api === 'openai-completions')
        ?? models.getModels('openrouter')[0];
    if (!existing) throw new Error('无法加载 OpenRouter 模型模板');
    return {
        apiKey,
        thinkingLevel,
        model: {
            ...existing,
            id: modelId,
            name: modelId,
            api: 'openai-completions',
            baseUrl,
            reasoning: enableReasoning,
        },
    };
}

function createAgentFactory(settings: ModelSettings, signal: AbortSignal) {
    const models = createRegisteredModels();
    const { model, apiKey, thinkingLevel } = buildModelFromSettings(models, settings);
    return (systemPrompt: string, tools: AgentTool[]) => new Agent({
        initialState: { model, thinkingLevel, systemPrompt, tools },
        getApiKey: async () => apiKey,
        streamFn: (requestedModel, context, options) => models.streamSimple(requestedModel, context, {
            ...options,
            signal: options?.signal ? AbortSignal.any([signal, options.signal]) : signal,
        }),
    });
}

function isBattleModelConfig(value: ModelSettings | BattleModelConfig): value is BattleModelConfig {
    return typeof value === 'object' && value !== null && 'setup' in value && 'battle' in value;
}

function extractModelIdsFromPayload(payload: unknown): string[] {
    if (typeof payload !== 'object' || payload === null) return [];
    const ids: string[] = [];
    const record = payload as Record<string, unknown>;
    const list = Array.isArray(record.data)
        ? record.data
        : Array.isArray(record.models)
            ? record.models
            : Array.isArray(payload)
                ? payload
                : [];
    for (const item of list) {
        if (typeof item === 'string' && item.trim()) {
            ids.push(item.trim());
            continue;
        }
        if (typeof item !== 'object' || item === null) continue;
        const entry = item as Record<string, unknown>;
        if (typeof entry.id === 'string' && entry.id.trim()) {
            ids.push(entry.id.trim());
        } else if (typeof entry.name === 'string' && entry.name.trim()) {
            const methods = Array.isArray(entry.supportedGenerationMethods) ? entry.supportedGenerationMethods : null;
            if (methods && !methods.includes('generateContent')) continue;
            ids.push(entry.name.trim().replace(/^models\//, ''));
        }
    }
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

export async function fetchProviderModels(
    settings: Pick<ModelSettings, 'provider' | 'baseUrl' | 'apiKey'>,
    signal?: AbortSignal,
): Promise<string[]> {
    const provider: ProviderType = settings.provider ?? 'openai-compat';
    const baseUrl = normalizeBaseUrl(settings.baseUrl, provider);
    const apiKey = settings.apiKey.trim();
    if (!apiKey) throw new Error('请先填写 API 密钥再获取模型列表');

    const timeoutSignal = AbortSignal.timeout(20_000);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const candidates: Array<{ url: string; headers: Record<string, string> }> = [];
    if (provider === 'google') {
        const prefix = /\/v\d(?:beta)?$/.test(baseUrl) ? baseUrl : `${baseUrl}/v1beta`;
        candidates.push({
            url: `${prefix}/models?key=${encodeURIComponent(apiKey)}&pageSize=200`,
            headers: { accept: 'application/json', 'x-goog-api-key': apiKey },
        });
    } else if (provider === 'anthropic') {
        const prefix = /\/v1$/.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
        candidates.push({
            url: `${prefix}/models?limit=100`,
            headers: {
                accept: 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true',
            },
        });
    } else {
        const headers = { accept: 'application/json', authorization: `Bearer ${apiKey}` };
        candidates.push({ url: `${baseUrl}/models`, headers });
        if (!/\/v\d[^/]*$/.test(baseUrl)) {
            candidates.push({ url: `${baseUrl}/v1/models`, headers });
        }
    }

    let lastError = '无法获取模型列表';
    for (const candidate of candidates) {
        try {
            const response = await fetch(candidate.url, { headers: candidate.headers, signal: combinedSignal });
            if (!response.ok) {
                const errText = await response.text().catch(() => '');
                lastError = `接口返回 HTTP ${response.status}${errText ? `：${errText.slice(0, 120)}` : ''}`;
                if (response.status === 404) continue;
                throw new Error(lastError);
            }
            const body: unknown = await response.json();
            const list = extractModelIdsFromPayload(body);
            if (list.length === 0) throw new Error('接口返回成功，但模型列表为空，请手动输入模型名称');
            return list;
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
                throw new Error('获取模型列表超时或已取消');
            }
            if (error instanceof TypeError) {
                throw new Error('网络请求被拦截（可能是跨域 CORS 限制或 API 地址不可达），可直接在输入框手动填写模型名');
            }
            lastError = error instanceof Error ? error.message : String(error);
            if (!lastError.includes('HTTP 404')) throw error;
        }
    }
    throw new Error(lastError);
}

export async function testModelConnection(
    settings: ModelSettings,
    signal?: AbortSignal,
): Promise<{ latencyMs: number; reply: string }> {
    const models = createRegisteredModels();
    const { model, apiKey, thinkingLevel } = buildModelFromSettings(models, settings);
    const timeoutSignal = AbortSignal.timeout(25_000);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const startedAt = performance.now();
    const stream = await models.streamSimple(
        model,
        {
            messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }],
        },
        {
            apiKey,
            maxTokens: 16,
            reasoning: thinkingLevel === 'off' ? undefined : thinkingLevel,
            signal: combinedSignal,
        },
    );
    const message = await stream.result();
    if (message.stopReason === 'error' || message.errorMessage) {
        throw new Error(message.errorMessage || '模型返回错误');
    }
    const reply = message.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map(block => block.text)
        .join('')
        .trim();
    return {
        latencyMs: Math.round(performance.now() - startedAt),
        reply: reply || 'OK',
    };
}

export interface PromptAgentTemplate {
    role: PromptAgentRole;
    label: string;
    dynamicTailHint: string;
    groups: PromptGroupTemplate[];
}

const SETUP_ADVANCED_GROUPS = new Set(['encounter_setup']);
const BATTLE_ADVANCED_GROUPS = new Set(['execution', 'operation']);
const DECISION_ADVANCED_GROUPS = new Set(['observation', 'referee_protocol']);

const DECISION_TAIL = '本场场景与该决策 AI 的专属人设/关系/常用语档案';

export function getDefaultPromptTemplates(): Record<PromptAgentRole, PromptAgentTemplate> {
    return {
        decision_ai: {
            role: 'decision_ai',
            label: '独立决策 AI（NPC 玩家）',
            dynamicTailHint: `开战时由程序自动附加：${DECISION_TAIL}`,
            groups: decisionAgentSystemPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: DECISION_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
        setup: {
            role: 'setup',
            label: '开局组装 AI（Setup Agent）',
            dynamicTailHint: '开战时由程序自动附加：可用地图、头像素材与物品/装备/状态目录 JSON',
            groups: setupAgentPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: SETUP_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
        battle: {
            role: 'battle',
            label: '战斗裁判 AI（Battle Agent）',
            dynamicTailHint: '开战时由程序自动附加：本场遭遇标题、场景描述、先攻顺序与参战角色 roster JSON',
            groups: battleSystemPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: BATTLE_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
    };
}

export function compactPromptPresetOverrides(overrides?: PromptPresetOverrides): PromptPresetOverrides {
    return {
        decision_ai: compactAgentPromptPatch(decisionAgentSystemPromptGroups, overrides?.decision_ai),
        setup: compactAgentPromptPatch(setupAgentPromptGroups, overrides?.setup),
        battle: compactAgentPromptPatch(battleSystemPromptGroups, overrides?.battle),
    };
}

export function previewSystemPrompt(agentRole: PromptAgentRole, patch?: AgentPromptPatch): string {
    const sanitized = sanitizeAgentPromptPatch(patch);
    if (agentRole === 'setup') {
        const rules = buildSetupAgentRulesPrompt(sanitized);
        return `${rules}\n\n[程序运行时自动附加：可用地图、素材与内容目录 JSON]`;
    }
    if (agentRole === 'decision_ai') {
        return `${buildDecisionAgentRulesPrompt(sanitized)}\n\n[程序运行时自动附加：${DECISION_TAIL}]`;
    }
    const rules = buildBattleRulesPrompt(sanitized);
    return `${rules}\n\n[程序运行时自动附加：本场遭遇 { title, scene, turnOrder, roster } JSON]`;
}

export async function prepareBattle(description: string, options: Parameters<typeof prepareEncounter>[1] = {}, pluginConfig?: PluginRuntimeConfig) {
    if (!pluginConfig) return prepareEncounter(description, options);
    const resolvedMods = resolveModBundle(pluginConfig, availableBuiltinIds);
    return prepareEncounter(description, { ...options, resolvedMods });
}

export interface BattleRuntimeOptions {
    decisionAi?: { mode?: 'off' | 'auto' | 'all_npcs' };
    onActivity?: ActivityListener;
    promptOverrides?: PromptPresetOverrides;
    participants?: readonly SetupParticipant[];
    pluginConfig?: PluginRuntimeConfig;
}

export async function createBattleRuntime(
    description: string,
    settingsOrConfig: ModelSettings | BattleModelConfig,
    signal: AbortSignal,
    { onActivity, promptOverrides, participants, pluginConfig, decisionAi }: BattleRuntimeOptions = {},
) {
    signal.throwIfAborted();
    const config: BattleModelConfig = isBattleModelConfig(settingsOrConfig)
        ? settingsOrConfig
        : { setup: settingsOrConfig, battle: settingsOrConfig };
    const setupPromptPatch = promptOverrides?.setup ? sanitizeAgentPromptPatch(promptOverrides.setup) : undefined;
    const battlePromptPatch = promptOverrides?.battle ? sanitizeAgentPromptPatch(promptOverrides.battle) : undefined;
    const createSetupAgent = createAgentFactory(config.setup, signal);
    const createBattleAgent = createAgentFactory(config.battle, signal);
    const mode = decisionAi?.mode;
    const createDecisionAgent = mode === 'auto' || mode === 'all_npcs'
        ? createAgentFactory(config.decisionAi ?? config.battle, signal)
        : undefined;
    const decisionAiPromptPatch = sanitizeAgentPromptPatch(promptOverrides?.decision_ai);
    const log = new BattleCallLog([config.setup.apiKey, config.battle.apiKey, config.decisionAi?.apiKey ?? '']);
    let stopSetupLogging: (() => void) | undefined;
    const encounter = await prepareBattle(description, {
        onActivity,
        setupPromptPatch,
        participants,
        timeoutMs: SETUP_TIMEOUT_MS,
        forgeAgentFactory: createSetupAgent,
        createAgent(systemPrompt, tools) {
            const agent = createSetupAgent(systemPrompt, tools);
            stopSetupLogging = log.trackAgent(agent, 'setup');
            return agent;
        },
    }, pluginConfig).finally(() => stopSetupLogging?.());
    signal.throwIfAborted();

    const { world } = encounter;
    const patch = composePromptPatches(battlePromptPatch, world.resolvedMods?.battlePromptPatches ?? []);
    const agent = attachOperationScheduling(createBattleAgent(
        buildBattleSystemPrompt(encounter, patch, world.pluginHost.getPromptGroups('battle')),
        [createGetWorldStateTool(world), ...createBattleTools(world)],
    ));
    const stopBattleLogging = log.trackAgent(agent, 'battle', () => ({
        round: world.battleState.round,
        phase: world.battleState.phase,
    }));
    const openingUnits = world.units.map(unit => ({ id: unit.id, name: unit.name, teamId: unit.teamId }));
    const battleLogs: BattleLogEntry[] = [];
    let activeOperationStartRound = world.battleState.round;
    const unsubscribe = agent.subscribe(event => {
        if (event.type !== 'tool_execution_update' || event.toolName !== 'execute_operations') return;
        const details = event.partialResult?.details;
        if (details?.operationEvent === 'operation_start') {
            activeOperationStartRound = world.battleState.round;
            return;
        }
        if (details?.operationEvent !== 'operation_committed') return;
        const narration = details.narration;
        if (typeof narration === 'string' && narration.trim()) {
            battleLogs.push({ round: activeOperationStartRound, text: narration.trim() });
        }
    });
    const decisionLogSubscriptions: Array<() => void> = [];
    const session = new BattlePageSession(encounter, {
        agent,
        decisionAi: createDecisionAgent && {
            agentFactory: createDecisionAgent,
            defaultMode: mode,
            buildSystemPrompt: (battle, spec) => buildDecisionAgentSystemPrompt(battle, spec, decisionAiPromptPatch),
            onAgentCreated(decisionAgent, spec) {
                if (decisionAgent instanceof Agent) {
                    decisionLogSubscriptions.push(log.trackAgent(decisionAgent, 'decision_ai', () => ({
                        agentId: spec.id, agentName: spec.name,
                        round: world.battleState.round, phase: world.battleState.phase,
                    })));
                }
            },
            recordSpeech: speech => log.write('decision_ai_speech', { agentRole: 'decision_ai', ...speech }),
        },
        captureLogCursor: () => battleLogs.length,
        restoreLogCursor(cursor) { battleLogs.length = Math.min(battleLogs.length, cursor); },
        recordPlayerInput: text => log.write('player_input', { text }),
        async close() {
            unsubscribe();
            stopBattleLogging();
            for (const stop of decisionLogSubscriptions.splice(0)) stop();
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
                onFormatBattleRecord: record => world.pluginHost.emitFormatBattleRecord(world, record),
                playerUnitIds: view.playerUnitIds,
                openingUnits,
                finalUnits: view.units,
                logs,
                speeches: view.speeches,
                endReason: view.endReason,
            });
        },
    };
}

export function createBattle(
    description: string,
    settingsOrConfig: ModelSettings | BattleModelConfig,
    signal: AbortSignal,
    onActivity?: ActivityListener,
    promptOverrides?: PromptPresetOverrides,
    participants?: readonly SetupParticipant[],
    pluginConfig?: PluginRuntimeConfig,
    decisionAi?: BattleRuntimeOptions['decisionAi'],
) {
    return createBattleRuntime(description, settingsOrConfig, signal, { onActivity, promptOverrides, participants, pluginConfig, decisionAi });
}

export async function boardRequest(session: BattlePageSession | undefined, path: string, options?: RequestInit) {
    if (path === '/api/battle' && !options?.method) return Response.json({ battle: session?.view ?? null });
    if (path !== '/api/battle/action' || options?.method !== 'POST') return Response.json({}, { status: 404 });
    try {
        const command: unknown = typeof options.body === 'string' ? JSON.parse(options.body) : null;
        if (!session || typeof command !== 'object' || command === null || !('battleId' in command)
            || command.battleId !== session.id
            || !('action' in command)) {
            throw new WebBattleError(409, '战斗状态已更换，请查看当前棋盘');
        }
        const action = parseBattleAction(command.action, session.pluginHost);
        const revision = 'revision' in command && typeof command.revision === 'number' ? command.revision : undefined;
        if (action.kind !== 'rollback' && revision === undefined) throw new WebBattleError(409, '战斗操作需要有效的 revision');
        const { accepted } = await session.startAction(revision, action);
        return Response.json(
            { battle: session.view, ...(accepted ? { accepted: true } : {}) },
            { status: accepted ? 202 : 200 },
        );
    } catch (error) {
        return Response.json({
            battle: session?.view ?? null,
            error: error instanceof Error ? error.message : '棋盘操作失败',
        }, { status: error instanceof WebBattleError ? error.status : 500 });
    }
}
