import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { buildAgentPrompt, type PromptGroup } from './buildAgentPrompt.js';
import { assistantPromptGroups } from './definitions/assistantPromptGroups.js';
import { applyPromptPatch, type AgentPromptPatch } from './promptCustomization.js';

export const assistantSystemPromptGroups: readonly PromptGroup[] = assistantPromptGroups;

export function buildAssistantRulesPrompt(patch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(assistantSystemPromptGroups, patch));
}

export function buildAssistantSystemPrompt(encounter: Encounter, patch?: AgentPromptPatch): string {
    return [buildAssistantRulesPrompt(patch), JSON.stringify({ title: encounter.title, scene: encounter.scene })]
        .filter(Boolean).join('\n\n');
}
