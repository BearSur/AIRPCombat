// 创建技能时的配置；规则文字交给 Agent 理解。
export interface SkillOptions {
    id: string;
    name: string;
    type: string;
    description: string;
    target: string;
    range: string;
    cost: string;
    effect: Map<string, string>;
    specialRules?: Map<string, string>;
}

export class Skill {
    readonly id: string;
    name: string;
    type: string;
    description: string;
    target: string;
    range: string;
    cost: string;
    effect: Map<string, string>;
    specialRules: Map<string, string>;

    constructor(options: SkillOptions) {
        this.id = options.id;
        this.name = options.name;
        this.type = options.type;
        this.description = options.description;
        this.target = options.target;
        this.range = options.range;
        this.cost = options.cost;
        this.effect = options.effect;
        // 省略额外规则时，每个技能拥有独立的空 Map。
        this.specialRules = options.specialRules ?? new Map();
    }

    // JSON.stringify 世界时自动调用，保留两个 Map 的全部条目。
    toJSON() {
        return {
            id: this.id,
            name: this.name,
            type: this.type,
            description: this.description,
            target: this.target,
            range: this.range,
            cost: this.cost,
            effect: Object.fromEntries(this.effect),
            specialRules: Object.fromEntries(this.specialRules),
        };
    }
}
