import { resolveMissingPortrait } from '../Battle/plugins/dynamicEntities/portraitResolver.js';
import { dynamicState } from '../Battle/plugins/dynamicEntities/state.js';
import type { ForgeOptions } from '../Battle/plugins/dynamicEntities/index.js';
import type { BattlePlugin } from '../Battle/plugins/types.js';
import { createBuiltinPlugins, composePromptPatches, type ResolvedModBundle } from '../Battle/mods/index.js';
import type { AgentEvent, AgentTool } from '@earendil-works/pi-agent-core';
import type { TextContent, ImageContent } from '@earendil-works/pi-ai';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter, baseEncounterSchema, customEncounterSchema } from '../Battle/encounters/createCustomEncounter.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { createAgentActivityForwarder } from '../web/battleActivity.js';
import type { ActivityListener } from '../web/battleActivity.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import type { AgentPromptPatch } from './prompts/promptCustomization.js';
import { buildForgeAgentPrompt } from './prompts/forgeAgentPrompt.js';
import { buildSetupAgentPrompt } from './prompts/setupAgentPrompt.js';
import { AiCallLog } from './telemetry/aiCallLog.js';
import { getAgentStats, setAgentLog, trackAgentMetrics } from './telemetry/aiMetrics.js';
import { jsonResult } from './tools/toolHelpers.js';

export interface SetupParticipant {
    key: string;
    name: string;
    teamId: string;
    controller: 'player' | 'agent';
    portraitUrl?: string;
}

interface SetupOptions extends Pick<ForgeOptions, 'forgeAgentFactory' | 'forgeSystemPrompt' | 'portraitResolver'> {
    createAgent?: typeof createDeepSeekAgent;
    logDirectory?: string;
    onActivity?: ActivityListener;
    onAgentEvent?: (event: AgentEvent) => void;
    setupPromptPatch?: AgentPromptPatch;
    plugins?: readonly BattlePlugin[];
    resolvedMods?: ResolvedModBundle;
    participants?: readonly SetupParticipant[];
    timeoutMs?: number;
}

export function prepareEncounter(description: string, options: SetupOptions = {}): Promise<Encounter> {
    const setupPromptPatch = composePromptPatches(options.setupPromptPatch, options.resolvedMods?.setupPromptPatches ?? []);
    return prepareEncounterWithPatch(description, { ...options, setupPromptPatch });
}

// Web 建局前已按加载顺序合成补丁；此入口直接使用本局的最终规则。
export async function prepareEncounterWithPatch(description: string, {
    createAgent = createDeepSeekAgent,
    logDirectory,
    onActivity,
    onAgentEvent,
    setupPromptPatch,
    participants,
    resolvedMods,
    forgeAgentFactory = createAgent,
    forgeSystemPrompt,
    portraitResolver,
    plugins = resolvedMods
        ? createBuiltinPlugins(resolvedMods.enabledPluginIds, resolvedMods, {
            forgeAgentFactory,
            forgeSystemPrompt: forgeSystemPrompt ?? buildForgeAgentPrompt(setupPromptPatch),
            portraitResolver,
        })
        : [],
    timeoutMs = 1_200_000,
}: SetupOptions = {}): Promise<Encounter> {
    if (!description.trim()) throw new Error('战斗描述不能为空');
    let encounter: Encounter | undefined;
    let lastToolError: string | undefined;
    const submitEncounter: AgentTool<typeof customEncounterSchema> = {
        name: 'submit_encounter',
        label: '提交开战配置',
        description: '提交地图、角色、技能和开局的物品、装备与状态，每个单位按行动顺序出现一次。',
        parameters: plugins.some(plugin => plugin.id === 'builtin.dynamic-entities') ? customEncounterSchema : baseEncounterSchema,
        async execute(_toolCallId, input, signal) {
            signal?.throwIfAborted();
            if (encounter) throw new Error('开战配置已提交');
            if (participants) {
                const submitted = new Map(input.units.map(unit => [unit.unitKey, unit]));
                if (submitted.size !== input.units.length || submitted.size !== participants.length) {
                    const expectedKeys = participants.map(person => `${person.key}（${person.name}）`).join('、');
                    throw new Error(`请为参战名单中的每个人使用指定的 unitKey 提交一次，期望 unitKey：${expectedKeys}。`);
                }
                const mismatches: string[] = [];
                for (const person of participants) {
                    const unit = submitted.get(person.key);
                    if (!unit) {
                        mismatches.push(`缺少 unitKey="${person.key}"（${person.name}）`);
                        continue;
                    }
                    if (unit.name !== person.name) {
                        mismatches.push(`unitKey="${person.key}" 的 name 应为 "${person.name}"，实际为 "${unit.name}"`);
                    }
                    if (unit.teamId !== person.teamId) {
                        mismatches.push(`「${person.name}」(${person.key}) 的 teamId 应为 "${person.teamId}"，实际为 "${unit.teamId}"`);
                    }
                    if (unit.controller !== person.controller) {
                        mismatches.push(`「${person.name}」(${person.key}) 的 controller 应为 "${person.controller}"，实际为 "${unit.controller}"`);
                    }
                }
                if (mismatches.length > 0) {
                    throw new Error(`参战资料校验失败：${mismatches.join('；')}。请原样使用参战资料中的字段值。`);
                }
            }
            const portraitUrls = new Map<string, string>();
            for (const person of participants ?? []) {
                if (person.portraitUrl) portraitUrls.set(person.key, person.portraitUrl);
            }
            const prepared = createCustomEncounter(input, portraitUrls, plugins, resolvedMods);
            if (portraitResolver) {
                const blueprints = dynamicState(prepared.world)?.blueprints.units;
                const resolvedPortraitUrls = new Map(prepared.portraitUrls ?? []);
                for (let index = 0; index < prepared.world.units.length; index++) {
                    const unit = prepared.world.units[index]!;
                    const unitInput = input.units[index];
                    await resolveMissingPortrait(unit, {
                        name: unit.name,
                        kind: 'unit',
                        portraitTags: unitInput?.portraitTags,
                    }, portraitResolver, signal);
                    if (unit.portraitUrl) resolvedPortraitUrls.set(unit.id, unit.portraitUrl);
                    const original = unit.initialBlueprintKey && blueprints?.get(unit.initialBlueprintKey);
                    if (original && unit.portraitUrl) original.portraitUrl = unit.portraitUrl;
                }
                prepared.portraitUrls = resolvedPortraitUrls;
                signal?.throwIfAborted();
            }
            encounter = prepared;
            return jsonResult({ accepted: true });
        },
    };
    const needsPortraitTags = !participants || participants.some(person => !person.portraitUrl);
    const groups = plugins.flatMap(plugin => plugin.getPromptGroups?.('setup') ?? []);
    const agent = trackAgentMetrics(createAgent(buildSetupAgentPrompt(setupPromptPatch, needsPortraitTags, groups), [submitEncounter]));
    let setupError: string | null = null;
    const log = new AiCallLog(logDirectory, () => ({
        agentRole: 'setup',
        phase: encounter?.world.battleState.phase ?? 'preparing',
        error: setupError,
    }));
    console.log('开局 Agent 日志：' + log.path);
    const stopLogging = setAgentLog(agent, log);
    agent.toolExecution = 'sequential';
    let turns = 0;
    agent.finishTurn = () => {
        turns += 1;
        if (encounter || turns >= 3) return { action: 'end' };
    };
    const forwardActivity = onActivity ? createAgentActivityForwarder('setup', onActivity) : undefined;
    const unsubscribe = agent.subscribe(event => {
        onAgentEvent?.(event);
        forwardActivity?.(event);
        if (event.type === 'tool_execution_end' && event.isError) {
            const content: (TextContent | ImageContent)[] = event.result.content;
            lastToolError = content.find(block => block.type === 'text')?.text;
        }
    });
    let timedOut = false;
    const timeout = setTimeout(() => {
        timedOut = true;
        agent.abort();
    }, timeoutMs);
    onActivity?.({ type: 'activity_start', scope: 'setup', label: '正在构建战场与角色…' });
    try {
        log.recordPlayerInput(description);
        await agent.prompt(description);
        if (timedOut) throw new Error(`开局 Agent 请求超时（${timeoutMs / 1000} 秒）`);
        if (agent.state.errorMessage) throw new Error('开局 Agent 运行中断：' + agent.state.errorMessage);
        if (!encounter) throw new Error(lastToolError || '开局 Agent 未提交有效战斗配置');
        new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
        onActivity?.({ type: 'activity_end', scope: 'setup' });
        return encounter;
    } catch (error) {
        setupError = error instanceof Error ? error.message : String(error);
        onActivity?.({ type: 'activity_end', scope: 'setup', error: setupError });
        throw error;
    } finally {
        clearTimeout(timeout);
        unsubscribe();
        stopLogging();
        log.close(getAgentStats(agent));
    }
}
