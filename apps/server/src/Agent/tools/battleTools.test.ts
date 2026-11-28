import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { World } from '../../Battle/World/World.js';
import { Unit } from '../../Battle/Unit/Unit.js';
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

test('流程工具拒绝过期阶段，逐阶段轮转并保留最终结束原因', async () => {
    const { world, call } = fixture();
    assert.equal((await call('get_battle_state', {})).currentUnitId, null);
    await assert.rejects(call('start_battle', { turnOrder: ['unit_1', 'unit_1'] }));
    assert.equal(world.battleState.phase, 'preparing');
    assert.equal((await call('start_battle', { turnOrder: ['unit_2', 'unit_1'] })).currentUnitId, 'unit_2');
    await assert.rejects(call('advance_phase', { expectedPhase: 'acting' }));
    assert.equal(world.battleState.phase, 'turn_start');
    for (let turn = 0; turn < 2; turn += 1) {
        for (const expectedPhase of ['turn_start', 'acting', 'turn_end']) await call('advance_phase', { expectedPhase });
    }
    const nextRound = await call('get_battle_state', {});
    assert.equal(nextRound.round, 2);
    assert.equal(nextRound.currentUnitId, 'unit_2');
    await assert.rejects(call('finish_battle', { reason: ' ' }));
    const finished = await call('finish_battle', { reason: '敌方撤退' });
    assert.equal(finished.phase, 'finished');
    assert.equal(finished.currentUnitId, null);
    assert.equal(finished.endReason, '敌方撤退');
    await assert.rejects(call('advance_phase', { expectedPhase: 'turn_end' }));
});

test('工具列表唯一且包含已完成的掷骰工具，移动保留基础边界检查', async () => {
    const { world, tools, call } = fixture();
    assert.equal(new Set(tools.map(tool => tool.name)).size, 14);
    assert.deepEqual(createBattleTools(world).map(tool => tool.name).sort(),
        ['execute_operations', 'get_battle_state', 'get_map_region', 'get_units', 'roll_dice']);
    assert.equal(tools.some(tool => tool.name === 'roll_dice'), true);
    const move = tools.find(tool => tool.name === 'move_unit')!;
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 5, y: 1 }));
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 1, y: 1, extra: true }));
    await assert.rejects(move.execute('test', { unitId: 'unit_1', x: 1, y: 1, style: 'swim' }));
    assert.equal(world.units[0]!.gridPosition.x, 0);
    const walked = await move.execute('test', { unitId: 'unit_1', x: 4, y: 4 });
    assert.equal(world.units[0]!.gridPosition.x, 4);
    assert.deepEqual(walked.details, { unitId: 'unit_1', from: { x: 0, y: 0 }, to: { x: 4, y: 4 }, style: 'walk' });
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
