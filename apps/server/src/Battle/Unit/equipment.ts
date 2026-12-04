export interface EquipmentOptions {
    id: string;
    definitionId?: string;
    name: string;
    type: string;
    // 穿戴部位，不表示存放位置。
    slot: string;
    description: string;
    // 是否已穿戴，默认 false。
    isEquipped?: boolean;
    // 分类记录持续效果、触发条件或主动使用方式。
    effect?: Map<string, string>;
    // 穿戴要求、主动使用代价等额外规则。
    specialRules?: Map<string, string>;
    iconKey?: string;
}

// 每件装备独立拥有 ID，不继承 Item，也不按数量堆叠。
export class Equipment {
    readonly id: string;
    declare readonly definitionId?: string;
    name: string;
    type: string;
    slot: string;
    description: string;
    isEquipped: boolean;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
    declare iconKey?: string;

    constructor(options: EquipmentOptions) {
        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        this.name = options.name;
        this.type = options.type;
        this.slot = options.slot;
        this.description = options.description;
        this.isEquipped = options.isEquipped ?? false;
        this.effect = options.effect ?? new Map();
        this.specialRules = options.specialRules ?? new Map();
        if (options.iconKey) this.iconKey = options.iconKey;
    }

    // JSON.stringify 世界时自动调用，将 Map 的全部条目输出为普通对象。
    toJSON() {
        return {
            id: this.id,
            ...(this.definitionId === undefined ? {} : { definitionId: this.definitionId }),
            name: this.name,
            type: this.type,
            slot: this.slot,
            description: this.description,
            isEquipped: this.isEquipped,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
            ...(this.iconKey === undefined ? {} : { iconKey: this.iconKey }),
        };
    }
}
