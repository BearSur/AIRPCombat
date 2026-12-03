import { composePromptPatches } from './prompts/composePromptPatches.js';
import type { AgentPromptPatch } from './prompts/promptCustomization.js';
import type { Agent } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { World } from '../Battle/World/World.js';
import { createDeepSeekAgent } from './createDeepSeekAgent.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { buildBattleSystemPrompt } from './prompts/battleSystemPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

export function createWorldAgent(world: World, battleContext: Encounter | string = '', battlePromptPatch?: AgentPromptPatch): Agent {
    const patch = composePromptPatches(battlePromptPatch, world.resolvedMods?.battlePromptPatches ?? []);
    return createWorldAgentWithPatch(world, battleContext, patch);
}

export function createWorldAgentWithPatch(world: World, battleContext: Encounter | string, patch?: AgentPromptPatch): Agent {
    const systemPrompt = buildBattleSystemPrompt(battleContext, patch, world.pluginHost.getPromptGroups('battle'));
    const agent = createDeepSeekAgent(systemPrompt, [createGetWorldStateTool(world), ...createBattleTools(world)]);
    return trackAgentMetrics(attachOperationScheduling(agent));
}
