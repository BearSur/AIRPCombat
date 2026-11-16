import { IdGenerator } from '../IdGenerator.js';
import type { IdCounters } from '../IdGenerator.js';
import type { Unit } from '../Unit/Unit.js';
import {BattleMap} from "./BattleMap.js";
// 战斗世界，保存地图和参与战斗的单位列表。
export class World {
  readonly idGenerator: IdGenerator;
  units: Unit[];
  battleMap: BattleMap;
  // 新战斗从 1 分配 ID；恢复战斗时传入快照中的计数。
  constructor(battleMap: BattleMap, idCounters?: Partial<IdCounters>) {
    this.idGenerator = new IdGenerator(idCounters);
    this.battleMap = battleMap;
    this.units = [];
  }
}
