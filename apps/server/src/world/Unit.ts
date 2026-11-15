// 战斗单位，保存名称、当前生命值和地图上的格子坐标。
export class Unit {
  name: string;
  hp: number;
  x: number;
  y: number;

  // 使用传入的数据创建单位。
  constructor(name: string, hp: number, x: number, y: number) {
    this.name = name;
    this.hp = hp;
    this.x = x;
    this.y = y;
  }
}
