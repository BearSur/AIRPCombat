// 地图的列数和行数。
export const board = { columns: 26, rows: 39 };

// 一格地图在缩放前的像素边长。
export const tileSize = 40;

// 玩家每回合可移动的格数。
export const maxMovement = 8;

// 从地图左上角出发的零基坐标。
export type Cell = {
  // 从左往右的列号。
  x: number;
  // 从上往下的行号。
  y: number;
};

// 一枚棋子的展示和初始布置信息。
export type Actor = {
  // 棋子的稳定标识。
  id: string;
  // 界面显示名称。
  name: string;
  // 用于描边和标注的阵营。
  side: "player" | "enemy";
  // 在参考图行动条中的头像顺序。
  portrait: number;
  // 状态栏展示的生命、法力与耐力上限。
  resources: readonly [number, number, number];
  // 重置时的格子。
  start: Cell;
};

// 演示场景中唯一可移动的角色。
export const player: Actor = {
  id: "ranger",
  name: "巡林客",
  side: "player",
  portrait: 0,
  resources: [328, 120, 100],
  start: { x: 12, y: 21 },
};

// 演示场景中的出场顺序，首位是当前行动角色。
export const actors: Actor[] = [
  player,
  { id: "guardian", name: "持盾卫士", side: "player", portrait: 1, resources: [360, 40, 110], start: { x: 11, y: 23 } },
  { id: "duelist", name: "银发剑士", side: "player", portrait: 2, resources: [290, 60, 120], start: { x: 9, y: 23 } },
  { id: "mage", name: "林地术士", side: "player", portrait: 3, resources: [220, 180, 80], start: { x: 13, y: 24 } },
  { id: "skirmisher", name: "哥布林斥候", side: "enemy", portrait: 4, resources: [120, 30, 60], start: { x: 14, y: 16 } },
  { id: "raider", name: "哥布林袭击者", side: "enemy", portrait: 5, resources: [160, 20, 90], start: { x: 16, y: 18 } },
  { id: "sentry", name: "哥布林哨兵", side: "enemy", portrait: 6, resources: [140, 40, 80], start: { x: 11, y: 16 } },
  { id: "wolf", name: "灰狼", side: "enemy", portrait: 7, resources: [110, 0, 100], start: { x: 18, y: 18 } },
];

// 道路上的固定障碍，包含起点右侧供绕行演示的格子。
export const obstacles: Cell[] = [
  { x: 13, y: 21 },
  { x: 8, y: 17 },
  { x: 8, y: 18 },
  { x: 9, y: 18 },
  { x: 17, y: 20 },
  { x: 17, y: 21 },
  { x: 18, y: 21 },
];

// 依次检查上、左、右、下，让同长度的路径选择稳定。
const steps: Cell[] = [
  { x: 0, y: -1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
];

// 把坐标转换成适合用作索引的稳定字符串。
export function cellKey({ x, y }: Cell): string {
  return `${x},${y}`;
}

// 判断格子是否在有效地图范围内。
export function isOnBoard({ x, y }: Cell): boolean {
  return x >= 0 && x < board.columns && y >= 0 && y < board.rows;
}

// 从起点做四向广度优先搜索，返回预算内的最短路径，路径首格不含起点。
export function findReachable(start: Cell, budget: number, blocked: readonly Cell[]): Map<string, Cell[]> {
  const blockedKeys = new Set(blocked.map(cellKey));
  const visited = new Set([cellKey(start)]);
  const paths = new Map<string, Cell[]>();
  const queue = [start];

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const path = paths.get(cellKey(current)) ?? [];
    if (path.length >= budget) continue;

    for (const step of steps) {
      const next = { x: current.x + step.x, y: current.y + step.y };
      const key = cellKey(next);
      if (!isOnBoard(next) || blockedKeys.has(key) || visited.has(key)) continue;

      visited.add(key);
      paths.set(key, [...path, next]);
      queue.push(next);
    }
  }

  return paths;
}
