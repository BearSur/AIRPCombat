import { IdGenerator } from '../IdGenerator.js';
import type { IdCounters } from '../IdGenerator.js';
import type { Unit } from '../Unit/Unit.js';
import type { BattleState } from '../BattleState.js';
import {BattleMap} from "./BattleMap.js";
// 战斗世界，保存地图和参与战斗的单位列表。
export class World {
  // 本场战斗的实体 ID 生成器。
  readonly idGenerator: IdGenerator;
  // 世界中的所有单位，不随行动顺序变化而移除。
  units: Unit[];
  // 战斗地图。
  battleMap: BattleMap;
  // 战斗流程进度，随世界一起序列化。
  battleState: BattleState;
  // 新战斗从 1 分配 ID；恢复战斗时传入快照中的计数。
  constructor(battleMap: BattleMap, idCounters?: Partial<IdCounters>) {
    this.idGenerator = new IdGenerator(idCounters);
    this.battleMap = battleMap;
    this.units = [];
    this.battleState = {
      phase: 'preparing',
      round: 0,
      turnOrder: [],
      turnIndex: null,
      endReason: null,
    };
  }
}
