export class Equipment {
    readonly id: string;

    name: string;
    //装备类型，是剑，抑或是护盾
    type: string;
    //装备的位置，脖子，背包...
    location: string;
    description: string;
    effect:Map<string,string>;
    constructor(id: string, name: string, type: string, location: string, description: string) {
        this.id = id;
        this.name = name;
        this.type = type;
        this.location = location;
        this.description = description;
        this.effect = new Map();
    }
}
