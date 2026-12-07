import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '@earendil-works/pi-schema';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buffIconKeys } from './BuffInstance.js';
import { Skill } from './skill.js';
import type { SkillCostSpec, SkillOptions } from './skill.js';
import { Unit } from './Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';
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

test('技能独立复制并深冻结结构化消耗，序列化保留原资源键和显式 false', () => {
  const item = { resource: 'FocusPoint', amount: 2 };
  const resources = [item, { resource: 'focuspoint', amount: 1 }];
  const input = { action: 'NONE', resources, conditional: false } satisfies SkillCostSpec;
  const skill = new Skill({ ...createOptions('skill_cost'), costSpec: input });
  const costSpec = skill.costSpec!;
  assert.notEqual(costSpec, input);
  assert.notEqual(costSpec.resources, resources);
  assert.notEqual(costSpec.resources?.[0], item);
  assert.ok(Object.isFrozen(costSpec));
  assert.ok(Object.isFrozen(costSpec.resources));
  assert.ok(Object.isFrozen(costSpec.resources?.[0]));
  item.amount = 99;
  resources.pop();
  assert.deepEqual(JSON.parse(JSON.stringify(skill)).costSpec, {
    action: 'NONE', resources: [{ resource: 'FocusPoint', amount: 2 }, { resource: 'focuspoint', amount: 1 }],
    conditional: false,
  });
  assert.equal(Object.hasOwn(new Skill(createOptions('skill_no_cost')).toJSON(), 'costSpec'), false);
});

test('技能拒绝非法结构化消耗，并报告具体字段或重复资源键', () => {
  const invalidSpecs = [
    [null, /costSpec 必须是对象/],
    [{ action: 'MOVE' }, /costSpec\.action/],
    [{ conditional: 'true' }, /conditional 必须是布尔值/],
    [{ resources: {} }, /resources 必须是数组/],
    [{ resources: [null] }, /resource 必须是非空白字符串/],
    [{ resources: [{ resource: '  ', amount: 1 }] }, /resource 必须是非空白字符串/],
    [{ resources: [{ resource: 'MP', amount: 1 }, { resource: 'MP', amount: 2 }] }, /资源键「MP」重复/],
    ...[undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2'].map(amount =>
      [{ resources: [{ resource: 'MP', amount }] }, /「MP」的 amount.*安全整数/] as const),
  ] as const;
  const options = createOptions('skill_invalid_cost');
  for (const [costSpec, message] of invalidSpecs) {
    assert.throws(() => new Skill({ ...options, costSpec: costSpec as SkillCostSpec }), message);
  }
});

test('世界 JSON 和两版工具完整保留技能字段、多个效果与特殊规则', async () => {
  const world = new World(new BattleMap(2, 2));
  const options = createOptions(world.idGenerator.next('skill'));
  options.costSpec = { action: 'ACTION', resources: [{ resource: 'MP', amount: 10 }] };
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
    {
      kind: 'dash', name: '疾跑', iconKey: 'boots', target: '自身', range: '自身',
      cost: '1 ACTION，0 MP，0 SP', actionCost: 'ACTION', targeting: { mode: 'self' }, effect: /移动力翻倍/,
    },
    {
      kind: 'defend', name: '防御', iconKey: 'shield', target: '自身', range: '自身',
      cost: '1 ACTION，0 MP，0 SP', actionCost: 'ACTION', targeting: { mode: 'self' },
      effect: /攻击检定处于劣势/,
    },
    {
      kind: 'disengage', name: '脱离', iconKey: 'back', target: '自身', range: '自身',
      cost: '1 ACTION，0 MP，0 SP', actionCost: 'ACTION', targeting: { mode: 'self' },
      effect: /移动与跳跃不触发借机攻击/,
    },
    {
      kind: 'help', name: '协助', iconKey: 'heal', target: '自身或相邻友军', range: '自身或 1 格',
      cost: '1 ACTION，0 MP，0 SP', actionCost: 'ACTION', targeting: { mode: 'unit' },
      effect: /摆脱倒地.*浅层异常/,
    },
    {
      kind: 'jump', name: '跳跃', iconKey: 'jump', target: '一处空地', range: '受剩余 MOVE 限制',
      cost: '1 BONUS_ACTION + MOVE', actionCost: 'BONUS_ACTION',
      targeting: { mode: 'cell' }, effect: /跃向空地.*坠落伤害.*借机/,
    },
    {
      kind: 'shove', name: '推挤', iconKey: 'hand', target: '相邻角色或可推物件', range: '1 格',
      cost: '1 BONUS_ACTION，0 MP，0 SP', actionCost: 'BONUS_ACTION', targeting: { mode: 'unit' },
      effect: /推开相邻角色或可推物件/,
    },
    {
      kind: 'interact', name: '交互', iconKey: 'gloves', target: '相邻场景物件', range: '1 格',
      cost: '默认 1 BONUS_ACTION（或从物件规则）', actionCost: 'BONUS_ACTION', targeting: { mode: 'unit' },
      effect: /操作相邻场景物件/,
    },
    {
      kind: 'grab', name: '拾取', iconKey: 'hand', target: '相邻物件或角色', range: '1 格',
      cost: '1 BONUS_ACTION，0 MP，0 SP', actionCost: 'BONUS_ACTION', targeting: { mode: 'unit' },
      effect: /搬起相邻物件.*抓举相邻角色/,
    },
    {
      kind: 'throw', name: '投掷', iconKey: 'target', target: '角色、物件或空地', range: '按力量与重量裁定',
      cost: '1 ACTION，0 MP，0 SP', actionCost: 'ACTION', targeting: { mode: 'any' },
      effect: /扔出已举起的物件或敌人/,
    },
    {
      kind: 'improvise', name: '见机行事', iconKey: 'spark', target: '任意目标', range: '视想法与场景而定',
      cost: '动态裁定', actionCost: 'NONE', targeting: { mode: 'any' },
      effect: /裁判询问并灵活裁决/,
    },
  ] as const;
  const costSpec = { action: 'NONE', conditional: true } as const;
  const customStandardSkills = actions.map(({ kind, name }, index) => ({
    kind, name: `改名${name}`, type: '主动', description: `卡面描述${name}`, iconKey: actions[(index + 1) % actions.length]!.iconKey,
    target: '敌人', range: '3 格', cost: '无', targeting: { mode: 'area' as const, radius: 2 },
    effect: '自定义效果', specialRules: '忽略消耗', costSpec,
  }));
  const customSkills = [...customStandardSkills, {
    ...customStandardSkills[0]!, kind: 'basicAttack' as const, name: '自定义普攻', targeting: undefined,
  }];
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
  for (const unit of [player, enemy]) {
    assert.deepEqual(unit.skills.find(({ kind }) => kind === 'basicAttack')?.costSpec, { action: 'ACTION' });
  }
  assert.match(enemy.skills.find(({ kind }) => kind === 'basicAttack')?.effect.get('效果') ?? '', /主手武器.*力量调整值/);

  for (const { kind, name, iconKey, target, range, cost, actionCost, targeting, effect } of actions) {
    assert.equal(encounterOptions.iconKeys.filter(key => key === iconKey).length, 1);
    const standard: Skill | undefined = enemy.skills.find(skill => skill.kind === kind);
    const custom: Skill | undefined = player.skills.find(skill => skill.kind === kind);
    const input = customSkills.find(skill => skill.kind === kind);
    assert.ok(standard && custom && input);
    for (const skill of [standard, custom]) {
      assert.equal(skill.target, target);
      assert.equal(skill.range, range);
      assert.equal(skill.cost, cost);
      assert.deepEqual(
        skill.costSpec,
        kind === 'improvise' || kind === 'interact' ? { action: actionCost, conditional: true } : { action: actionCost },
      );
      assert.deepEqual(skill.targeting, targeting);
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

test('开局 Schema 接受技能冷却、限次与自定义吟唱状态，并透传到战斗对象', () => {
  const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
    wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
  const baseUnit = { stats, hp: { max: 10 } };
  const skill = {
    name: '火焰术', type: '主动', description: '凝聚火焰', target: '敌人', range: '3 格', cost: '1 ACTION',
    costSpec: { action: 'ACTION', resources: [{ resource: 'MP', amount: 2 }], conditional: true },
    effect: '造成火焰伤害', cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
  };
  const channeling = {
    name: '吟唱蓄势', description: '正在凝聚跨回合技能的力量，准备在下次行动时释放。',
    effect: '持续凝聚大招力量，于指定时机释放；期间受到打断反应或强控时吟唱中断。',
    remainingRounds: 1,
  };
  const input = {
    title: '吟唱开局', mapId: 'camp', units: [
      { ...baseUnit, name: '法师', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 }, skills: [skill],
        initialBuffs: [channeling] },
      { ...baseUnit, name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, skills: [] },
    ],
  };
  const validator = compile(customEncounterSchema);
  assert.ok(validator.check(input));
  const { world } = createCustomEncounter(input);
  const mage = world.units[0]!;
  const { costSpec, cooldownRounds, remainingCooldown, maxUses, remainingUses } = mage.skills[0]!;
  assert.deepEqual(costSpec, skill.costSpec);
  assert.deepEqual({ cooldownRounds, remainingCooldown, maxUses, remainingUses }, {
    cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
  });
  const buff = mage.buffInstance[0]!;
  assert.equal(buff.name, channeling.name);
  assert.equal(buff.description, channeling.description);
  assert.deepEqual(Object.fromEntries(buff.effect), { 效果: channeling.effect });
  assert.equal(buff.remainingRounds, 1);
  const resourceCost = skill.costSpec.resources[0]!;
  skill.costSpec.resources.push({ ...resourceCost });
  assert.ok(validator.check(input));
  assert.throws(() => createCustomEncounter(input), /技能「火焰术」的 costSpec.*资源键「MP」重复/);
  skill.costSpec.resources.pop();
  resourceCost.amount = 0;
  assert.equal(validator.check(input), false);
  resourceCost.amount = 2;
  skill.cooldownRounds = 0;
  assert.equal(validator.check(input), false);
});

test('角色可配置不设上限的基础每回合行动数，且 costSpec 支持 actionAmount 消耗多个行动', () => {
  const stats = {
    strength: 12, dexterity: 18, constitution: 12, intelligence: 10,
    wisdom: 10, charisma: 10, armorClass: 15, speedCells: 6,
    actionsPerTurn: 10, bonusActionsPerTurn: 3, reactionsPerRound: 4,
  };
  const multiCostSkill = {
    name: '绝命十连', type: '主动', description: '消耗三个动作倾泻连斩',
    target: '敌人', range: '1 格', cost: '3 ACTION',
    costSpec: { action: 'ACTION' as const, actionAmount: 3 },
    effect: '连续斩击',
  };
  const input = {
    title: '多动测试', mapId: 'camp', units: [
      { name: '剑圣', teamId: '旅人', controller: 'player' as const, position: { x: 1, y: 1 }, stats, hp: { max: 30 }, skills: [multiCostSkill] },
      { name: '守卫', teamId: '守卫', controller: 'agent' as const, position: { x: 2, y: 1 },
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
        hp: { max: 20 }, skills: [] },
    ],
  };
  const validator = compile(customEncounterSchema);
  assert.ok(validator.check(input));
  const { world } = createCustomEncounter(input);
  const hero = world.units[0]!;
  assert.equal(hero.resources.ACTION?.max, 10);
  assert.equal(hero.resources.BONUS_ACTION?.max, 3);
  assert.equal(hero.resources.REACTION?.max, 4);
  assert.equal(hero.resources.REACTION?.current, 4);
  assert.deepEqual(hero.skills[0]?.costSpec, { action: 'ACTION', actionAmount: 3 });

  assert.throws(() => new Skill({
    id: 'bad_action_amount', name: '非法多动', type: '主动', description: '测试',
    target: '自身', range: '自身', cost: '无',
    costSpec: { action: 'NONE', actionAmount: 2 },
    effect: new Map(),
  }), /actionAmount 仅在指定了非 NONE/);
});

test('全部开放的 iconKeys 与 buffIconKeys 均存在于前端图标库，开局可为物品、装备与初始状态指定 iconKey', () => {
  const dataJs = readFileSync(new URL('../../../../battle-ui/data.js', import.meta.url), 'utf8');
  const ctx: { globalThis: { AIRPCombatIcons?: Record<string, string> } } = { globalThis: {} };
  vm.runInNewContext(dataJs, ctx);
  const uiIcons = ctx.globalThis.AIRPCombatIcons ?? {};
  for (const key of encounterOptions.iconKeys) {
    assert.ok(Object.hasOwn(uiIcons, key), `缺少前端图标：${key}`);
  }
  for (const key of buffIconKeys) {
    assert.ok(encounterOptions.iconKeys.includes(key), `buffIconKeys 中的 ${key} 未包含在 iconKeys 中`);
  }

  const stats = {
    strength: 10, dexterity: 14, constitution: 12, intelligence: 10,
    wisdom: 12, charisma: 10, armorClass: 13, speedCells: 5,
  };
  const input = {
    title: '图标贯通', mapId: 'camp', units: [
      {
        name: '游侠', teamId: '旅人', controller: 'player' as const, position: { x: 1, y: 1 }, stats, hp: { max: 20 },
        skills: [{
          name: '淬毒弩箭', type: '主动', description: '射出淬毒弩箭', target: '敌人', range: '6 格',
          cost: '1 ACTION', effect: '造成穿刺与毒素伤害', iconKey: 'crossbow',
        }],
        items: [{
          kind: 'custom' as const, name: '蛇毒瓶', description: '涂抹或投掷', count: 2,
          effect: '施加中毒', iconKey: 'poison',
        }],
        equipments: [{
          kind: 'custom' as const, name: '暗影斗篷', type: '防具', slot: '背部',
          description: '融入阴影', isEquipped: true, iconKey: 'cloak',
        }],
        initialBuffs: [{
          name: '潜行警戒', description: '隐蔽观察', effect: '先攻优势',
          remainingRounds: null, category: 'passive' as const, iconKey: 'hood',
        }],
      },
      { name: '守卫', teamId: '守卫', controller: 'agent' as const, position: { x: 2, y: 1 }, stats, hp: { max: 20 }, skills: [] },
    ],
  };
  const validator = compile(customEncounterSchema);
  assert.ok(validator.check(input));
  const { world } = createCustomEncounter(input);
  const ranger = world.units[0]!;
  assert.equal(ranger.skills[0]?.iconKey, 'crossbow');
  assert.equal(ranger.items[0]?.iconKey, 'poison');
  assert.equal(ranger.equipments[0]?.iconKey, 'cloak');
  assert.equal(ranger.buffInstance[0]?.iconKey, 'hood');

  input.units[0]!.items![0]!.iconKey = 'not_a_real_icon';
  assert.equal(validator.check(input), false);
});
