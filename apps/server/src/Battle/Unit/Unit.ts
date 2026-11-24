import {Skill} from "./skill.js";
import {Item} from "./item.js";
import {Equipment} from "./equipment.js";
import {GridPosition} from "../World/GridPosition.js";
import {BuffInstance} from "./BuffInstance.js"
import type {Resource} from "./Resource.js";

// 创建单位时的配置；带 ? 的集合可以省略。
export interface UnitOptions {
  id: string;
  name: string;
  resources: Record<string, Resource>;
  gridPosition: GridPosition;
  skills?: Skill[];
  // 所有普通物品，可省略；装备只保存在 equipments 中。
  items?: Item[];
  buffInstance?: BuffInstance[];
  // 所有拥有的装备，包括已穿戴和未穿戴的装备，可省略。
  equipments?: Equipment[];
}

// 战斗单位，保存名称、资源和地图上的格子坐标。
export class Unit {
  //基本属性
  //用string，让id本身具有一定语义，例如unit_1,unit_2之类，方便AI识别;id创建后不再更改
  readonly id: string;
  teamId:string='';
  name: string;
  // 缺少键表示没有这种资源；后续修改也须保持 0 <= current <= max，且数值有限。
  resources: Record<string, Resource>;


  //当前在哪一格
  gridPosition: GridPosition;
  skills:Skill[];
  // 所有普通物品，不存放装备。
  items: Item[];
  //角色身上的buff
  buffInstance: BuffInstance[];//具体的buff实例
  // 所有拥有的装备；穿脱只改变 isEquipped，不转移集合或改变 ID。
  equipments: Equipment[];

  // 接收一个配置对象，按字段名取值。
  constructor(options: UnitOptions) {
    for (const [resourceKey, resource] of Object.entries(options.resources)) {
      if (!Number.isFinite(resource.current) || !Number.isFinite(resource.max)) {
        throw new Error('资源 ' + resourceKey + ' 的 current 和 max 必须是有限数值');
      }
      if (resource.max < 0 || resource.current < 0 || resource.current > resource.max) {
        throw new Error('资源 ' + resourceKey + ' 必须满足 max >= 0 且 0 <= current <= max');
      }
    }

    this.id = options.id;
    this.name = options.name;
    this.resources = options.resources;
    this.gridPosition = options.gridPosition;
    // 未提供集合时，为当前单位创建独立的空数组。
    this.skills = options.skills ?? [];
    this.items = options.items ?? [];
    this.buffInstance = options.buffInstance ?? [];
    this.equipments = options.equipments ?? [];
  }
}
