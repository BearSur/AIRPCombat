//Buff实例，即实际添加到某个角色上的那种buff实例
export class BuffInstance {

    //该Buff的ID，用string，让id本身具有一定语义，例如buff_1,buff_2之类，方便AI识别;id创建后不再更改
    readonly id: string;
    //该Buff的释放者的ID，比如Unit_1,Trap_1等等。
    casterId:string='';
    name: string;
    description: string;
    //剩余多少回合
    remaining: number;
    effect:Map<string,string>;

    constructor(id: string, name: string, description: string, remaining: number = 0) {
        this.id = id;
        this.name = name;
        this.description = description;
        this.remaining = remaining;
        this.effect = new Map();
    }
}
