import { availableSkills } from '../Battle/encounters/basicSkills.js';
import type { Skill } from '../Battle/Unit/skill.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import type { World } from '../Battle/World/World.js';

export type ReactionPolicy = 'auto' | 'ask' | 'off';

export const DEFAULT_REACTION_POLICY: ReactionPolicy = 'auto';
export const OPPORTUNITY_ATTACK_REACTION_ID = '__opportunity_attack__';

export const REACTION_POLICY_LABELS: Readonly<Record<ReactionPolicy, string>> = {
    auto: '自动',
    ask: '每次询问',
    off: '关闭',
};

export interface UnitReactionDescriptor {
    id: string;
    name: string;
    description: string;
    iconKey?: string;
    skillId?: string;
    isGeneric?: boolean;
    type?: string;
    target?: string;
    range?: string;
    cost?: string;
    cooldownRounds?: number;
    remainingCooldown?: number;
    maxUses?: number;
    remainingUses?: number;
    effect?: Record<string, string>;
    specialRules?: Record<string, string>;
    policy: ReactionPolicy;
}

export function isReactionPolicy(value: unknown): value is ReactionPolicy {
    return value === 'auto' || value === 'ask' || value === 'off';
}

export function isReactionSkill(skill: Pick<Skill, 'costSpec' | 'type' | 'cost'>): boolean {
    if (skill.costSpec?.action === 'REACTION') return true;
    if (skill.costSpec?.action !== undefined) return false;
    const typeText = skill.type ?? '';
    const costText = skill.cost ?? '';
    return typeText.includes('反应') || /\bREACTION\b/i.test(costText) || costText.includes('反应');
}

export function collectUnitReactions(
    unit: Unit,
    world: World,
    getPolicy: (reactionId: string) => ReactionPolicy = () => DEFAULT_REACTION_POLICY,
    resolveSkillIcon?: (skill: Skill) => string | undefined,
): UnitReactionDescriptor[] {
    const reactions: UnitReactionDescriptor[] = [
        {
            id: OPPORTUNITY_ATTACK_REACTION_ID,
            name: '借机攻击',
            description: '相邻（距离 1）敌方自主移动或起跳离开自身近战威胁范围且未处于「脱离」状态时，可消耗 1 REACTION 立即以近战普攻攻击一次。',
            iconKey: 'sword',
            isGeneric: true,
            type: '通用反应',
            target: '离开近战威胁范围的相邻敌方',
            range: '近战 1 格',
            cost: '1 REACTION',
            policy: getPolicy(OPPORTUNITY_ATTACK_REACTION_ID),
        },
    ];

    for (const skill of availableSkills(unit, world)) {
        if (!isReactionSkill(skill)) continue;
        reactions.push({
            id: skill.id,
            skillId: skill.id,
            name: skill.name,
            description: skill.description,
            iconKey: resolveSkillIcon ? resolveSkillIcon(skill) : skill.iconKey,
            type: skill.type,
            target: skill.target,
            range: skill.range,
            cost: skill.cost,
            cooldownRounds: skill.cooldownRounds,
            remainingCooldown: skill.remainingCooldown,
            maxUses: skill.maxUses,
            remainingUses: skill.remainingUses,
            effect: Object.fromEntries(skill.effect),
            specialRules: Object.fromEntries(skill.specialRules),
            policy: getPolicy(skill.id),
        });
    }

    return reactions;
}
