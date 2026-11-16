import type { Grid } from './Grid.js';
import type { Unit } from '../Unit/Unit.js';
import {BattleMap} from "./BattleMap.js";
// 战斗世界，保存地图和参与战斗的单位列表。
export class World {
  units: Unit[];
  battleMap: BattleMap;
  // 创建世界，初始单位列表为空。
  constructor(battleMap: BattleMap) {
    this.battleMap = battleMap;
    this.units = [];
  }
}
