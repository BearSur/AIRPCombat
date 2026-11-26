import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { TextContent, ImageContent } from '@earendil-works/pi-ai';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter, customEncounterSchema, encounterOptions } from '../Battle/encounters/createCustomEncounter.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import { AiCallLog } from './telemetry/aiCallLog.js';
import { getAgentStats, setAgentLog, trackAgentMetrics } from './telemetry/aiMetrics.js';
import { shutdownAgentRaindrop, trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { jsonResult } from './tools/toolHelpers.js';

const setupPrompt = `
你负责把用户给出的自然语言角色卡和遭遇描述整理成开战配置。调用 submit_encounter 一次提交全场配置。校验失败时按报错修正配置。

- 保留原文已提供的角色名称、数值、初始资源、技能名称、触发条件、效果和特殊规则。只为缺失项补充结算需要的信息。
- 技能效果和特殊规则可使用任意清晰的自然语言，完整保留原意。把技能的特例写在该技能中，D&D 基础规则由战斗系统提供。
- 使用明确指定的地图，否则从目录选最符合场景的地图。场景字段只填写本场的叙事背景。
- 保留明确指定的阵营、控制方、站位和先后顺序。没有指定先后顺序时，让玩家角色先行动。坐标从零开始，存活角色各占一格。
- 选用合适的现有头像和技能图标。角色属性和技能效果按输入创建，素材键只负责外观。
- 资源只给出上限时，初始值等于上限。没有 MP 的角色省略 mp。技能没有消耗时写「无」。

可用地图与素材：
${JSON.stringify(encounterOptions)}
`.trim();

export async function prepareEncounter(description: string, {
    createAgent = createDeepSeekAgent,
    logDirectory,
}: { createAgent?: typeof createDeepSeekAgent; logDirectory?: string } = {}): Promise<Encounter> {
    if (!description.trim()) throw new Error('战斗描述不能为空');
    let encounter: Encounter | undefined;
    let lastToolError: string | undefined;
    const submitEncounter: AgentTool<typeof customEncounterSchema> = {
        name: 'submit_encounter',
        label: '提交开战配置',
        description: '提交完整的地图、角色及技能，每个单位按行动顺序出现一次。',
        parameters: customEncounterSchema,
        async execute(_toolCallId, input, signal) {
            signal?.throwIfAborted();
            if (encounter) throw new Error('开战配置已提交');
            encounter = createCustomEncounter(input);
            return jsonResult({ accepted: true });
        },
    };
    const agent = trackAgentMetrics(createAgent(setupPrompt, [submitEncounter]));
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
    const unsubscribe = agent.subscribe(event => {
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
    try {
        trackAgentWithRaindrop(agent, 'AIRPCombat 开局 Agent');
        log.recordPlayerInput(description);
        await agent.prompt(description);
        if (timedOut) throw new Error('开局 Agent 请求超时');
        if (agent.state.errorMessage) throw new Error('开局 Agent 运行中断：' + agent.state.errorMessage);
        if (!encounter) throw new Error(lastToolError || '开局 Agent 未提交有效战斗配置');
        new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
        return encounter;
    } catch (error) {
        setupError = error instanceof Error ? error.message : String(error);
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
