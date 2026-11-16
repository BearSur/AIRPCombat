export class Item {
    readonly id: string;

    name: string;
    description: string;
    //物品数量
    count: number=1;
    effect:Map<string,string>;

    constructor(id: string, name: string, description: string) {
        this.id = id;
        this.name = name;
        this.description = description;
        this.effect = new Map();
    }
}
