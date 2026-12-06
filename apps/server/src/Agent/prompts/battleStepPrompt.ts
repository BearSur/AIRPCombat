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

export interface DecisionAiUnitSummary {
    unitId: string;
    unitName: string;
}

export function formatDecisionAiUnitsPrompt(units?: readonly DecisionAiUnitSummary[]): string | undefined {
    if (!units || units.length === 0) return undefined;
    const names = units.map(unit => `${unit.unitName}（${unit.unitId}）`).join('、');
    return `当前由独立决策 AI 管辖的存活单位：${names}（严禁替其编造台词；如遇喊话、劝降、挑衅或重大转折需其即时回话，可调用 trigger_decision_ai_reaction 唤醒）。`;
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
    decisionAiUnits,
}: {
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    playerInput?: string;
    inputSource?: 'player' | 'decision_ai' | 'god_override';
    reactionPolicies?: readonly UnitReactionPolicySummary[];
    decisionAiUnits?: readonly DecisionAiUnitSummary[];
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
    const decisionAiSummary = formatDecisionAiUnitsPrompt(decisionAiUnits);
    const prefix = inputSource === 'decision_ai'
        ? '独立决策 AI 指令（请严格按指令执行，未要求结束当前回合时不擅自结束）：'
        : '玩家消息：';
    const playerMessage = playerInput === undefined ? undefined : `${prefix}${playerInput}`;
    return [currentTurn, buildAgentPrompt(groups), reactionSummary, decisionAiSummary, playerMessage].filter(Boolean).join('\n\n');
}
