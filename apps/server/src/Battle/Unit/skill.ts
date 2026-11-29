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

    constructor(options: SkillOptions) {
        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        if (options.kind !== undefined) this.kind = options.kind;
        this.name = options.name;
        this.type = options.type;
        this.description = options.description;
        this.target = options.target;
        this.range = options.range;
        this.cost = options.cost;
        if (options.targeting !== undefined) this.targeting = options.targeting;
        this.effect = options.effect;
        this.specialRules = options.specialRules ?? new Map();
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
        };
    }
}
