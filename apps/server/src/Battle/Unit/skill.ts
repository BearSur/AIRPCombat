import type { ActionTargeting } from './targeting.js';

export const basicSkillKinds = ['basicAttack', 'dash', 'defend', 'focus', 'retreat'] as const;
export type BasicSkillKind = typeof basicSkillKinds[number];

// 创建技能时的配置；规则文字交给 Agent 理解。
export interface SkillOptions {
    id: string;
    definitionId?: string;
    kind?: BasicSkillKind;
    name: string;
    type: string;
    description: string;
    //适用的目标范围，如地面，敌人，队友
    target: string;
    range: string;
    cost: string;
    targeting?: ActionTargeting;
    effect: Map<string, string>;
    specialRules?: Map<string, string>;
    cooldownRounds?: number;
    remainingCooldown?: number;
    maxUses?: number;
    remainingUses?: number;
}

function validateSkillCount(value: number | undefined, field: string, minimum: number): void {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < minimum)) {
        throw new Error(`技能 ${field} 必须是大于等于 ${minimum} 的安全整数`);
    }
}

export class Skill {
    readonly id: string;
    declare readonly definitionId?: string;
    declare readonly kind?: BasicSkillKind;
    name: string;
    type: string;
    description: string;
    target: string;
    range: string;
    cost: string;
    declare targeting?: ActionTargeting;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
    declare cooldownRounds?: number;
    declare remainingCooldown?: number;
    declare maxUses?: number;
    declare remainingUses?: number;

    constructor(options: SkillOptions) {
        const { cooldownRounds, maxUses } = options;
        validateSkillCount(cooldownRounds, 'cooldownRounds', 1);
        validateSkillCount(options.remainingCooldown, 'remainingCooldown', 0);
        validateSkillCount(maxUses, 'maxUses', 1);
        validateSkillCount(options.remainingUses, 'remainingUses', 0);
        const remainingUses = options.remainingUses ?? maxUses;
        if (maxUses !== undefined && remainingUses !== undefined && remainingUses > maxUses) {
            throw new Error('技能 remainingUses 不能超过 maxUses');
        }
        const remainingCooldown = options.remainingCooldown ?? (cooldownRounds === undefined ? undefined : 0);

        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        if (options.kind !== undefined) this.kind = options.kind;
        this.name = options.name;
        this.type = options.type;
        this.description = options.description;
        this.target = options.target;
        this.range = options.range;
        this.cost = options.cost;
        if (options.targeting !== undefined) this.targeting = Object.freeze({ ...options.targeting });
        this.effect = options.effect;
        this.specialRules = options.specialRules ?? new Map();
        if (cooldownRounds !== undefined) this.cooldownRounds = cooldownRounds;
        if (remainingCooldown !== undefined) this.remainingCooldown = remainingCooldown;
        if (maxUses !== undefined) this.maxUses = maxUses;
        if (remainingUses !== undefined) this.remainingUses = remainingUses;
    }

    // JSON.stringify 世界时自动调用，保留两个 Map 的全部条目。
    toJSON() {
        return {
            id: this.id,
            ...(this.definitionId === undefined ? {} : { definitionId: this.definitionId }),
            ...(this.kind === undefined ? {} : { kind: this.kind }),
            name: this.name,
            type: this.type,
            description: this.description,
            target: this.target,
            range: this.range,
            cost: this.cost,
            ...(this.targeting === undefined ? {} : { targeting: this.targeting }),
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
            ...(this.cooldownRounds === undefined ? {} : { cooldownRounds: this.cooldownRounds }),
            ...(this.remainingCooldown === undefined ? {} : { remainingCooldown: this.remainingCooldown }),
            ...(this.maxUses === undefined ? {} : { maxUses: this.maxUses }),
            ...(this.remainingUses === undefined ? {} : { remainingUses: this.remainingUses }),
        };
    }
}
