export class Skill {
    name: string;
    type: string;
    cost: string;//
    description: string;
    effect: Map<string,string>;

    constructor(name: string, type: string, cost: string,description: string) {
        this.name = name;
        this.type = type;
        this.cost = cost;
        this.description = description;
        this.effect = new Map();
    }

}
