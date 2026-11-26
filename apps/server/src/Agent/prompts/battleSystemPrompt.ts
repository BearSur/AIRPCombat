import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { battleAgentPromptGroups } from './definitions/battleAgentPromptGroups.js';
import { combatRulesPromptGroups } from './definitions/combatRulesPromptGroups.js';
import { encounterPromptGroups, supplementalPromptGroups } from './definitions/encounterPromptGroups.js';

export function buildBattleSystemPrompt(battleContext: Encounter | string = ''): string {
    if (typeof battleContext === 'string') {
        return buildAgentPrompt([...battleAgentPromptGroups, ...supplementalPromptGroups], {
            additionalInstructions: battleContext,
        });
    }
    const { title, scene, world, playerUnitIds, turnOrder } = battleContext;
    const roster = world.units.map(unit => ({
        id: unit.id,
        name: unit.name,
        teamId: unit.teamId,
        controller: playerUnitIds.includes(unit.id) ? 'player' : 'agent',
    }));
    return buildAgentPrompt([...battleAgentPromptGroups, ...combatRulesPromptGroups, ...encounterPromptGroups], {
        encounterData: JSON.stringify({ title, scene, turnOrder, roster }),
    });
}
