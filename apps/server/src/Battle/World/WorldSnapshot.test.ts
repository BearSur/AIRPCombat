import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplyChangesTool } from '../../Agent/tools/applyChangesTool.js';
import { createBuffTools } from '../../Agent/tools/buffTools.js';
import { createBattleFlowTools } from '../../Agent/tools/battleFlowTools.js';
import { MoveUnitTool } from '../../Agent/tools/MoveUnitTool.js';
import { ExecuteOperationsTool } from '../../Agent/tools/ExecuteOperationsTool.js';
import { BattleFlow } from '../BattleFlow.js';
import { IdGenerator } from '../IdGenerator.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { BuffInstance } from '../Unit/BuffInstance.js';
import { Item } from '../Unit/item.js';
import { Equipment } from '../Unit/equipment.js';
import { BattleMap } from './BattleMap.js';
import { GridPosition } from './GridPosition.js';
import { World } from './World.js';
import { createTerrainPropsPlugin, loadMapSeeds, terrainState } from '../plugins/terrainProps/index.js';
import { WorldSnapshot } from './WorldSnapshot.js';

function fixture() {
    const { world } = createTestEncounter();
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
    async function call(name: string, params: unknown) {
        const tool = tools.find(candidate => candidate.name === name);
        assert.ok(tool);
        return tool.execute('snapshot-test', params);
    }
    const originalWorldJson = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);
    assert.equal(JSON.stringify(world), originalWorldJson, '捕获快照不应改变状态或消耗 ID');
    await call('start_battle', { turnOrder: world.units.map(member => member.id) });
    await call('advance_phase', { toPhase: 'acting' });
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

test('操作失败回滚重排和延迟，删除原先未定义的延迟记录', async () => {
    const { world, turnOrder } = createTestEncounter();
    const [player, second, third, fourth] = turnOrder;
    const flow = new BattleFlow(world);
    flow.startBattle(turnOrder);
    flow.advancePhase('acting');
    const state = world.battleState;
    const originalOrder = state.turnOrder;
    const before = { ...state, turnOrder: [...state.turnOrder] };
    state.delayedUnitIds = undefined;
    const tool = new ExecuteOperationsTool(world);
    const result = await tool.execute('snapshot-test', { operations: [{ name: '测试回滚', calls: [
        { tool: 'set_turn_order', arguments: { turnOrder: [second, player, fourth, third] } },
        { tool: 'delay_turn', arguments: {} },
        { tool: 'advance_phase', arguments: { toPhase: 'turn_end' } },
    ] }] });
    assert.partialDeepStrictEqual(result.details, {
        status: 'rolled_back',
        failedOperation: { failedCall: { index: 3, tool: 'advance_phase' } },
    });
    assert.equal(state.turnOrder, originalOrder);
    assert.deepEqual(state, before);
    assert.equal(Object.hasOwn(state, 'delayedUnitIds'), false);
});

test('快照保存延迟列表的内容和引用，恢复后仍可重复回滚', () => {
    const { world, turnOrder } = createTestEncounter();
    const flow = new BattleFlow(world);
    flow.startBattle(turnOrder);
    flow.advancePhase('acting');
    flow.delayCurrentTurn();
    const state = world.battleState;
    const delayedUnitIds = state.delayedUnitIds;
    const before = {
        ...state, turnOrder: [...state.turnOrder], delayedUnitIds: [...delayedUnitIds!],
    };
    const snapshot = new WorldSnapshot(world);
    flow.advancePhase('acting');
    flow.delayCurrentTurn();
    assert.equal(delayedUnitIds?.length, 2);
    snapshot.restore();
    assert.equal(state.delayedUnitIds, delayedUnitIds);
    assert.deepEqual(state, before);
    flow.finishBattle('测试结束');
    snapshot.restore();
    assert.equal(state.delayedUnitIds, delayedUnitIds);
    assert.deepEqual(state, before);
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

test('回滚删除通过 update_buff 新增的可选字段，并还原旧叠层和规则 Map', async () => {
    const { world, unit, buff } = fixture();
    buff.maxStacks = 5;
    const effect = buff.effect;
    const before = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);
    const update = createBuffTools(world).find(tool => tool.name === 'update_buff')!;
    await update.execute('snapshot-test', {
        unitId: unit.id, buffId: buff.id, stacks: 2, maxStacks: 4, category: 'debuff',
        sourceType: 'magic', effect: { 伤害: '4 点火焰伤害' },
    });
    for (const key of ['stacks', 'category', 'sourceType']) assert.ok(Object.hasOwn(buff, key));
    snapshot.restore();
    for (const key of ['stacks', 'category', 'sourceType']) assert.equal(Object.hasOwn(buff, key), false);
    assert.equal(buff.maxStacks, 5);
    assert.equal(buff.effect, effect);
    assert.equal(JSON.stringify(world), before);
});

test('回滚恢复无时限的被动状态和原实例引用', async () => {
    const { world, unit } = fixture();
    const passive = new BuffInstance({
        id: world.idGenerator.next('buff'), name: '坚定意志', description: '持续抵抗恐惧。',
        category: 'passive', remainingRounds: null,
    });
    unit.buffInstance.push(passive);
    const before = JSON.stringify(world);
    const tool = new ExecuteOperationsTool(world);
    const result = await tool.execute('snapshot-test', {
        operations: [{
            name: '修改被动后故意失败',
            calls: [
                { tool: 'update_buff', arguments: {
                    unitId: unit.id, buffId: passive.id, category: 'debuff', remainingRounds: 1,
                } },
                { tool: 'advance_phase', arguments: { toPhase: 'acting' } },
            ],
        }],
    });
    assert.equal(result.isError, true);
    assert.partialDeepStrictEqual(result.details, {
        failedOperation: { failedCall: { index: 2, tool: 'advance_phase' } },
    });
    assert.equal(unit.buffInstance[1], passive);
    assert.equal(passive.category, 'passive');
    assert.equal(passive.remainingRounds, null);
    assert.equal(JSON.stringify(world), before);
});

test('回滚恢复 update_skill_state 写入和 advance_phase 扣减的技能状态', async () => {
    const { world, unit } = fixture();
    const skill = unit.skills[0]!;
    skill.remainingCooldown = 1;
    skill.maxUses = 3;
    const flow = new BattleFlow(world);
    flow.startBattle([unit.id]);
    const before = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);
    const tool = new ExecuteOperationsTool(world);
    const calls = [
        { tool: 'update_skill_state', arguments: {
            unitId: unit.id, skillId: skill.id, remainingCooldown: 3, useDelta: -1,
        } },
        { tool: 'advance_phase', arguments: { toPhase: 'acting' } },
    ];
    const failed = await tool.execute('snapshot-test', {
        operations: [{ name: '推进后故意重复推进', calls: [...calls, calls[1]!] }],
    });
    assert.equal(failed.isError, true);
    assert.partialDeepStrictEqual(failed.details, {
        failedOperation: { failedCall: { index: 3, tool: 'advance_phase' } },
    });
    assert.equal(JSON.stringify(world), before);
    assert.equal(Object.hasOwn(skill, 'remainingUses'), false);

    const committed = await tool.execute('snapshot-test', { operations: [{ name: '写入并推进', calls }] });
    assert.partialDeepStrictEqual(committed.details, { status: 'committed' });
    assert.equal(skill.remainingCooldown, 2);
    assert.equal(skill.remainingUses, 2);
    assert.equal(world.battleState.phase, 'acting');

    snapshot.restore();
    assert.equal(JSON.stringify(world), before);
    assert.equal(unit.skills[0], skill);
    assert.equal(skill.remainingCooldown, 1);
    assert.equal(Object.hasOwn(skill, 'remainingUses'), false);
});

test('回滚恢复完整的结构化消耗，每次恢复得到独立冻结的配置', () => {
    const { world } = createTestEncounter();
    const mage = world.units[1]!;
    const skill = mage.skills[0]!;
    const original = skill.costSpec!;
    assert.deepEqual(original, { action: 'ACTION', resources: [{ resource: 'MP', amount: 3 }] });
    const snapshot = new WorldSnapshot(world);
    skill.costSpec = { action: 'NONE', conditional: true };
    mage.skills.splice(0, 1);

    let previous = original;
    for (let index = 0; index < 2; index += 1) {
        snapshot.restore();
        assert.equal(mage.skills[0], skill);
        const { costSpec: restored } = skill.toJSON();
        assert.ok(restored);
        assert.deepEqual(restored, original);
        assert.notEqual(restored, previous);
        assert.notEqual(restored.resources, previous.resources);
        assert.notEqual(restored.resources?.[0], previous.resources?.[0]);
        assert.ok(Object.isFrozen(restored));
        assert.ok(Object.isFrozen(restored.resources));
        assert.ok(Object.isFrozen(restored.resources?.[0]));
        previous = restored;
        delete skill.costSpec;
    }
});

test('回合开始只刷新当前存活单位并扣减冷却，倒下单位的冷却与资源保持原值', () => {
    const { world } = createTestEncounter();
    const [, living, fallen] = world.units;
    assert.ok(living && fallen);
    const [readyToTick, alreadyReady, untracked] = living.skills;
    assert.ok(readyToTick && alreadyReady && untracked);
    readyToTick.remainingCooldown = 1;
    readyToTick.remainingUses = 2;
    alreadyReady.remainingCooldown = 0;
    living.resources.ACTION!.current = 0;

    const fallenSkill = fallen.skills[0]!;
    fallenSkill.remainingCooldown = 2;
    fallen.resources.HP!.current = 0;
    fallen.resources.ACTION!.current = 0;

    const flow = new BattleFlow(world);
    flow.startBattle([living.id, fallen.id]);
    flow.advancePhase('acting');
    assert.equal(readyToTick.remainingCooldown, 0);
    assert.equal(readyToTick.remainingUses, 2);
    assert.equal(alreadyReady.remainingCooldown, 0);
    assert.equal(untracked.remainingCooldown, undefined);
    assert.equal(living.resources.ACTION!.current, 1);
    assert.equal(fallenSkill.remainingCooldown, 2);

    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    assert.equal(flow.currentUnitId, fallen.id);
    assert.deepEqual(flow.advancePhase('acting'), []);
    assert.equal(world.battleState.phase, 'acting');
    assert.equal(fallenSkill.remainingCooldown, 2);
    assert.equal(fallen.resources.ACTION!.current, 0);
});

test('回滚移除临时创建的护盾与专属资源，并恢复原先的资源上限和引用', async () => {
    const { world, unit } = fixture();
    const { resources } = unit;
    const hp = resources.HP;
    const before = JSON.stringify(world);
    const snapshot = new WorldSnapshot(world);
    const tool = createApplyChangesTool(world);
    await tool.execute('snapshot-test', {
        reason: '增加护盾并调整生命上限',
        resourceChanges: [
            { unitId: unit.id, resource: 'SHIELD', delta: 5 },
            { unitId: unit.id, resource: 'HP', delta: 1, maxDelta: 5 },
            { unitId: unit.id, resource: 'rage', delta: 2, createIfMissing: { name: '怒气' } },
        ],
    });
    assert.equal(resources.SHIELD?.current, 5);
    assert.notEqual(JSON.stringify(world), before);
    snapshot.restore();
    assert.equal(Object.hasOwn(resources, 'SHIELD'), false);
    assert.equal(Object.hasOwn(resources, 'rage'), false);
    assert.equal(unit.resources, resources);
    assert.equal(resources.HP, hp);
    assert.equal(JSON.stringify(world), before);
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

test('恢复地图地表来源、覆盖格与已到期的地表和物件', () => {
    const world = new World(new BattleMap(2, 1), undefined, [createTerrainPropsPlugin()]);
    const cell = { x: 1, y: 0 };
    loadMapSeeds(world, {
        surfaces: [{ name: '冰桥', description: '融化后消失', visual: { opacity: 0.5 }, cells: [cell], remainingRounds: 1 }],
        props: [{ name: '灯', gridPosition: cell, remainingRounds: 1 }],
    });
    const state = terrainState(world)!;
    const surface = state.surfaceEffects[0]!;
    const prop = state.props[0]!;
    const snapshot = new WorldSnapshot(world);
    surface.cells[0]!.x = 0;
    surface.fromMap = false;
    world.pluginHost.emitRoundEnd({ world, round: 1, extras: {} });
    assert.deepEqual([state.surfaceEffects.length, state.props.length], [0, 0]);
    snapshot.restore();
    assert.equal(state.surfaceEffects[0], surface);
    assert.equal(state.props[0], prop);
    assert.equal(surface.fromMap, true);
    assert.deepEqual(surface.cells, [cell]);
    assert.equal(surface.remainingRounds, 1);
    assert.equal(prop.remainingRounds, 1);
});
