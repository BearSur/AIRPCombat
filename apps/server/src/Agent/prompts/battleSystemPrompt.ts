import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { battleAgentPromptGroups } from './definitions/battleAgentPromptGroups.js';
import { combatRulesPromptGroups } from './definitions/combatRulesPromptGroups.js';
import { encounterPromptGroups } from './definitions/encounterPromptGroups.js';

export function buildBattleSystemPrompt(battleContext: Encounter | string = ''): string {
    if (typeof battleContext === 'string') {
        return [buildAgentPrompt(battleAgentPromptGroups), battleContext].filter(Boolean).join('\n\n');
    }
    const { title, scene, world, playerUnitIds, turnOrder } = battleContext;
    const roster = world.units.map(unit => ({
        id: unit.id,
        name: unit.name,
        teamId: unit.teamId,
        controller: playerUnitIds.includes(unit.id) ? 'player' : 'agent',
    }));
    const rules = buildAgentPrompt([...battleAgentPromptGroups, ...combatRulesPromptGroups, ...encounterPromptGroups]);
    return `${rules}\n\n${JSON.stringify({ title, scene, turnOrder, roster })}`;
}
