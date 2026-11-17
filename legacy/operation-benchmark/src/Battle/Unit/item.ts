// 创建普通物品时的配置。
export interface ItemOptions {
    // 世界生成器分配的物品 ID。
    id: string;
    // 物品名称。
    name: string;
    // 物品简介。
    description: string;
    // 堆叠数量，默认 1。
    count?: number;
    // 按类别记录具体效果，持续时间写在对应效果中。
    effect?: Map<string, string>;
    // 使用方式、目标、距离、代价和物品消耗等额外规则。
    specialRules?: Map<string, string>;
}

// 可堆叠的普通物品，与装备独立建模。
export class Item {
    // 世界生成器分配的物品 ID。
    readonly id: string;
    // 物品名称。
    name: string;
    // 物品简介。
    description: string;
    // 堆叠数量，默认 1。
    count: number;
    // 按类别记录具体效果，持续时间写在对应效果中。
    effect: Map<string, string>;
    // 使用方式、目标、距离、代价和物品消耗等额外规则。
    specialRules: Map<string, string>;

    // 从配置创建实例，省略的 Map 分别创建独立实例。
    constructor(options: ItemOptions) {
        this.id = options.id;
        this.name = options.name;
        this.description = options.description;
        this.count = options.count ?? 1;
        this.effect = options.effect ?? new Map();
        this.specialRules = options.specialRules ?? new Map();
    }

    // JSON.stringify 世界时自动调用，将 Map 的全部条目输出为普通对象。
    toJSON() {
        return {
            id: this.id,
            name: this.name,
            description: this.description,
            count: this.count,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
        };
    }
}
