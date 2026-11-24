import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplyChangesTool } from '../../Agent/tools/applyChangesTool.js';
import { createBuffTools } from '../../Agent/tools/buffTools.js';
import { createBattleFlowTools } from '../../Agent/tools/battleFlowTools.js';
import { MoveUnitTool } from '../../Agent/tools/MoveUnitTool.js';
import { BattleFlow } from '../BattleFlow.js';
import { IdGenerator } from '../IdGenerator.js';
import { createGoblinAmbush } from '../encounters/goblinAmbush.js';
import { BuffInstance } from '../Unit/BuffInstance.js';
import { Item } from '../Unit/item.js';
import { Equipment } from '../Unit/equipment.js';
import { BattleMap } from './BattleMap.js';
import { GridPosition } from './GridPosition.js';
import { World } from './World.js';
import { WorldSnapshot } from './WorldSnapshot.js';

// 创建包含所有实体类型的世界，不访问模型。
function fixture() {
    const { world } = createGoblinAmbush();
    const unit = world.units[0]!;
    const item = new Item({ id: world.idGenerator.next('item'), name: '药水', description: '恢复生命', count: 2 });
    const equipment = new Equipment({
        id: world.idGenerator.next('equipment'), name: '剑', type: '武器', slot: '主手', description: '普通剑',
    });
    const buff = new BuffInstance({
        id: world.idGenerator.next('buff'), name: '燃烧', description: '持续伤害', remainingRounds: 3,
        effect: new Map([['伤害', '2 点火焰伤害']]), specialRules: new Map([['时机', '回合开始']]),
    });
    unit.items.push(item);
    unit.equipments.push(equipment);
    unit.buffInstance.push(buff);
    return { world, unit, item, equipment, buff };
}

test('真实工具的资源、移动、Buff 和阶段修改均可回滚，已有工具与流程可继续使用', async () => {
    const { world, unit, buff } = fixture();
    const flow = new BattleFlow(world);
    const tools = [createApplyChangesTool(world), new MoveUnitTool(world),
        ...createBuffTools(world), ...createBattleFlowTools(world)];
    // 执行已绑定原世界的工具，用于验证恢复后的引用仍有效。
    async function call(name: string, params: unknown) {
        const tool = tools.find(candidate => candidate.name === name);
        assert.ok(tool);
        return tool.execute('snapshot-test', params);
    }
    const originalWorldJson = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);
    assert.equal(JSON.stringify(world), originalWorldJson, '捕获快照不应改变状态或消耗 ID');
    await call('start_battle', { turnOrder: world.units.map(member => member.id) });
    await call('advance_phase', { expectedPhase: 'turn_start' });
    await call('apply_changes', { reason: '测试伤害', resourceChanges: [{ unitId: unit.id, resource: 'HP', delta: -3 }] });
    await call('move_unit', { unitId: unit.id, x: 0, y: 0 });
    await call('update_buff', { unitId: unit.id, buffId: buff.id, remainingRounds: null });
    await call('remove_buff', { unitId: unit.id, buffId: buff.id });
    await call('add_buff', { unitId: unit.id, name: '减速', description: '移动减半', remainingRounds: 1 });
    await call('finish_battle', { reason: '测试结束' });
    assert.notEqual(JSON.stringify(world), originalWorldJson);

    snapshot.restore();
    assert.equal(JSON.stringify(world), originalWorldJson);
    assert.equal(world.units[0], unit);
    assert.equal(unit.buffInstance[0], buff);
    assert.equal(buff.remainingRounds, 3);
    assert.equal(flow.currentUnitId, null);
    await call('start_battle', { turnOrder: [unit.id] });
    assert.equal(flow.currentUnitId, unit.id);
    await call('move_unit', { unitId: unit.id, x: 1, y: 1 });
    assert.deepEqual(unit.gridPosition, new GridPosition(1, 1));
});

test('恢复被删除、替换和新增的成员，同时保留类、Map、数组和资源的原始引用', () => {
    const { world, unit, item, equipment, buff } = fixture();
    const skill = unit.skills[0]!;
    const units = world.units;
    const resources = unit.resources;
    const hp = resources.HP!;
    const position = unit.gridPosition;
    const skills = unit.skills;
    const items = unit.items;
    const equipments = unit.equipments;
    const buffs = unit.buffInstance;
    const map = world.battleMap;
    const grids = map.grids;
    const row = grids[0]!;
    const grid = row[0]!;
    const originalBattleState = world.battleState;
    const originalTurnOrder = originalBattleState.turnOrder;
    const idGenerator = world.idGenerator;
    const entities = [skill, item, equipment, buff];
    const originalRuleMaps = entities.map(entity => [entity.effect, entity.specialRules] as const);
    const originalWorldJson = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);

    unit.name = '修改的名字';
    unit.teamId = '其他阵营';
    hp.current = 0;
    hp.max = 999;
    hp.name = '修改的资源';
    hp.description = '新增描述';
    delete resources.HP;
    resources.extra = { name: '新增资源', current: 1, max: 1 };
    unit.resources = {};
    position.x = 999;
    unit.gridPosition = new GridPosition(9, 9);
    for (const [index, entity] of entities.entries()) {
        entity.name = '被修改';
        entity.description = '被修改';
        entity.effect.clear();
        entity.specialRules.set('新增', '新增规则');
        entity.effect = new Map();
        entity.specialRules = new Map();
        assert.notEqual(entity.effect, originalRuleMaps[index]![0]);
    }
    skill.cost = '999 MP';
    skill.range = '无限';
    skill.target = '全部';
    skill.type = '其他';
    item.count = 0;
    equipment.isEquipped = true;
    equipment.type = '其他';
    equipment.slot = '其他';
    buff.sourceId = '新来源';
    buff.remainingRounds = 0;
    skills.length = items.length = equipments.length = buffs.length = 0;
    unit.skills = [];
    unit.items = [];
    unit.equipments = [];
    unit.buffInstance = [];
    units.reverse();
    units.pop();
    units.push(unit);
    world.units = [];
    grid.height = 99;
    row.length = 0;
    grids.length = 0;
    map.grids = [];
    map.width = map.height = 0;
    world.battleMap = new BattleMap();
    originalTurnOrder.push('missing');
    originalBattleState.turnOrder = ['replacement'];
    originalBattleState.phase = 'finished';
    originalBattleState.round = 99;
    originalBattleState.turnIndex = 3;
    originalBattleState.endReason = '结束';
    world.battleState = { phase: 'acting', round: 2, turnIndex: 0, turnOrder: [], endReason: null };
    for (const type of ['unit', 'skill', 'item', 'equipment', 'buff'] as const) world.idGenerator.next(type);

    snapshot.restore();
    assert.equal(JSON.stringify(world), originalWorldJson);
    assert.equal(world.units, units);
    assert.equal(world.units[0], unit);
    assert.equal(unit.resources, resources);
    assert.equal(resources.HP, hp);
    assert.equal(unit.gridPosition, position);
    assert.equal(unit.skills, skills);
    assert.equal(unit.items, items);
    assert.equal(unit.equipments, equipments);
    assert.equal(unit.buffInstance, buffs);
    for (const [index, entity] of entities.entries()) {
        assert.equal(entity.effect, originalRuleMaps[index]![0]);
        assert.equal(entity.specialRules, originalRuleMaps[index]![1]);
        assert.ok(entity.effect instanceof Map);
        assert.equal(typeof entity.toJSON, 'function');
    }
    assert.equal(skills[0], skill);
    assert.equal(items[0], item);
    assert.equal(equipments[0], equipment);
    assert.equal(buffs[0], buff);
    assert.equal(world.battleMap, map);
    assert.equal(map.grids, grids);
    assert.equal(grids[0], row);
    assert.equal(row[0], grid);
    assert.equal(world.battleState, originalBattleState);
    assert.equal(originalBattleState.turnOrder, originalTurnOrder);
    assert.equal(world.idGenerator, idGenerator);
});

test('多个快照各自独立，可重复恢复，恢复较新快照保留此前修改且不影响其他世界', () => {
    const { world, unit, buff } = fixture();
    const otherWorld = new World(new BattleMap(1, 1));
    const otherWorldJson = JSON.stringify(otherWorld);
    const initialWorldJson = JSON.stringify(world);
    const initialSnapshot = new WorldSnapshot(world);
    unit.resources.HP!.current -= 1;
    buff.remainingRounds = null;
    const laterWorldJson = JSON.stringify(world);
    const laterSnapshot = new WorldSnapshot(world);
    const laterCounters = world.idGenerator.toJSON();

    for (let attempt = 0; attempt < 2; attempt += 1) {
        unit.resources.HP!.current = 0;
        buff.effect.set('新增', '额外效果');
        for (const type of ['unit', 'skill', 'item', 'equipment', 'buff'] as const) world.idGenerator.next(type);
        laterSnapshot.restore();
        assert.equal(JSON.stringify(world), laterWorldJson);
        for (const type of ['unit', 'skill', 'item', 'equipment', 'buff'] as const) {
            assert.equal(world.idGenerator.next(type), `${type}_${laterCounters[type] + 1}`);
        }
    }
    initialSnapshot.restore();
    assert.equal(JSON.stringify(world), initialWorldJson);
    laterSnapshot.restore();
    assert.equal(JSON.stringify(world), laterWorldJson);
    assert.equal(JSON.stringify(otherWorld), otherWorldJson);
});

test('ID 计数恢复拒绝无效计数且不部分写入，成功后不共享调用方的计数对象', () => {
    const generator = new IdGenerator({ buff: 3 });
    const originalCounters = generator.toJSON();
    for (const invalidCount of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => generator.restore({ ...originalCounters, unit: 9, buff: invalidCount }));
        assert.deepEqual(generator.toJSON(), originalCounters);
    }
    const replacementCounters = { ...originalCounters, buff: 1 };
    generator.restore(replacementCounters);
    replacementCounters.buff = 99;
    assert.equal(generator.next('buff'), 'buff_2');
});
