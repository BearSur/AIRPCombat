import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { World } from '../../Battle/World/World.js';
import { Unit } from '../../Battle/Unit/Unit.js';
import { createBattleResources } from '../../Battle/Unit/Resource.js';
import { Equipment } from '../../Battle/Unit/equipment.js';
import { Item } from '../../Battle/Unit/item.js';
import { Skill } from '../../Battle/Unit/skill.js';
import { createBattleTools } from './createBattleTools.js';
import { createApplyChangesTool } from './applyChangesTool.js';
import { createBuffTools } from './buffTools.js';
import { createBattleFlowTools } from './battleFlowTools.js';
import { createEquipmentTools } from './equipmentTools.js';
import { createItemTools } from './itemTools.js';
import { MoveUnitTool } from './MoveUnitTool.js';
import { createQueryTools } from './queryTools.js';
import { RollDiceTool } from './RollDiceTool.js';

function fixture() {
    const world = new World(new BattleMap(5, 5));
    for (let index = 0; index < 2; index += 1) {
        world.units.push(new Unit({
            id: world.idGenerator.next('unit'), name: '哥布林',
            stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
            resources: { HP: { name: '生命', current: 10, max: 20 }, MP: { name: '魔力', current: 5, max: 10 } },
            gridPosition: new GridPosition(index, 0),
            skills: [new Skill({
                id: world.idGenerator.next('skill'), name: '火球', type: '主动', description: '火焰攻击',
                target: '敌人', range: '5 格', cost: '5 MP', effect: new Map([['伤害', '12 火焰伤害']]),
                specialRules: new Map([['抗性', '火焰抗性减半']]),
            })],
            items: index === 0 ? [new Item({
                id: world.idGenerator.next('item'), name: '治疗药水', description: '恢复生命', count: 2,
            })] : [],
            equipments: index === 0 ? [new Equipment({
                id: world.idGenerator.next('equipment'), name: '烈焰剑', type: '武器', slot: '主手',
                description: '备用长剑', isEquipped: false,
            })] : [],
        }));
    }
    const tools = [...createQueryTools(world), createApplyChangesTool(world), new MoveUnitTool(world),
        ...createItemTools(world), ...createEquipmentTools(world), ...createBuffTools(world), ...createBattleFlowTools(world), new RollDiceTool()];
    async function call(name: string, params: unknown) {
        const tool = tools.find(candidate => candidate.name === name);
        assert.ok(tool, '工具应注册：' + name);
        const result = await tool.execute('test', params);
        const block = result.content[0];
        assert.equal(block?.type, 'text');
        if (block?.type !== 'text') throw new Error('缺少 JSON 结果');
        return JSON.parse(block.text);
    }
    return { world, tools, call };
}

test('查询保留重名角色和完整规则，支持分组及 ID 交集，不泄漏实时引用', async () => {
    const { world, call } = fixture();
    const all = await call('get_units', { name: '哥布林' });
    assert.equal(all.units.length, 2);
    assert.deepEqual(all.units[0].stats, world.units[0]!.stats);
    const statsOnly = await call('get_units', { ids: ['unit_1'], sections: ['stats'] });
    assert.deepEqual(statsOnly.units[0], {
        id: 'unit_1', name: '哥布林', teamId: '', gridPosition: { x: 0, y: 0 }, stats: world.units[0]!.stats,
    });
    assert.deepEqual(all.units[0].skills[0].effect, { 伤害: '12 火焰伤害' });
    assert.deepEqual(all.units[0].skills[0].specialRules, { 抗性: '火焰抗性减半' });
    const summary = await call('get_units', { ids: ['unit_2'], name: '哥布林', sections: [] });
    assert.deepEqual(summary.units.map((unit: { id: string }) => unit.id), ['unit_2']);
    assert.equal('resources' in summary.units[0], false);
    assert.equal('stats' in summary.units[0], false);
    assert.equal((await call('get_units', { name: '不存在' })).units.length, 0);
    await assert.rejects(call('get_units', { ids: ['missing'] }));
    await assert.rejects(call('get_units', { sections: ['arbitrary.path'] }));
    world.units[0]!.resources.HP!.current = 1;
    assert.equal(all.units[0].resources.HP.current, 10);
});

test('技能结算同步扣蓝和伤害，报告截断后的实际变化，恢复受上限限制', async () => {
    const { world, call } = fixture();
    const result = await call('apply_changes', {
        reason: '火球', resourceChanges: [
            { unitId: 'unit_1', resource: 'MP', delta: -5 },
            { unitId: 'unit_2', resource: 'HP', delta: -12 },
        ],
    });
    assert.equal(world.units[0]!.resources.MP!.current, 0);
    assert.equal(world.units[1]!.resources.HP!.current, 0);
    assert.deepEqual(result.resourceChanges[1], {
        unitId: 'unit_2', resource: 'HP', requestedDelta: -12, actualDelta: -10, before: 10, current: 0, max: 20,
    });
    const healed = await call('apply_changes', { reason: '治疗', resourceChanges: [{ unitId: 'unit_2', resource: 'HP', delta: 100 }] });
    assert.equal(healed.resourceChanges[0].actualDelta, 20);
});

test('后项无效、资源不足、重复、溢出、未知字段均拒绝整批且保持世界不变', async () => {
    const { world, call } = fixture();
    const first = { unitId: 'unit_1', resource: 'MP', delta: -1 };
    const badChanges = [
        { unitId: 'missing', resource: 'HP', delta: -1 },
        { unitId: 'unit_2', resource: 'missing', delta: -1 },
        { unitId: 'unit_2', resource: 'toString', delta: -1 },
        { unitId: 'unit_2', resource: 'MP', delta: -6 },
        { unitId: 'unit_2', resource: 'HP', delta: -11, allowPartial: false },
        { unitId: 'unit_2', resource: 'HP', delta: NaN },
        { unitId: 'unit_2', resource: 'HP', delta: Infinity },
        { unitId: 'unit_2', resource: 'HP', delta: -1, allowPartial: 'true' },
        { unitId: 'unit_2', resource: 'HP', delta: -1, unknown: 1 },
        first,
    ];
    const before = JSON.stringify(world);
    for (const bad of badChanges) {
        await assert.rejects(call('apply_changes', { reason: '失败结算', resourceChanges: [first, bad] }));
        assert.equal(JSON.stringify(world), before);
    }
    world.units[1]!.resources.HP = { name: '生命', current: Number.MAX_VALUE, max: Number.MAX_VALUE };
    const beforeOverflow = JSON.stringify(world);
    await assert.rejects(call('apply_changes', {
        reason: '溢出', resourceChanges: [first, { unitId: 'unit_2', resource: 'HP', delta: Number.MAX_VALUE }],
    }));
    assert.equal(JSON.stringify(world), beforeOverflow);
});

test('自定义资源可显式允许扣至零，无效资源状态拒绝修改', async () => {
    const { world, call } = fixture();
    world.units[0]!.resources.vitality = { name: '生命力', current: 3, max: 10 };
    await call('apply_changes', { reason: '伤害', resourceChanges: [{ unitId: 'unit_1', resource: 'vitality', delta: -8, allowPartial: true }] });
    assert.equal(world.units[0]!.resources.vitality.current, 0);
    world.units[0]!.resources.vitality.current = -1;
    await assert.rejects(call('apply_changes', { reason: '损坏数据', resourceChanges: [{ unitId: 'unit_1', resource: 'vitality', delta: 1 }] }));
    assert.equal(world.units[0]!.resources.vitality.current, -1);
});

test('Buff 完整保留规则、生成 ID、刷新轮数并按实例解除，无效添加不消耗 ID', async () => {
    const { world, call } = fixture();
    const params = {
        unitId: 'unit_2', name: '燃烧', description: '持续伤害', sourceId: 'unit_1', remainingRounds: 3,
        effect: { 伤害: '回合开始受到 2 点伤害' }, specialRules: { 叠加: '同来源刷新' },
    };
    const before = JSON.stringify(world);
    await assert.rejects(call('add_buff', { ...params, remainingRounds: -1 }));
    await assert.rejects(call('add_buff', { ...params, effect: { 伤害: 2 } }));
    assert.equal(JSON.stringify(world), before);
    const added = await call('add_buff', params);
    assert.equal(added.buff.id, 'buff_1');
    assert.deepEqual(added.buff.specialRules, params.specialRules);
    assert.ok(world.units[1]!.buffInstance[0]!.effect instanceof Map);
    await call('update_buff', { unitId: 'unit_2', buffId: 'buff_1', remainingRounds: null });
    assert.equal(world.units[1]!.buffInstance[0]!.remainingRounds, null);
    await call('update_buff', { unitId: 'unit_2', buffId: 'buff_1', remainingRounds: 0 });
    assert.equal(world.units[1]!.buffInstance.length, 1);
    await assert.rejects(call('remove_buff', { unitId: 'unit_1', buffId: 'buff_1' }));
    assert.equal(world.units[1]!.buffInstance.length, 1);
    const removed = await call('remove_buff', { unitId: 'unit_2', buffId: 'buff_1' });
    assert.equal(removed.removed.id, 'buff_1');
    assert.equal(world.units[1]!.buffInstance.length, 0);
});

test('缺失护盾自动创建，叠加时按需提高上限，默认允许扣到零', async () => {
    const { world, call } = fixture();
    const unitId = 'unit_1';
    const apply = async (delta: number, options: { maxDelta?: number; allowPartial?: boolean } = {}) => {
        const result = await call('apply_changes', {
            reason: '临时护盾', resourceChanges: [{ unitId, resource: 'SHIELD', delta, ...options }],
        });
        return result.resourceChanges[0];
    };
    const resources = world.units[0]!.resources;
    assert.deepEqual(await apply(5), {
        unitId, resource: 'SHIELD', requestedDelta: 5, actualDelta: 5, before: 0, current: 5, max: 5,
    });
    assert.deepEqual(resources.SHIELD, { name: '护盾', current: 5, max: 5 });
    assert.equal((await apply(3)).max, 8);
    await assert.rejects(apply(-9, { allowPartial: false }), /资源不足/);
    assert.deepEqual(resources.SHIELD, { name: '护盾', current: 8, max: 8 });
    assert.equal((await apply(-9)).actualDelta, -8);
    assert.deepEqual(resources.SHIELD, { name: '护盾', current: 0, max: 8 });
    assert.equal((await apply(12, { maxDelta: 0 })).current, 8);
    assert.equal((await apply(2, { maxDelta: -4 })).current, 4);

    delete resources.SHIELD;
    assert.equal((await apply(5, { maxDelta: 3 })).max, 8);
    assert.equal(resources.SHIELD!.current, 5);
    delete resources.SHIELD;
    assert.equal((await apply(2, { maxDelta: -3 })).max, 0);
    assert.equal(resources.SHIELD!.current, 0);
});

test('专属资源创建和上限调整与整批资源变化原子提交', async () => {
    const { world, call } = fixture();
    const unitId = 'unit_1';
    const resources = world.units[0]!.resources;
    const apply = (...resourceChanges: object[]) => call('apply_changes', { reason: '资源变化', resourceChanges });
    const hp = { unitId, resource: 'HP', delta: 2, maxDelta: -12 };
    const rage = { unitId, resource: 'rage', delta: 3, maxDelta: 2, createIfMissing: { name: '怒气', description: '命中积累' } };
    const shield = { unitId, resource: 'SHIELD', delta: 4 };
    const mp = { unitId, resource: 'MP', delta: 0 };
    const original = JSON.stringify(world);
    for (const bad of [
        { ...mp, delta: -6 }, { ...mp, maxDelta: -11 }, { ...mp, maxDelta: Infinity },
        { ...mp, resource: 'ammo', createIfMissing: {} },
        { ...mp, resource: 'ammo', createIfMissing: { name: ' ' } },
        { ...mp, resource: 'ammo', createIfMissing: { name: '弹药', max: -1 } },
        { ...mp, resource: 'ammo', createIfMissing: { name: '弹药', max: 1 }, maxDelta: -2 },
        shield, rage,
    ]) {
        await assert.rejects(apply(hp, rage, shield, bad));
        assert.equal(JSON.stringify(world), original);
    }
    await apply(hp, rage, shield);
    assert.deepEqual(resources.HP, { name: '生命', current: 8, max: 8 });
    assert.deepEqual(resources.rage, { name: '怒气', current: 3, max: 5, description: '命中积累' });
    assert.deepEqual(resources.SHIELD, { name: '护盾', current: 4, max: 4 });
    await assert.rejects(apply({ unitId, resource: 'rage', delta: -4 }), /资源不足/);
    await apply({
        unitId, resource: 'ammo', delta: 5, maxDelta: -1, createIfMissing: { name: '弹药', max: 3 },
    });
    assert.deepEqual(resources.ammo, { name: '弹药', current: 2, max: 2 });
});

test('Buff 工具支持叠层与多字段更新，整组参数通过校验后才更新', async () => {
    const { world, call } = fixture();
    const unitId = 'unit_1';
    const params = { unitId, name: '灼烧', description: '持续伤害', remainingRounds: 3 };
    const original = JSON.stringify(world);
    for (const fields of [{ stacks: 3, maxStacks: 2 }, { stacks: 0 }, { category: 'unknown' }, { sourceType: 'ice' }]) {
        await assert.rejects(call('add_buff', { ...params, ...fields }));
        assert.equal(JSON.stringify(world), original);
    }
    const added = await call('add_buff', { ...params, stacks: 2, maxStacks: 3, category: 'debuff', sourceType: 'magic' });
    assert.equal(added.buff.id, 'buff_1');
    assert.equal(added.buff.category, 'debuff');
    assert.equal(added.buff.sourceType, 'magic');
    const target = { unitId, buffId: added.buff.id };
    const change = {
        stacks: 4, maxStacks: 5, category: 'special', sourceType: 'environment',
        description: '地形燃烧', effect: { 伤害: '每轮受到 4 点伤害' }, specialRules: { 结束: '离开火场解除' },
    };
    assert.deepEqual(await call('update_buff', { ...target, ...change }), {
        unitId, before: 3, beforeStacks: 2, buff: { ...added.buff, ...change },
    });
    const before = JSON.stringify(world);
    for (const fields of [
        {}, { stacks: 6, remainingRounds: 0 }, { maxStacks: 3, description: '不得写入' },
        { stacks: null }, { maxStacks: 1.5 }, { category: 'unknown' }, { sourceType: 'ice' },
        { stacks: 5, specialRules: { 坏规则: 1 } },
    ]) {
        await assert.rejects(call('update_buff', { ...target, ...fields }));
        assert.equal(JSON.stringify(world), before);
    }
    assert.deepEqual(await call('update_buff', { ...target, remainingRounds: null }), {
        unitId, before: 3, buff: { ...added.buff, ...change, remainingRounds: null },
    });
    const unstacked = await call('add_buff', params);
    const firstStack = await call('update_buff', { unitId, buffId: unstacked.buff.id, stacks: 1 });
    assert.equal(firstStack.beforeStacks, null);
    assert.equal(firstStack.buff.stacks, 1);

    const poisoned = await call('add_buff', { ...params, name: '中毒', category: 'debuff', iconKey: 'poison' });
    assert.equal(poisoned.buff.iconKey, 'poison');
    const feared = await call('update_buff', { unitId, buffId: poisoned.buff.id, iconKey: 'fear' });
    assert.equal(feared.buff.iconKey, 'fear');
    const beforeBadIcon = JSON.stringify(world);
    await assert.rejects(call('add_buff', { ...params, iconKey: 'unknown_icon' }));
    await assert.rejects(call('update_buff', { unitId, buffId: poisoned.buff.id, iconKey: 'sword' }));
    assert.equal(JSON.stringify(world), beforeBadIcon);
});

test('add_buff 直接创建无时限的自定义状态并拒绝 definitionId', async () => {
    const { world, call, tools } = fixture();
    const tool = tools.find(tool => tool.name === 'add_buff')!;
    assert.partialDeepStrictEqual(tool.parameters, {
        additionalProperties: false, properties: { category: { enum: ['buff', 'debuff', 'special', 'passive'] } },
    });
    assert.equal(Object.hasOwn((tool.parameters as { properties: object }).properties, 'definitionId'), false);
    const params = {
        unitId: 'unit_1', name: '石肤亲和', description: '站在岩地时更稳固。',
        remainingRounds: null, category: 'passive', effect: { 岩地: '抵抗推拉时获得优势。' },
    };
    const before = JSON.stringify(world);
    await assert.rejects(call('add_buff', { ...params, definitionId: 'slowed' }), /不支持的字段：definitionId/);
    assert.equal(JSON.stringify(world), before);
    const { unitId, ...fields } = params;
    const added = await call('add_buff', params);
    assert.deepEqual(added, {
        unitId, buff: { id: 'buff_1', ...fields, specialRules: {} },
    });
    assert.equal(world.units[0]?.buffInstance[0]?.category, 'passive');
});

test('流程工具只接受下一目标阶段，逐阶段轮转并保留结束原因', async () => {
    const { world, call } = fixture();
    assert.equal((await call('get_battle_state', {})).currentUnitId, null);
    await assert.rejects(call('advance_phase', { toPhase: 'acting' }), /准备或结束阶段不能推进回合/);
    await assert.rejects(call('start_battle', { turnOrder: ['unit_1', 'unit_1'] }));
    assert.equal(world.battleState.phase, 'preparing');
    assert.equal((await call('start_battle', { turnOrder: ['unit_2', 'unit_1'] })).currentUnitId, 'unit_2');
    const before = JSON.stringify(world);
    await assert.rejects(call('advance_phase', { expectedPhase: 'turn_start' }), /不支持的字段：expectedPhase/);
    await assert.rejects(call('advance_phase', { toPhase: 'turn_end' }), {
        message: '当前阶段为 turn_start，下一步目标阶段应为 acting，不能推进到 turn_end',
    });
    assert.equal(JSON.stringify(world), before);
    assert.equal(world.battleState.phase, 'turn_start');
    for (let turn = 0; turn < 2; turn += 1) {
        for (const toPhase of ['acting', 'turn_end', 'turn_start']) {
            assert.equal((await call('advance_phase', { toPhase })).phase, toPhase);
        }
    }
    const nextRound = await call('get_battle_state', {});
    assert.equal(nextRound.round, 2);
    assert.equal(nextRound.currentUnitId, 'unit_2');
    await assert.rejects(call('finish_battle', { reason: ' ' }));
    const finished = await call('finish_battle', { reason: '敌方撤退' });
    assert.equal(finished.phase, 'finished');
    assert.equal(finished.currentUnitId, null);
    assert.equal(finished.endReason, '敌方撤退');
    await assert.rejects(call('advance_phase', { toPhase: 'turn_start' }), /准备或结束阶段不能推进回合/);
});

test('顺位工具只接受现有名单的排列，跨下标重排保留当前行动者和阶段', async () => {
    const { world, call } = fixture();
    const originalOrder = ['unit_1', 'unit_2'];
    await assert.rejects(call('set_turn_order', { turnOrder: originalOrder }), /战斗进行中/);
    await call('start_battle', { turnOrder: originalOrder });
    await call('advance_phase', { toPhase: 'acting' });
    const before = await call('get_battle_state', {});
    for (const [turnOrder, message] of [
        [[], /非空数组/],
        [['unit_1'], /单位数量/],
        [['unit_1', 'unit_1'], /重复单位/],
        [['unit_1', 'unknown'], /完全相同/],
        [['unit_1', 42], /非空字符串/],
    ] as const) {
        await assert.rejects(call('set_turn_order', { turnOrder }), message);
        assert.deepEqual(await call('get_battle_state', {}), before);
    }
    const turnOrder = ['unit_2', 'unit_1'];
    const reordered = await call('set_turn_order', { turnOrder });
    assert.deepEqual(reordered, { ...before, turnOrder, turnIndex: 1 });
    turnOrder.reverse();
    assert.deepEqual(world.battleState.turnOrder, ['unit_2', 'unit_1']);
    await call('finish_battle', { reason: '测试结束' });
    await assert.rejects(call('set_turn_order', { turnOrder }), /战斗进行中/);
});

test('顺位工具支持新轮首位 turn_start 使用 resetToFirst 重置至新顺位首位', async () => {
    const { world, call } = fixture();
    await call('start_battle', { turnOrder: ['unit_1', 'unit_2'] });
    const reset = await call('set_turn_order', { turnOrder: ['unit_2', 'unit_1'], resetToFirst: true });
    assert.equal(reset.turnIndex, 0);
    assert.equal(reset.currentUnitId, 'unit_2');
    assert.equal(reset.phase, 'turn_start');
    assert.deepEqual(world.battleState.turnOrder, ['unit_2', 'unit_1']);

    await call('advance_phase', { toPhase: 'acting' });
    await assert.rejects(
        call('set_turn_order', { turnOrder: ['unit_1', 'unit_2'], resetToFirst: true }),
        /新一轮首位单位的 turn_start/,
    );
    await call('advance_phase', { toPhase: 'turn_end' });
    await call('advance_phase', { toPhase: 'turn_start' });
    // 现在是 turnIndex=1（unit_1 的 turn_start），不是新轮首位，不允许 resetToFirst
    await assert.rejects(
        call('set_turn_order', { turnOrder: ['unit_1', 'unit_2'], resetToFirst: true }),
        /新一轮首位单位的 turn_start/,
    );
});

test('延迟工具返回位置和下一位，允许缺少核心资源的单位，并拒绝额外字段和重复延迟', async () => {
    const { world, call } = fixture();
    await call('start_battle', { turnOrder: ['unit_1', 'unit_2'] });
    await assert.rejects(call('delay_turn', {}), /行动阶段/);
    await call('advance_phase', { toPhase: 'acting' });
    await assert.rejects(call('delay_turn', { unitId: 'unit_2' }), /不支持的字段/);
    const result = await call('delay_turn', {});
    assert.deepEqual(result, {
        ...await call('get_battle_state', {}), delayedUnitId: 'unit_1', previousIndex: 0, newIndex: 1,
    });
    assert.deepEqual(result.turnOrder, ['unit_2', 'unit_1']);
    assert.deepEqual(result.delayedUnitIds, ['unit_1']);
    assert.equal(result.currentUnitId, 'unit_2');
    assert.equal(result.turnIndex, 0);
    assert.equal(result.phase, 'turn_start');
    const flow = new BattleFlow(world);
    for (const phase of ['acting', 'turn_end', 'turn_start', 'acting'] as const) flow.advancePhase(phase);
    flow.setTurnOrder(['unit_1', 'unit_2']);
    await assert.rejects(call('delay_turn', {}), { message: '当前角色本轮已经延迟过行动' });
});

test('延迟须有存活的后续顺位且未消耗核心资源，同轮回归不重复扣冷却也不重复刷新反应', () => {
    const { world, turnOrder } = createTestEncounter();
    const flow = new BattleFlow(world);
    const [player, next, ...later] = world.units;
    assert.ok(player && next);
    const skill = player.skills[0]!;
    skill.remainingCooldown = 3;
    flow.startBattle(turnOrder);
    flow.advancePhase('acting');
    assert.equal(skill.remainingCooldown, 2);
    for (const unit of [next, ...later]) unit.resources.HP!.current = 0;
    assert.throws(() => flow.delayCurrentTurn(), { message: '当前角色已是本轮最后一位可行动单位，无法继续延迟' });
    later[0]!.resources.HP!.current = 1;
    for (const key of ['ACTION', 'BONUS_ACTION', 'MOVE']) {
        const resource = player.resources[key]!;
        resource.current -= 1;
        assert.throws(() => flow.delayCurrentTurn(), { message: '本回合已执行过行动或移动，无法延迟行动' });
        resource.current += 1;
    }
    player.resources.HP!.current = 0;
    assert.throws(() => flow.delayCurrentTurn(), /已倒下/);
    player.resources.HP!.current = 1;
    assert.deepEqual(world.battleState.turnOrder, turnOrder);
    assert.equal(world.battleState.delayedUnitIds, undefined);

    assert.deepEqual(flow.delayCurrentTurn(), {
        unitId: player.id, previousIndex: 0, newIndex: 3, nextUnitId: next.id,
    });
    player.resources.REACTION!.current = 0;
    for (const unit of [next, ...later]) {
        assert.equal(flow.currentUnitId, unit.id);
        for (const phase of ['acting', 'turn_end', 'turn_start'] as const) flow.advancePhase(phase);
    }
    assert.equal(flow.currentUnitId, player.id);
    assert.equal(world.battleState.round, 1);
    flow.advancePhase('acting');
    assert.equal(skill.remainingCooldown, 2);
    assert.equal(player.resources.REACTION!.current, 0);
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    assert.equal(world.battleState.round, 2);
    assert.equal(world.battleState.delayedUnitIds, undefined);
    flow.setTurnOrder([next.id, player.id, ...later.map(unit => unit.id)]);
    for (const phase of ['acting', 'turn_end', 'turn_start', 'acting'] as const) flow.advancePhase(phase);
    assert.equal(skill.remainingCooldown, 1);
    assert.equal(player.resources.REACTION!.current, 1);
    assert.equal(flow.delayCurrentTurn().unitId, player.id);
});

test('工具列表唯一且包含已完成的掷骰工具，移动保留基础边界检查', async () => {
    const { world, tools, call } = fixture();
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length);
    assert.deepEqual(createBattleTools(world).map(tool => tool.name).sort(),
        ['execute_operations', 'forge_blueprints', 'get_battle_state', 'get_map_region', 'get_units', 'preview_move_path', 'query_area_targets', 'roll_dice']);
    assert.equal(tools.some(tool => tool.name === 'roll_dice'), true);
    const move = tools.find(tool => tool.name === 'move_unit')!;
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 5, y: 1 }));
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 1, y: 1, extra: true }));
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 1, y: 1, style: 'swim' }));
    assert.equal(world.units[0]!.gridPosition.x, 0);
    const walked = await move.execute('test', { unitId: 'unit_1', x: 4, y: 4 });
    assert.equal(world.units[0]!.gridPosition.x, 4);
    assert.deepEqual(walked.details, {
        unitId: 'unit_1', from: { x: 0, y: 0 }, to: { x: 4, y: 4 }, style: 'walk',
        path: [0, 1, 2, 3, 4].map(i => ({ x: i, y: i })),
    });
    const teleported = await move.execute('test', { unitId: 'unit_1', x: 2, y: 1, style: 'teleport' });
    assert.deepEqual(teleported.details, { unitId: 'unit_1', from: { x: 4, y: 4 }, to: { x: 2, y: 1 }, style: 'teleport' });
    await assert.rejects(call('get_battle_state', { unexpected: 1 }));
});

test('已注册的掷骰工具可产生最大点数，修正值只加一次且省略时为零', async context => {
    context.mock.method(Math, 'random', () => 0.999999);
    const { call } = fixture();
    const result = await call('roll_dice', { count: 2, sides: 6, modifier: 3 });
    assert.deepEqual(result, { rolls: [6, 6], modifier: 3, total: 15 });
    assert.deepEqual(await call('roll_dice', { count: 1, sides: 20 }), { rolls: [20], modifier: 0, total: 20 });
});

test('一次掷骰返回不同面数的骰组，整批校验通过后才掷骰', async context => {
    const random = context.mock.method(Math, 'random', () => 0.999999);
    const { call } = fixture();
    const hit = { id: 'hit', count: 1, sides: 20, modifier: 4 };
    const damage = { id: 'damage', count: 2, sides: 8, modifier: 2 };
    await assert.rejects(call('roll_dice', { groups: [hit, { ...damage, id: hit.id }] }), /ID 重复/);
    await assert.rejects(call('roll_dice', { groups: [hit, { ...damage, count: 100 }] }), /最多投掷/);
    assert.equal(random.mock.callCount(), 0);
    assert.deepEqual(await call('roll_dice', { groups: [hit, damage] }), {
        groups: [
            { id: 'hit', rolls: [20], modifier: 4, total: 24 },
            { id: 'damage', rolls: [8, 8], modifier: 2, total: 18 },
        ],
    });
});

test('change_item_count 支持物品数量增减并拒绝不足或非法参数', async () => {
    const { world, call } = fixture();
    const consumed = await call('change_item_count', { unitId: 'unit_1', itemId: 'item_1', delta: -1, reason: '饮用治疗药水' });
    assert.deepEqual(consumed, { unitId: 'unit_1', itemId: 'item_1', name: '治疗药水', before: 2, after: 1, delta: -1, reason: '饮用治疗药水' });
    assert.equal(world.units[0]?.items[0]?.count, 1);

    await assert.rejects(call('change_item_count', { unitId: 'unit_1', itemId: 'item_1', delta: -2 }), /物品数量不足/);
    await assert.rejects(call('change_item_count', { unitId: 'unit_1', itemId: 'item_1', delta: 0 }), /非 0/);
    await assert.rejects(call('change_item_count', { unitId: 'unit_1', itemId: 'item_999', delta: -1 }), /不存在/);
    assert.equal(world.units[0]?.items[0]?.count, 1);

    const depleted = await call('change_item_count', { unitId: 'unit_1', itemId: 'item_1', delta: -1 });
    assert.equal(depleted.after, 0);
    assert.equal(world.units[0]?.items[0]?.count, 0);
});

test('set_equipment_state 支持切换装备穿戴状态并拒绝未知装备或非布尔值', async () => {
    const { world, call } = fixture();
    const equipped = await call('set_equipment_state', {
        unitId: 'unit_1', equipmentId: 'equipment_1', isEquipped: true, reason: '拔出烈焰剑',
    });
    assert.deepEqual(equipped, {
        unitId: 'unit_1', equipmentId: 'equipment_1', name: '烈焰剑', slot: '主手',
        before: false, after: true, changed: true, reason: '拔出烈焰剑',
    });
    assert.equal(world.units[0]?.equipments[0]?.isEquipped, true);

    await assert.rejects(call('set_equipment_state', { unitId: 'unit_1', equipmentId: 'equipment_999', isEquipped: false }), /不存在/);
    await assert.rejects(call('set_equipment_state', { unitId: 'unit_1', equipmentId: 'equipment_1', isEquipped: 'yes' }), /布尔值/);
});

test('ACTION/BONUS_ACTION/REACTION/MOVE 支持无上限自动扩容、一次扣减多个行动及按基础上限刷新', async () => {
    const { world, call } = fixture();
    const unit = world.units[0]!;
    unit.resources = createBattleResources(unit.stats.speedCells, { max: 20, current: 10 }, { max: 10, current: 5 });
    await call('start_battle', { turnOrder: ['unit_1', 'unit_2'] });
    await call('advance_phase', { toPhase: 'acting' });
    assert.equal(unit.resources.ACTION?.current, 1);

    // 自由增加行动点（无需 maxDelta，自动扩容不设上限）
    const surged = await call('apply_changes', {
        reason: '极速爆发',
        resourceChanges: [
            { unitId: 'unit_1', resource: 'ACTION', delta: 9 },
            { unitId: 'unit_1', resource: 'BONUS_ACTION', delta: 4 },
            { unitId: 'unit_1', resource: 'REACTION', delta: 3 },
            { unitId: 'unit_1', resource: 'MOVE', delta: 6 },
        ],
    });
    assert.equal(surged.resourceChanges[0].current, 10);
    assert.equal(surged.resourceChanges[0].max, 10);
    assert.equal(unit.resources.BONUS_ACTION?.current, 5);
    assert.equal(unit.resources.BONUS_ACTION?.max, 5);
    assert.equal(unit.resources.REACTION?.current, 4);
    assert.equal(unit.resources.REACTION?.max, 4);
    assert.equal(unit.resources.MOVE?.current, unit.stats.speedCells + 6);
    assert.equal(unit.resources.MOVE?.max, unit.stats.speedCells + 6);

    // 一次扣除多个行动
    const spent = await call('apply_changes', {
        reason: '连续多动结算',
        resourceChanges: [
            { unitId: 'unit_1', resource: 'ACTION', delta: -4 },
            { unitId: 'unit_1', resource: 'BONUS_ACTION', delta: -3 },
        ],
    });
    assert.equal(spent.resourceChanges[0].current, 6);
    assert.equal(spent.resourceChanges[1].current, 2);

    // 削减超出剩余时：默认拒绝，allowPartial=true 扣至 0
    await assert.rejects(call('apply_changes', {
        reason: '超额扣减',
        resourceChanges: [{ unitId: 'unit_1', resource: 'ACTION', delta: -7 }],
    }), /资源不足/);
    const drained = await call('apply_changes', {
        reason: '强制削减行动',
        resourceChanges: [{ unitId: 'unit_1', resource: 'ACTION', delta: -99, allowPartial: true }],
    });
    assert.equal(drained.resourceChanges[0].current, 0);

    // 下一轮开始自动恢复到基础上限（默认 1）
    await call('advance_phase', { toPhase: 'turn_end' });
    await call('advance_phase', { toPhase: 'turn_start' });
    await call('advance_phase', { toPhase: 'acting' });
    await call('advance_phase', { toPhase: 'turn_end' });
    await call('advance_phase', { toPhase: 'turn_start' });
    await call('advance_phase', { toPhase: 'acting' });
    assert.equal(unit.resources.ACTION?.current, 1);
    assert.equal(unit.resources.ACTION?.max, 1);
});
