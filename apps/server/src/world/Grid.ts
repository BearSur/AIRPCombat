// 战斗地图，宽和高均以格子数量表示。
export class Grid {
  width: number;
  height: number;

  // 创建指定宽高的地图。
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
}
