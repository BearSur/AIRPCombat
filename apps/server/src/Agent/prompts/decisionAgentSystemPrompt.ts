import type { DecisionAgentSpec, Encounter } from '../../Battle/encounters/Encounter.js';
import { formatDecisionAgentProfileBlock } from '../decisionAi/turnPrompt.js';
import { buildAgentPrompt, type PromptGroup } from './buildAgentPrompt.js';
import { decisionAgentFallbackPrompt } from './decisionAgentFallbackPrompt.js';
import { applyPromptPatch, type AgentPromptPatch } from './promptCustomization.js';

export const decisionAgentSystemPromptGroups: readonly PromptGroup[] = [{
    id: 'decision_rules',
    name: '决策规则',
    enabled: true,
    content: [{ id: 'role', name: '角色职责', enabled: true, content: decisionAgentFallbackPrompt }],
}];

export function buildDecisionAgentRulesPrompt(patch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(decisionAgentSystemPromptGroups, patch));
}

export function buildDecisionAgentSystemPrompt(encounter: Encounter, spec: DecisionAgentSpec, patch?: AgentPromptPatch): string {
    return [
        buildDecisionAgentRulesPrompt(patch),
        JSON.stringify({ title: encounter.title, scene: encounter.scene }),
        formatDecisionAgentProfileBlock(spec),
    ].filter(Boolean).join('\n\n');
}
