// 创建单件装备时的配置。
export interface EquipmentOptions {
    // 世界生成器为单件装备分配的 ID。
    id: string;
    // 装备名称。
    name: string;
    // 装备类型，例如剑或盾牌。
    type: string;
    // 穿戴部位，不表示存放位置。
    slot: string;
    // 装备简介。
    description: string;
    // 是否已穿戴，默认 false。
    isEquipped?: boolean;
    // 分类记录持续效果、触发条件或主动使用方式。
    effect?: Map<string, string>;
    // 穿戴要求、主动使用代价等额外规则。
    specialRules?: Map<string, string>;
}

// 每件装备独立拥有 ID，不继承 Item，也不按数量堆叠。
export class Equipment {
    // 世界生成器为单件装备分配的 ID。
    readonly id: string;
    // 装备名称。
    name: string;
    // 装备类型，例如剑或盾牌。
    type: string;
    // 穿戴部位，不表示存放位置。
    slot: string;
    // 装备简介。
    description: string;
    // 是否已穿戴，默认 false。
    isEquipped: boolean;
    // 分类记录持续效果、触发条件或主动使用方式。
    effect: Map<string, string>;
    // 穿戴要求、主动使用代价等额外规则。
    specialRules: Map<string, string>;

    // 从配置创建实例，省略的 Map 分别创建独立实例。
    constructor(options: EquipmentOptions) {
        this.id = options.id;
        this.name = options.name;
        this.type = options.type;
        this.slot = options.slot;
        this.description = options.description;
        this.isEquipped = options.isEquipped ?? false;
        this.effect = options.effect ?? new Map();
        this.specialRules = options.specialRules ?? new Map();
    }

    // JSON.stringify 世界时自动调用，将 Map 的全部条目输出为普通对象。
    toJSON() {
        return {
            id: this.id,
            name: this.name,
            type: this.type,
            slot: this.slot,
            description: this.description,
            isEquipped: this.isEquipped,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
        };
    }
}
