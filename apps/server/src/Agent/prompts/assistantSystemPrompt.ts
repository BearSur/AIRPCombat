import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { assistantFallbackPrompt } from './assistantFallbackPrompt.js';
import { buildAgentPrompt, type PromptGroup } from './buildAgentPrompt.js';
import { applyPromptPatch, type AgentPromptPatch } from './promptCustomization.js';

export const assistantSystemPromptGroups: readonly PromptGroup[] = [{
    id: 'assistant_rules', name: '玩家助手规则', enabled: true,
    content: [{ id: 'role', name: '战术副官', enabled: true, content: assistantFallbackPrompt }],
}];

export function buildAssistantRulesPrompt(patch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(assistantSystemPromptGroups, patch));
}

export function buildAssistantSystemPrompt(encounter: Encounter, patch?: AgentPromptPatch): string {
    return [buildAssistantRulesPrompt(patch), JSON.stringify({ title: encounter.title, scene: encounter.scene })]
        .filter(Boolean).join('\n\n');
}
