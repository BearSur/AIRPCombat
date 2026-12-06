import type { ActionTargeting } from './targeting.js';

export const basicSkillKinds = ['basicAttack', 'dash', 'defend', 'disengage', 'help', 'jump', 'shove', 'interact', 'grab', 'throw', 'improvise', 'evacuate'] as const;
export type BasicSkillKind = typeof basicSkillKinds[number];

export const actionCostTypes = ['ACTION', 'BONUS_ACTION', 'REACTION', 'NONE'] as const;
export type ActionCostType = typeof actionCostTypes[number];

export interface SkillResourceCost {
    readonly resource: string;
    readonly amount: number;
}

export interface SkillCostSpec {
    readonly action?: ActionCostType;
    readonly actionAmount?: number;
    readonly resources?: readonly SkillResourceCost[];
    readonly conditional?: boolean;
}

// 创建技能时的配置；规则文字交给 Agent 理解。
export interface SkillOptions {
    id: string;
    iconKey?: string;
    definitionId?: string;
    kind?: BasicSkillKind;
    name: string;
    type: string;
    description: string;
    //适用的目标范围，如地面，敌人，队友
    target: string;
    range: string;
    cost: string;
    costSpec?: SkillCostSpec;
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

// 校验结构化消耗，并复制、冻结技能配置及每项资源消耗。
export function cloneSkillCostSpec(costSpec: SkillCostSpec, skillName: string): SkillCostSpec {
    const field = `技能「${skillName}」的 costSpec`;
    if (typeof costSpec !== 'object' || costSpec === null || Array.isArray(costSpec)) {
        throw new Error(`${field} 必须是对象`);
    }
    const { action, actionAmount, resources, conditional } = costSpec;
    if (action !== undefined && !actionCostTypes.includes(action)) {
        throw new Error(`${field}.action 必须是 ${actionCostTypes.join('、')} 之一`);
    }
    if (actionAmount !== undefined) {
        if (!Number.isSafeInteger(actionAmount) || actionAmount < 1) {
            throw new Error(`${field}.actionAmount 必须是大于等于 1 的安全整数`);
        }
        if (action === undefined || action === 'NONE') {
            throw new Error(`${field}.actionAmount 仅在指定了非 NONE 的 action 时可用`);
        }
    }
    if (conditional !== undefined && typeof conditional !== 'boolean') {
        throw new Error(`${field}.conditional 必须是布尔值`);
    }

    let frozenResources: readonly SkillResourceCost[] | undefined;
    if (resources !== undefined) {
        if (!Array.isArray(resources)) throw new Error(`${field}.resources 必须是数组`);
        const resourceKeys = new Set<string>();
        const copiedResources: SkillResourceCost[] = [];
        for (const item of resources) {
            if (typeof item !== 'object' || item === null
                || typeof item.resource !== 'string' || item.resource.trim() === '') {
                throw new Error(`${field}.resources 每项的 resource 必须是非空白字符串`);
            }
            const { resource, amount } = item;
            if (!Number.isSafeInteger(amount) || amount < 1) {
                throw new Error(`${field}.resources 中资源「${resource}」的 amount 必须是大于等于 1 的安全整数`);
            }
            if (resourceKeys.has(resource)) throw new Error(`${field}.resources 中资源键「${resource}」重复`);
            resourceKeys.add(resource);
            copiedResources.push(Object.freeze({ resource, amount }));
        }
        frozenResources = Object.freeze(copiedResources);
    }
    return Object.freeze({
        ...(action === undefined ? {} : { action }),
        ...(actionAmount === undefined ? {} : { actionAmount }),
        ...(frozenResources === undefined ? {} : { resources: frozenResources }),
        ...(conditional === undefined ? {} : { conditional }),
    });
}

export class Skill {
    readonly id: string;
    declare iconKey?: string;
    declare readonly definitionId?: string;
    declare readonly kind?: BasicSkillKind;
    name: string;
    type: string;
    description: string;
    target: string;
    range: string;
    cost: string;
    declare costSpec?: SkillCostSpec;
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
        if (options.iconKey) this.iconKey = options.iconKey;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        if (options.kind !== undefined) this.kind = options.kind;
        this.name = options.name;
        this.type = options.type;
        this.description = options.description;
        this.target = options.target;
        this.range = options.range;
        this.cost = options.cost;
        if (options.costSpec !== undefined) this.costSpec = cloneSkillCostSpec(options.costSpec, options.name);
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
            ...(this.iconKey === undefined ? {} : { iconKey: this.iconKey }),
            ...(this.definitionId === undefined ? {} : { definitionId: this.definitionId }),
            ...(this.kind === undefined ? {} : { kind: this.kind }),
            name: this.name,
            type: this.type,
            description: this.description,
            target: this.target,
            range: this.range,
            cost: this.cost,
            ...(this.costSpec === undefined ? {} : { costSpec: this.costSpec }),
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
