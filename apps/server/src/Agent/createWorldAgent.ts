import type { Agent } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { World } from '../Battle/World/World.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { buildBattleSystemPrompt } from './prompts/battleSystemPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

export function createWorldAgent(world: World, battleContext: Encounter | string = ''): Agent {
    const systemPrompt = buildBattleSystemPrompt(battleContext);
    const agent = createDeepSeekAgent(systemPrompt, [createGetWorldStateTool(world), ...createBattleTools(world)]);
    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
