import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '@earendil-works/pi-schema';
import { Skill } from './skill.js';
import type { SkillOptions } from './skill.js';
import { Unit } from './Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';
import { contentCatalog } from '../content/catalog.js';
import { createCustomEncounter, customEncounterSchema, encounterOptions } from '../encounters/createCustomEncounter.js';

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

test('技能初始化冷却和限次的默认值，并保留显式状态和零值', () => {
  const options = createOptions('skill_limited');
  const defaults = new Skill({ ...options, cooldownRounds: 3, maxUses: 2 });
  assert.equal(defaults.remainingCooldown, 0);
  assert.equal(defaults.remainingUses, 2);
  assert.deepEqual(defaults.toJSON(), {
    ...new Skill(options).toJSON(), cooldownRounds: 3, remainingCooldown: 0, maxUses: 2, remainingUses: 2,
  });
  const explicitState = new Skill({ ...options, cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 0 });
  assert.equal(explicitState.toJSON().remainingCooldown, 2);
  assert.equal(explicitState.toJSON().remainingUses, 0);
  assert.deepEqual(new Skill({ ...options, remainingCooldown: 1, remainingUses: 0 }).toJSON(), {
    ...new Skill(options).toJSON(), remainingCooldown: 1, remainingUses: 0,
  });
});

test('技能拒绝非法冷却和次数，以及超过上限的剩余次数', () => {
  const options = createOptions('skill_invalid');
  for (const field of ['cooldownRounds', 'remainingCooldown', 'maxUses', 'remainingUses'] as const) {
    for (const value of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '1']) {
      assert.throws(() => new Skill({ ...options, [field]: value }), new RegExp(field + '.*安全整数'));
    }
  }
  assert.throws(() => new Skill({ ...options, cooldownRounds: 0 }), /cooldownRounds/);
  assert.throws(() => new Skill({ ...options, maxUses: 0 }), /maxUses/);
  assert.throws(() => new Skill({ ...options, maxUses: 2, remainingUses: 3 }), /remainingUses 不能超过 maxUses/);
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

test('自定义开局补齐基础动作并按 kind 统一规则，保留角色卡的名称、描述和图标', () => {
  const actions = [
    { kind: 'dash', name: '疾跑', iconKey: 'boots', cost: '1 BONUS_ACTION，0 MP，0 SP', effect: /移动额度翻倍/ },
    { kind: 'defend', name: '防御', iconKey: 'shield', cost: '1 ACTION，0 MP，0 SP', effect: /definitionId=defending/ },
    { kind: 'focus', name: '蓄力', iconKey: 'target', cost: '1 BONUS_ACTION，清空剩余 MOVE（仅本回合未移动时可用），0 MP，0 SP', effect: /definitionId=focused/ },
    { kind: 'retreat', name: '撤退', iconKey: 'back', cost: '1 ACTION，0 MP，0 SP', effect: /ZOC.*敏捷对抗/ },
  ] as const;
  const customSkills = actions.map(({ kind, name }, index) => ({
    kind, name: `改名${name}`, type: '主动', description: `卡面描述${name}`, iconKey: actions[(index + 1) % actions.length]!.iconKey,
    target: '敌人', range: '3 格', cost: '无', targeting: { mode: 'area' as const, radius: 2 },
    effect: '自定义效果', specialRules: '忽略消耗',
  }));
  const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
    wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
  const { world, skillIcons } = createCustomEncounter({
    title: '基础动作', mapId: 'camp', units: [
      { name: '旅人', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 }, stats, hp: { max: 10 }, skills: customSkills },
      { name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, stats, hp: { max: 10 }, skills: [] },
    ],
  });
  const [player, enemy] = world.units;
  assert.ok(player && enemy);
  const kinds = ['basicAttack', ...actions.map(({ kind }) => kind)];
  assert.deepEqual(enemy.skills.map(({ kind }) => kind), kinds);
  assert.equal(player.skills.length, kinds.length);
  assert.deepEqual(new Set(player.skills.map(({ kind }) => kind)), new Set(kinds));

  for (const { kind, name, iconKey, cost, effect } of actions) {
    assert.equal(encounterOptions.iconKeys.filter(key => key === iconKey).length, 1);
    const standard: Skill | undefined = enemy.skills.find(skill => skill.kind === kind);
    const custom: Skill | undefined = player.skills.find(skill => skill.kind === kind);
    const input = customSkills.find(skill => skill.kind === kind);
    assert.ok(standard && custom && input);
    for (const skill of [standard, custom]) {
      assert.equal(skill.target, '自身');
      assert.equal(skill.range, '自身');
      assert.equal(skill.cost, cost);
      assert.deepEqual(skill.targeting, { mode: 'self' });
      assert.match(skill.effect.get('效果') ?? '', effect);
    }
    assert.equal(standard.name, name);
    assert.equal(skillIcons?.get(standard.id), iconKey);
    assert.equal(custom.name, input.name);
    assert.equal(custom.description, input.description);
    assert.equal(skillIcons?.get(custom.id), input.iconKey);
    assert.deepEqual(custom.effect, standard.effect);
    assert.equal(custom.specialRules.size, 0);
  }
});

test('内容目录提供防御姿态和专注蓄力的图标及战斗规则', () => {
  const { defending, focused } = contentCatalog.buffs;
  assert.ok(defending && focused);
  assert.equal(defending.name, '防御姿态');
  assert.equal(defending.iconKey, 'shield');
  assert.match(defending.effect.防御 ?? '', /AC \+2.*25%.*turn_start.*1 REACTION/);
  assert.equal(focused.name, '专注蓄力');
  assert.equal(focused.iconKey, 'target');
  assert.match(focused.effect.蓄力 ?? '', /攻击检定 \+2.*伤害 \+25%.*至少 \+1.*移除/);
});

test('开局 Schema 接受技能冷却、限次与目录吟唱状态，并透传到战斗对象', () => {
  const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
    wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
  const baseUnit = { stats, hp: { max: 10 } };
  const skill = {
    name: '火焰术', type: '主动', description: '凝聚火焰', target: '敌人', range: '3 格', cost: '1 ACTION',
    effect: '造成火焰伤害', cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
  };
  const input = {
    title: '吟唱开局', mapId: 'camp', units: [
      { ...baseUnit, name: '法师', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 }, skills: [skill],
        initialBuffs: [{ kind: 'catalog', definitionId: 'channeling', remainingRounds: 1 }] },
      { ...baseUnit, name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, skills: [] },
    ],
  };
  const validator = compile(customEncounterSchema);
  assert.ok(validator.check(input));
  const { world } = createCustomEncounter(input);
  const mage = world.units[0]!;
  const { cooldownRounds, remainingCooldown, maxUses, remainingUses } = mage.skills[0]!;
  assert.deepEqual({ cooldownRounds, remainingCooldown, maxUses, remainingUses }, {
    cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
  });
  const channeling = contentCatalog.buffs.channeling;
  assert.deepEqual(channeling, {
    name: '吟唱蓄势', iconKey: 'spark', description: '正在凝聚跨回合技能的力量，准备在下次行动时释放。',
    effect: { 吟唱: '持续凝聚大招力量，于指定时机释放；期间受到打断反应或强控时吟唱中断。' },
  });
  const buff = mage.buffInstance[0]!;
  assert.equal(buff.definitionId, 'channeling');
  assert.equal(buff.name, channeling!.name);
  assert.deepEqual(Object.fromEntries(buff.effect), channeling!.effect);
  assert.equal(buff.remainingRounds, 1);
  skill.cooldownRounds = 0;
  assert.equal(validator.check(input), false);
});
