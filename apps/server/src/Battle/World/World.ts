import type { ResolvedModBundle } from '../mods/types.js';
import { IdGenerator } from '../IdGenerator.js';
import type { IdCounters } from '../IdGenerator.js';
import type { Unit } from '../Unit/Unit.js';
import type { BattleState } from '../BattleState.js';
import {BattleMap} from "./BattleMap.js";
import { PluginHost, type BattlePlugin } from '../plugins/index.js';

export interface BalanceScale {
  baseHp: number;
  expectedDamage: number;
  baseDC: number;
  note?: string;
}

export class World {
  readonly #resolvedMods?: ResolvedModBundle;
  get resolvedMods() { return this.#resolvedMods; }
  readonly #pluginHost: PluginHost;
  readonly #pluginStates = new Map<string, unknown>();
  get pluginHost() { return this.#pluginHost; }
  get pluginStates() { return this.#pluginStates; }

  readonly idGenerator: IdGenerator;
  // 开局 Agent 设定的本场全局动态数值参考标尺（纯透传，不强制覆盖既有角色卡数值）。
  balanceScale?: BalanceScale;
  // 世界中的所有单位，不随行动顺序变化而移除。
  units: Unit[];
  battleMap: BattleMap;
  battleState: BattleState;
  // 新战斗从 1 分配 ID；恢复战斗时传入快照中的计数。
  constructor(battleMap: BattleMap, idCounters?: Partial<IdCounters>, plugins?: readonly BattlePlugin[], resolvedMods?: ResolvedModBundle) {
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
    this.#pluginHost = new PluginHost(plugins);
    this.#resolvedMods = resolvedMods;
    this.pluginHost.attachWorld(this);
    if (resolvedMods) this.pluginHost.applyModBundle(this, resolvedMods);
  }
}
