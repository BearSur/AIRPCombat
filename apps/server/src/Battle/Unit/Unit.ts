import {Skill} from "./skill.js";
import {Item} from "./item.js";
import {Equipment} from "./equipment.js";
import {GridPosition} from "../World/GridPosition.js";
import {BuffInstance} from "./BuffInstance.js"
import type {Resource} from "./Resource.js";

export interface Stats {
  readonly strength: number;
  readonly dexterity: number;
  readonly constitution: number;
  readonly intelligence: number;
  readonly wisdom: number;
  readonly charisma: number;
  readonly armorClass: number;
  readonly speedCells: number;
  readonly actionsPerTurn?: number;
  readonly bonusActionsPerTurn?: number;
  readonly reactionsPerRound?: number;
}

export interface UnitOptions {
  id: string;
  portraitKey?: string;
  portraitUrl?: string;
  controller?: 'player' | 'agent';
  definitionId?: string;
  name: string;
  level?: number;
  stats: Stats;
  resources: Record<string, Resource>;
  gridPosition: GridPosition;
  skills?: Skill[];
  // 所有普通物品，可省略；装备只保存在 equipments 中。
  items?: Item[];
  buffInstance?: BuffInstance[];
  // 所有拥有的装备，包括已穿戴和未穿戴的装备，可省略。
  equipments?: Equipment[];
}

export class Unit {
  readonly id: string;
  declare readonly definitionId?: string;
  declare initialBlueprintKey?: string;
  declare transformed?: boolean;
  declare portraitKey?: string;
  declare portraitUrl?: string;
  declare controller?: 'player' | 'agent';
  teamId:string='';
  name: string;
  declare level?: number;
  stats: Stats;
  // 缺少键表示没有这种资源；后续修改也须保持 0 <= current <= max，且数值有限。
  resources: Record<string, Resource>;


  gridPosition: GridPosition;
  skills:Skill[];
  items: Item[];
  buffInstance: BuffInstance[];
  // 所有拥有的装备；穿脱只改变 isEquipped，不转移集合或改变 ID。
  equipments: Equipment[];

  constructor(options: UnitOptions) {
    if (options.level !== undefined && (!Number.isSafeInteger(options.level) || options.level < 1)) {
      throw new Error('角色等级 level 必须是正整数');
    }
    for (const field of ['actionsPerTurn', 'bonusActionsPerTurn', 'reactionsPerRound'] as const) {
      const value = options.stats[field];
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
        throw new Error(`角色属性 ${field} 必须是非负整数`);
      }
    }
    for (const [resourceKey, resource] of Object.entries(options.resources)) {
      if (!Number.isFinite(resource.current) || !Number.isFinite(resource.max)) {
        throw new Error('资源 ' + resourceKey + ' 的 current 和 max 必须是有限数值');
      }
      if (resource.max < 0 || resource.current < 0 || resource.current > resource.max) {
        throw new Error('资源 ' + resourceKey + ' 必须满足 max >= 0 且 0 <= current <= max');
      }
    }

    this.id = options.id;
    if (options.portraitKey !== undefined) this.portraitKey = options.portraitKey;
    if (options.portraitUrl !== undefined) this.portraitUrl = options.portraitUrl;
    if (options.controller !== undefined) this.controller = options.controller;
    if (options.definitionId !== undefined) this.definitionId = options.definitionId;
    this.name = options.name;
    if (options.level !== undefined) this.level = options.level;
    this.stats = Object.freeze({ ...options.stats });
    this.resources = options.resources;
    this.gridPosition = options.gridPosition;
    this.skills = options.skills ?? [];
    this.items = options.items ?? [];
    this.buffInstance = options.buffInstance ?? [];
    this.equipments = options.equipments ?? [];
  }
}
