import type { Grid } from './Grid.js';
import type { Unit } from './Unit.js';

// 战斗世界，保存地图和参与战斗的单位列表。
export class World {
  grid: Grid;
  units: Unit[];

  // 创建世界，初始单位列表为空。
  constructor(grid: Grid) {
    this.grid = grid;
    this.units = [];
  }
}
