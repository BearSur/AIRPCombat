import type { ActionTargeting } from './targeting.js';

export interface ItemOptions {
    id: string;
    definitionId?: string;
    name: string;
    description: string;
    // 堆叠数量，默认 1。
    count?: number;
    targeting?: ActionTargeting;
    // 按类别记录具体效果，持续时间写在对应效果中。
    effect?: Map<string, string>;
    // 使用方式、目标、距离、代价和物品消耗等额外规则。
    specialRules?: Map<string, string>;
    iconKey?: string;
}

export class Item {
    readonly id: string;
    declare readonly definitionId?: string;
    name: string;
    description: string;
    count: number;
    declare targeting?: ActionTargeting;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
    declare iconKey?: string;

    constructor(options: ItemOptions) {
        this.id = options.id;
        if (options.definitionId !== undefined) this.definitionId = options.definitionId;
        this.name = options.name;
        this.description = options.description;
        this.count = options.count ?? 1;
        if (options.targeting !== undefined) this.targeting = Object.freeze({ ...options.targeting });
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
            description: this.description,
            count: this.count,
            ...(this.targeting === undefined ? {} : { targeting: this.targeting }),
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
            ...(this.iconKey === undefined ? {} : { iconKey: this.iconKey }),
        };
    }
}
