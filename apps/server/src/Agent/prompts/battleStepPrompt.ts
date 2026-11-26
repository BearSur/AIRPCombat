import type { BattlePhase } from '../../Battle/BattleState.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { battleStepPromptGroups } from './definitions/battleStepPromptGroups.js';

export function buildBattleStepPrompt({
    round,
    phase,
    currentUnitId,
    playerInput,
}: {
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    playerInput?: string;
}): string {
    const instructionEntryId = playerInput === undefined ? phase : 'player_input';
    if (instructionEntryId === 'finished') throw new Error('战斗已结束');

    const groups = battleStepPromptGroups.map(group => ({
        ...group,
        content: group.content.filter(entry => entry.id === 'current_turn' || entry.id === instructionEntryId),
    }));
    return buildAgentPrompt(groups, { round, phase, currentUnitId, playerInput });
}
