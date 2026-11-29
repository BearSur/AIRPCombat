export const buffCategories = ['buff', 'debuff', 'special'] as const;
export type BuffCategory = typeof buffCategories[number];

export const buffSourceTypes = ['physical', 'magic', 'mental', 'environment'] as const;
export type BuffSourceType = typeof buffSourceTypes[number];

export function validateBuffStacks(
    fields: { stacks?: unknown; maxStacks?: unknown },
): asserts fields is Pick<BuffInstanceOptions, 'stacks' | 'maxStacks'> {
    const { stacks, maxStacks } = fields;
    for (const [key, value] of Object.entries({ stacks, maxStacks })) {
        if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)) {
            throw new Error(key + ' 必须是正安全整数');
        }
    }
    if (typeof stacks === 'number' && typeof maxStacks === 'number' && stacks > maxStacks) {
        throw new Error('stacks 不能超过 maxStacks');
    }
}

export function readBuffClassification<T extends string>(value: unknown, field: string, values: readonly T[]): T | undefined {
    if (value === undefined) return undefined;
    const match = values.find(candidate => candidate === value);
    if (match === undefined) throw new Error(field + ' 必须是 ' + values.join('、') + ' 之一');
    return match;
}

export interface BuffInstanceOptions {
    // 稳定的实例 ID，创建或恢复时由调用方传入。
    id: string;
    definitionId?: string;
    name: string;
    description: string;
    // 来源实体 ID，可省略，来源不限于施法者。
    sourceId?: string;
    // 剩余轮数，必须显式传入；0 表示到期，null 表示由特殊规则决定持续或解除。
    remainingRounds: number | null;
    effect?: Map<string, string>;
    // 描述触发时机、轮数扣减时机、解除条件和叠加规则，可省略。
    specialRules?: Map<string, string>;
    stacks?: number;
    maxStacks?: number;
    category?: BuffCategory;
    sourceType?: BuffSourceType;
}

export class BuffInstance {
    readonly id: string;
    declare readonly definitionId?: string;
    name: string;
    description: string;
    sourceId?: string;
    // 剩余轮数；0 表示到期，null 表示由特殊规则决定持续或解除。
    remainingRounds: number | null;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
    declare stacks?: number;
    declare maxStacks?: number;
    declare category?: BuffCategory;
    declare sourceType?: BuffSourceType;

    constructor(options: BuffInstanceOptions) {
        validateBuffStacks(options);
        const category = readBuffClassification(options.category, 'category', buffCategories);
        const sourceType = readBuffClassification(options.sourceType, 'sourceType', buffSourceTypes);
        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        this.name = options.name;
        this.description = options.description;
        this.sourceId = options.sourceId;
        this.remainingRounds = options.remainingRounds;
        this.effect = options.effect ?? new Map();
        this.specialRules = options.specialRules ?? new Map();
        if (options.stacks !== undefined) this.stacks = options.stacks;
        if (options.maxStacks !== undefined) this.maxStacks = options.maxStacks;
        if (category !== undefined) this.category = category;
        if (sourceType !== undefined) this.sourceType = sourceType;
    }

    // JSON.stringify 世界时自动调用，将两个 Map 的全部条目输出为普通对象。
    toJSON() {
        return {
            id: this.id,
            ...(this.definitionId === undefined ? {} : { definitionId: this.definitionId }),
            name: this.name,
            description: this.description,
            sourceId: this.sourceId,
            remainingRounds: this.remainingRounds,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
            ...(this.stacks === undefined ? {} : { stacks: this.stacks }),
            ...(this.maxStacks === undefined ? {} : { maxStacks: this.maxStacks }),
            ...(this.category === undefined ? {} : { category: this.category }),
            ...(this.sourceType === undefined ? {} : { sourceType: this.sourceType }),
        };
    }
}
