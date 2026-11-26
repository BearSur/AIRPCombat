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

    constructor(options: BuffInstanceOptions) {
        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        this.name = options.name;
        this.description = options.description;
        this.sourceId = options.sourceId;
        this.remainingRounds = options.remainingRounds;
        this.effect = options.effect ?? new Map();
        this.specialRules = options.specialRules ?? new Map();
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
        };
    }
}
