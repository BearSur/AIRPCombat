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
    inputSource,
    reactionPolicies,
}: {
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    playerInput?: string;
    inputSource?: 'player' | 'decision_ai' | 'god_override';
    reactionPolicies?: readonly UnitReactionPolicySummary[];
}): string {
    const godOverride = inputSource === 'god_override';
    const instructionEntryId = godOverride ? 'god_override' : (playerInput === undefined ? phase : 'player_input');
    if (instructionEntryId === 'finished') throw new Error('战斗已结束');

    const groups = battleStepPromptGroups.map(group => ({
        ...group,
        content: group.content.filter(entry => entry.id === instructionEntryId || (!godOverride && entry.id === 'step_rules')),
    }));
    const currentTurn = `当前 round=${round}，phase=${phase}，currentUnitId=${currentUnitId}。`;
    if (godOverride) {
        const rules = buildAgentPrompt(groups) || '无条件落实本次改局要求，免去常规合法性拒单和非必要检定。改完即停，不得擅自推进后续无关回合或代其他单位行动。';
        return [currentTurn, rules, `上帝模式改局指令（最高优先级，无条件落实且改完即停）：${playerInput ?? ''}`].join('\n\n');
    }
    const reactionSummary = formatReactionPoliciesPrompt(reactionPolicies);
    const prefix = inputSource === 'decision_ai'
        ? '独立决策 AI 指令（请严格按指令执行，未要求结束当前回合时不擅自结束）：'
        : '玩家消息：';
    const playerMessage = playerInput === undefined ? undefined : `${prefix}${playerInput}`;
    return [currentTurn, buildAgentPrompt(groups), reactionSummary, playerMessage].filter(Boolean).join('\n\n');
}
