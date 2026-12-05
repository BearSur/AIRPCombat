import type { BattlePhase } from '../../Battle/BattleState.js';
import type { ReactionPolicy } from '../reactionPolicies.js';
import { REACTION_POLICY_LABELS } from '../reactionPolicies.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { battleStepPromptGroups } from './definitions/battleStepPromptGroups.js';

export interface UnitReactionPolicySummary {
    unitId: string;
    unitName: string;
    reactions: readonly { name: string; policy: ReactionPolicy }[];
}

export function formatReactionPoliciesPrompt(entries?: readonly UnitReactionPolicySummary[]): string | undefined {
    if (!entries || entries.length === 0) return undefined;
    const hasCustomPolicy = entries.some(entry => entry.reactions.some(reaction => reaction.policy !== 'auto'));
    if (!hasCustomPolicy) return undefined;
    const lines = entries
        .filter(entry => entry.reactions.length > 0)
        .map(entry => {
            const items = entry.reactions
                .map(reaction => `${reaction.name}=${REACTION_POLICY_LABELS[reaction.policy]}`)
                .join('；');
            return `- ${entry.unitName}（${entry.unitId}）：${items}`;
        });
    if (lines.length === 0) return undefined;
    return [
        '玩家角色当前反应策略（按此决定触发反应时自动结算、调用 ask_player 询问，或关闭不触发）：',
        ...lines,
    ].join('\n');
}

export function buildBattleStepPrompt({
    round,
    phase,
    currentUnitId,
    playerInput,
    reactionPolicies,
}: {
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    playerInput?: string;
    reactionPolicies?: readonly UnitReactionPolicySummary[];
}): string {
    const instructionEntryId = playerInput === undefined ? phase : 'player_input';
    if (instructionEntryId === 'finished') throw new Error('战斗已结束');

    const groups = battleStepPromptGroups.map(group => ({
        ...group,
        content: group.content.filter(entry => entry.id === 'step_rules' || entry.id === instructionEntryId),
    }));
    const currentTurn = `当前 round=${round}，phase=${phase}，currentUnitId=${currentUnitId}。`;
    const reactionSummary = formatReactionPoliciesPrompt(reactionPolicies);
    const playerMessage = playerInput === undefined ? undefined : `玩家消息：${playerInput}`;
    return [currentTurn, buildAgentPrompt(groups), reactionSummary, playerMessage].filter(Boolean).join('\n\n');
}
