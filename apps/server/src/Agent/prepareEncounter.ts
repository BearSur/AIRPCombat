import type { AgentEvent, AgentTool } from '@earendil-works/pi-agent-core';
import type { TextContent, ImageContent } from '@earendil-works/pi-ai';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter, customEncounterSchema } from '../Battle/encounters/createCustomEncounter.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { createAgentActivityForwarder } from '../web/battleActivity.js';
import type { ActivityListener } from '../web/battleActivity.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import { buildSetupAgentPrompt } from './prompts/setupAgentPrompt.js';
import { AiCallLog } from './telemetry/aiCallLog.js';
import { getAgentStats, setAgentLog, trackAgentMetrics } from './telemetry/aiMetrics.js';
import { shutdownAgentRaindrop, trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { jsonResult } from './tools/toolHelpers.js';

export async function prepareEncounter(description: string, {
    createAgent = createDeepSeekAgent,
    logDirectory,
    onActivity,
    onAgentEvent,
}: {
    createAgent?: typeof createDeepSeekAgent;
    logDirectory?: string;
    onActivity?: ActivityListener;
    onAgentEvent?: (event: AgentEvent) => void;
} = {}): Promise<Encounter> {
    if (!description.trim()) throw new Error('战斗描述不能为空');
    let encounter: Encounter | undefined;
    let lastToolError: string | undefined;
    const submitEncounter: AgentTool<typeof customEncounterSchema> = {
        name: 'submit_encounter',
        label: '提交开战配置',
        description: '提交地图、角色、技能和开局的物品、装备与状态，每个单位按行动顺序出现一次。',
        parameters: customEncounterSchema,
        async execute(_toolCallId, input, signal) {
            signal?.throwIfAborted();
            if (encounter) throw new Error('开战配置已提交');
            encounter = createCustomEncounter(input);
            return jsonResult({ accepted: true });
        },
    };
    const agent = trackAgentMetrics(createAgent(buildSetupAgentPrompt(), [submitEncounter]));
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
    }, 120_000);
    onActivity?.({ type: 'activity_start', scope: 'setup', label: '正在构建战场与角色…' });
    try {
        trackAgentWithRaindrop(agent, 'AIRPCombat 开局 Agent');
        log.recordPlayerInput(description);
        await agent.prompt(description);
        if (timedOut) throw new Error('开局 Agent 请求超时');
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
        try {
            log.close(getAgentStats(agent));
        } finally {
            await shutdownAgentRaindrop(agent).catch(error => console.error('关闭开局 Agent 追踪失败', error));
        }
    }
}
