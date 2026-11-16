export class Item {

    name: string;
    description: string;
    //物品数量
    count: number=1;
    effect:Map<string,string>;

    constructor(name: string, description: string) {
        this.name = name;
        this.description = description;
        this.effect = new Map();
    }
}
