import assert from 'node:assert/strict';
import test from 'node:test';
import { Unit } from './Unit.js';
import type { Resource } from './Resource.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';

function createUnit(resources: Record<string, Resource>): Unit {
  return new Unit({
    id: 'unit_1',
    name: '测试单位',
    stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
    resources,
    gridPosition: new GridPosition(0, 0),
  });
}

test('允许空资源、自定义资源、耗尽资源和合法边界', () => {
  assert.deepEqual(createUnit({}).resources, {});
  const resources = {
    rage: { name: '怒气', current: 0, max: 100, description: '受到伤害时积累。' },
    empty: { name: '零上限', current: 0, max: 0 },
    full: { name: '已满', current: 1.5, max: 1.5 },
  };
  const unit = createUnit(resources);
  assert.deepEqual(unit.resources, resources);
  assert.equal(Object.hasOwn(unit.resources, 'HP'), false);
  for (const key of ['HP', 'MP', 'SP', 'maxHP', 'maxMP', 'maxSP']) {
    assert.equal(Object.hasOwn(unit, key), false);
  }
});

test('非法数值明确报错，不修正输入', () => {
  const invalidValues = [
    { current: -1, max: 100 },
    { current: 0, max: -1 },
    { current: 101, max: 100 },
    { current: NaN, max: 100 },
    { current: Infinity, max: 100 },
    { current: -Infinity, max: 100 },
    { current: 0, max: NaN },
    { current: 0, max: Infinity },
    { current: 0, max: -Infinity },
  ];
  for (const values of invalidValues) {
    const resource = { name: '怒气', ...values };
    assert.throws(() => createUnit({ rage: resource }), /资源 rage/);
    assert.deepEqual(resource, { name: '怒气', ...values });
  }
});

test('世界 JSON 和两版 Agent 工具完整保留资源数据及说明', async () => {
  const world = new World(new BattleMap(2, 2));
  const resources = {
    rage: { name: '怒气', current: 0, max: 100, description: '受到伤害时积累。' },
  };
  world.units.push(createUnit(resources));
  const snapshot = JSON.parse(JSON.stringify(world));
  assert.deepEqual(snapshot.units[0].resources, resources);

  for (const createTool of [createGetWorldStateTool, createGetWorldStateToolExpanded]) {
    const tool = createTool(world);
    const result = await tool.execute('resource-test', {});
    const block = result.content[0];
    assert.equal(block?.type, 'text');
    if (block?.type !== 'text') throw new Error('工具未返回文本');
    const parsed = JSON.parse(block.text);
    assert.deepEqual(parsed.battleState, snapshot.battleState);
    assert.deepEqual(parsed.units, [{ ...snapshot.units[0], groundHeight: 0 }]);
    assert.equal(parsed.battleMap.width, 2);
    assert.equal(parsed.battleMap.height, 2);
  }
});
