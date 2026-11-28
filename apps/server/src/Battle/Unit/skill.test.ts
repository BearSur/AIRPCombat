import assert from 'node:assert/strict';
import test from 'node:test';
import { Skill } from './skill.js';
import type { SkillOptions } from './skill.js';
import { Unit } from './Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';

function createOptions(id: string): SkillOptions {
  return {
    id,
    name: '火焰术',
    type: '自定义技能类型',
    description: '以火焰攻击并点燃目标。',
    target: '一个敌方单位',
    range: '18米',
    cost: '消耗一个动作和10点MP',
    effect: new Map([
      ['伤害', '立即造成2d6点火焰伤害。'],
      ['燃烧', '持续3轮，每轮开始受到1d6点火焰伤害。'],
    ]),
    specialRules: new Map([
      ['豁免', '目标进行敏捷豁免，成功则直接伤害减半，且不附加燃烧。'],
      ['升环', '每提升一环，立即伤害增加1d6。'],
    ]),
  };
}

test('省略特殊规则时创建独立的空 Map，空效果可以序列化', () => {
  const options = createOptions('skill_external');
  delete options.specialRules;
  options.effect = new Map();
  options.cost = '无';
  const first = new Skill(options);
  const second = new Skill(options);
  assert.ok(first.specialRules instanceof Map);
  assert.notEqual(first.specialRules, second.specialRules);
  first.specialRules.set('条件', '仅在夜间使用。');
  assert.equal(second.specialRules.size, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(second)), {
    ...options,
    effect: {},
    specialRules: {},
  });
});

test('世界 JSON 和两版工具完整保留技能字段、多个效果与特殊规则', async () => {
  const world = new World(new BattleMap(2, 2));
  const options = createOptions(world.idGenerator.next('skill'));
  const skill = new Skill(options);
  world.units.push(new Unit({
    id: world.idGenerator.next('unit'),
    name: '测试单位',
    stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
    resources: {},
    gridPosition: new GridPosition(0, 0),
    skills: [skill],
  }));
  const expected = {
    ...options,
    effect: {
      伤害: '立即造成2d6点火焰伤害。',
      燃烧: '持续3轮，每轮开始受到1d6点火焰伤害。',
    },
    specialRules: {
      豁免: '目标进行敏捷豁免，成功则直接伤害减半，且不附加燃烧。',
      升环: '每提升一环，立即伤害增加1d6。',
    },
  };
  assert.deepEqual(JSON.parse(JSON.stringify(skill)), expected);
  const snapshot = JSON.parse(JSON.stringify(world));
  assert.deepEqual(snapshot.units[0].skills, [expected]);

  for (const createTool of [createGetWorldStateTool, createGetWorldStateToolExpanded]) {
    const result = await createTool(world).execute('skill-test', {});
    const block = result.content[0];
    if (block?.type !== 'text') throw new Error('工具未返回文本');
    const parsed = JSON.parse(block.text);
    assert.deepEqual(parsed.battleState, snapshot.battleState);
    assert.deepEqual(parsed.units, [{ ...snapshot.units[0], groundHeight: 0 }]);
  }
  assert.ok(skill.effect instanceof Map);
  assert.ok(skill.specialRules instanceof Map);
  assert.deepEqual(skill.effect, options.effect);
  assert.deepEqual(skill.specialRules, options.specialRules);
});
