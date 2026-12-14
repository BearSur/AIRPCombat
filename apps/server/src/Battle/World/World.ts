import { IdGenerator } from '../IdGenerator.js';
import type { IdCounters } from '../IdGenerator.js';
import type { Unit } from '../Unit/Unit.js';
import type { BattleState } from '../BattleState.js';
import { createDynamicEntitiesState } from '../dynamicEntities/state.js';
import type { ForgeOptions } from '../dynamicEntities/forgeRunner.js';
import type { DynamicEntitiesState } from '../dynamicEntities/types.js';
import { createTerrainState } from '../terrain/state.js';
import type { TerrainState } from '../terrain/types.js';
import { BattleMap } from './BattleMap.js';

export interface BalanceScale {
  baseHp: number;
  expectedDamage: number;
  baseDC: number;
  note?: string;
}

export class World {
  #forgeOptions?: ForgeOptions;
  get forgeOptions(): ForgeOptions | undefined { return this.#forgeOptions; }
  set forgeOptions(options: ForgeOptions | undefined) { this.#forgeOptions = options; }

  readonly idGenerator: IdGenerator;
  readonly terrain: TerrainState;
  readonly dynamicEntities: DynamicEntitiesState;
  // 开局 Agent 设定的本场全局动态数值参考标尺（纯透传，不强制覆盖既有角色卡数值）。
  balanceScale?: BalanceScale;
  // 世界中的所有单位，不随行动顺序变化而移除。
  units: Unit[];
  battleMap: BattleMap;
  battleState: BattleState;

  // 新战斗从 1 分配 ID；恢复战斗时传入快照中的计数。
  constructor(battleMap: BattleMap, idCounters?: Partial<IdCounters>, forgeOptions?: ForgeOptions) {
    this.idGenerator = new IdGenerator(idCounters);
    this.terrain = createTerrainState();
    this.dynamicEntities = createDynamicEntitiesState();
    this.#forgeOptions = forgeOptions;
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

export function findUnit(world: World, id: string): Unit {
  const matchingUnits = world.units.filter(unit => unit.id === id);
  if (matchingUnits.length !== 1) {
    throw new Error('单位 ID 不存在或不唯一：' + id);
  }
  return matchingUnits[0]!;
}
