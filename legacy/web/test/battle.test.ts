import assert from "node:assert/strict";
import { test } from "node:test";
import { actors, board, findReachable, maxMovement, obstacles, player } from "../src/battle.ts";

// 演示地图中的障碍与固定棋子都占用格子。
const blocked = [...obstacles, ...actors.slice(1).map(actor => actor.start)];

test("空旷的目标可以直接走三步到达", () => {
  const paths = findReachable(player.start, maxMovement, blocked);
  assert.deepEqual(paths.get("12,18"), [
    { x: 12, y: 20 }, { x: 12, y: 19 }, { x: 12, y: 18 },
  ]);
});

test("障碍后的两格直线距离需要绕行四步", () => {
  const paths = findReachable(player.start, maxMovement, blocked);
  assert.deepEqual(paths.get("14,21"), [
    { x: 12, y: 20 }, { x: 13, y: 20 }, { x: 14, y: 20 }, { x: 14, y: 21 },
  ]);
  assert.equal(paths.has("13,21"), false);
  assert.equal(paths.has("11,23"), false);
  assert.equal(findReachable(player.start, 3, blocked).has("14,21"), false);
});

test("不允许超预算、越界或移动到起始格", () => {
  const corner = { x: board.columns - 1, y: board.rows - 1 };
  const paths = findReachable(corner, 1, []);
  assert.deepEqual([...paths.keys()], ["25,37", "24,38"]);
  assert.equal(findReachable(corner, 0, []).size, 0);
});
