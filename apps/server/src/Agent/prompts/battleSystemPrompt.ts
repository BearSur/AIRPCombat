import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import type { PromptGroup } from './buildAgentPrompt.js';
import { battleAgentPromptGroups } from './definitions/battleAgentPromptGroups.js';
import { combatRulesPromptGroups } from './definitions/combatRulesPromptGroups.js';
import { encounterPromptGroups } from './definitions/encounterPromptGroups.js';
import { applyPromptPatch } from './promptCustomization.js';
import type { AgentPromptPatch } from './promptCustomization.js';

export const battleSystemPromptGroups: readonly PromptGroup[] = [
    ...battleAgentPromptGroups,
    ...combatRulesPromptGroups,
    ...encounterPromptGroups,
];

export function buildBattleRulesPrompt(promptPatch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(battleSystemPromptGroups, promptPatch));
}

export function buildBattleSystemPrompt(
    battleContext: Encounter | string = '',
    promptPatch?: AgentPromptPatch,
    groups: readonly PromptGroup[] = [],
): string {
    if (typeof battleContext === 'string') {
        return [buildAgentPrompt(applyPromptPatch([...battleAgentPromptGroups, ...groups], promptPatch)), battleContext]
            .filter(Boolean)
            .join('\n\n');
    }
    const { title, scene, world, playerUnitIds, turnOrder } = battleContext;
    const roster = world.units.map(unit => ({
        id: unit.id,
        name: unit.name,
        teamId: unit.teamId,
        controller: playerUnitIds.includes(unit.id) ? 'player' : 'agent',
    }));
    const rules = buildAgentPrompt(applyPromptPatch([...battleSystemPromptGroups, ...groups], promptPatch));
    return `${rules}\n\n${JSON.stringify({ title, scene, turnOrder, roster })}`;
}
