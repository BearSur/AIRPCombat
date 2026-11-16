import {Skill} from "./skill.js";
import {Item} from "./item.js";
import {Equipment} from "./equipment.js";
import {GridPosition} from "../World/GridPosition.js";
import {BuffInstance} from "./BuffInstance.js"
// 战斗单位，保存名称、当前生命值和地图上的格子坐标。
export class Unit {
  //基本属性
  //用string，让id本身具有一定语义，例如unit_1,unit_2之类，方便AI识别;id创建后不再更改
  readonly id: string;
  teamId:string='';
  name: string;
  HP: number;
  MP: number;
  SP: number;
  maxHP: number;
  maxMP: number;
  maxSP: number;


  //当前在哪一格
  gridPosition: GridPosition;
  skills:Skill[]=[];
  //物品，
  items: Item[]=[];
  //角色身上的buff
  buffInstance: BuffInstance[]=[];//具体的buff实例
  //装备
  equipments: Equipment[]=[];

  // 使用传入的数据创建单位。
  constructor(id: string, name: string, HP: number, MP:number, SP:number, MaxHP:number,MaxMP:number,MaxSP:number,gridPosition: GridPosition,
              skills:Skill[], items:Item[], buffs:BuffInstance[], equipments:Equipment[]) {
    this.id = id;
    this.name = name;
    this.HP = HP;
    this.MP = MP;
    this.SP = SP;
    this.maxHP = MaxHP;
    this.maxMP = MaxMP;
    this.maxSP = MaxSP;
    this.gridPosition=gridPosition;
    this.skills = skills;
    this.items = items;
    this.buffInstance = buffs;
    this.equipments = equipments;
  }
}
