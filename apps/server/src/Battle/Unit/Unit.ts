import {Skill} from "./skill.js";
import {Item} from "./item.js";
import {Equipment} from "./equipment.js";
import {GridPosition} from "../World/GridPosition.js";
import {BuffInstance} from "./BuffInstance.js"

// 创建单位时的配置；带 ? 的集合可以省略。
export interface UnitOptions {
  id: string;
  name: string;
  HP: number;
  MP: number;
  SP: number;
  maxHP: number;
  maxMP: number;
  maxSP: number;
  gridPosition: GridPosition;
  skills?: Skill[];
  items?: Item[];
  buffInstance?: BuffInstance[];
  equipments?: Equipment[];
}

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
  skills:Skill[];
  //物品，
  items: Item[];
  //角色身上的buff
  buffInstance: BuffInstance[];//具体的buff实例
  //装备
  equipments: Equipment[];

  // 接收一个配置对象，按字段名取值。
  constructor(options: UnitOptions) {
    this.id = options.id;
    this.name = options.name;
    this.HP = options.HP;
    this.MP = options.MP;
    this.SP = options.SP;
    this.maxHP = options.maxHP;
    this.maxMP = options.maxMP;
    this.maxSP = options.maxSP;
    this.gridPosition = options.gridPosition;
    // 未提供集合时，为当前单位创建独立的空数组。
    this.skills = options.skills ?? [];
    this.items = options.items ?? [];
    this.buffInstance = options.buffInstance ?? [];
    this.equipments = options.equipments ?? [];
  }
}
