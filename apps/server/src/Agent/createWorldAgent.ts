import type { Agent } from '@earendil-works/pi-agent-core';
import type { World } from '../Battle/World/World.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { battleAgentPrompt } from './prompts/battleAgentPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

export function createWorldAgent(world: World, additionalInstructions = ''): Agent {
    const systemPrompt = [battleAgentPrompt, additionalInstructions].filter(Boolean).join('\n\n');
    const agent = createDeepSeekAgent(systemPrompt, [createGetWorldStateTool(world), ...createBattleTools(world)]);
    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
