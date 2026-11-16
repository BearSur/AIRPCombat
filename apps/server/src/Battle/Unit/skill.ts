export class Skill {
    readonly id: string;
    name: string;
    type: string;
    cost: string;//
    description: string;
    effect: Map<string,string>;

    constructor(id: string, name: string, type: string, cost: string,description: string) {
        this.id = id;
        this.name = name;
        this.type = type;
        this.cost = cost;
        this.description = description;
        this.effect = new Map();
    }

}
