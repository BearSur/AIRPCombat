// 创建 Buff 实例时的配置；规则文字供 Agent 理解。
export interface BuffInstanceOptions {
    // 稳定的实例 ID，创建或恢复时由调用方传入。
    id: string;
    // Buff 名称。
    name: string;
    // Buff 简介。
    description: string;
    // 来源实体 ID，可省略，来源不限于施法者。
    sourceId?: string;
    // 剩余轮数，必须显式传入；0 表示到期，null 表示由特殊规则决定持续或解除。
    remainingRounds: number | null;
    // 按类别描述效果，可省略。
    effect?: Map<string, string>;
    // 描述触发时机、轮数扣减时机、解除条件和叠加规则，可省略。
    specialRules?: Map<string, string>;
}

// 实际附着在 Unit.buffInstance 集合中的 Buff，仅保存数据和规则描述。
export class BuffInstance {
    // 稳定的实例 ID，创建后不可重新赋值。
    readonly id: string;
    // Buff 名称。
    name: string;
    // Buff 简介。
    description: string;
    // 来源实体 ID，可省略，来源不限于施法者。
    sourceId?: string;
    // 剩余轮数；0 表示到期，null 表示由特殊规则决定持续或解除。
    remainingRounds: number | null;
    // 按类别描述效果。
    effect: Map<string, string>;
    // 描述触发时机、轮数扣减时机、解除条件和叠加规则。
    specialRules: Map<string, string>;

    // 从配置创建实例，省略的 Map 分别创建独立空 Map。
    constructor(options: BuffInstanceOptions) {
        this.id = options.id;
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
            name: this.name,
            description: this.description,
            sourceId: this.sourceId,
            remainingRounds: this.remainingRounds,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
        };
    }
}
