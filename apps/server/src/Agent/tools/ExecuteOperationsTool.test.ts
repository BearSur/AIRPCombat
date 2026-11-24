import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { ToolCall } from '@earendil-works/pi-ai';
import { World } from '../../Battle/World/World.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { Unit } from '../../Battle/Unit/Unit.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { MoveUnitTool } from './MoveUnitTool.js';
import { jsonResult } from './toolHelpers.js';

function fixture() {
    const world = new World(new BattleMap(5, 5));
    const unit = new Unit({
        id: world.idGenerator.next('unit'), name: '法师', gridPosition: new GridPosition(),
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
        resources: { HP: { name: '生命', current: 10, max: 10 }, MP: { name: '魔力', current: 5, max: 5 } },
    });
    world.units.push(unit);
    const tool: AgentTool = new ExecuteOperationsTool(world);
    return { world, unit, tool };
}

function call(tool: string, args: object) {
    return { tool, arguments: args };
}

function change(resource: string, delta: number) {
    return call('apply_changes', { reason: '测试结算', resourceChanges: [{ unitId: 'unit_1', resource, delta }] });
}

function addBuff() {
    return call('add_buff', { unitId: 'unit_1', name: '燃烧', description: '持续伤害', remainingRounds: 3 });
}

test('内部调用顺序执行并共享修改，成功返回整组已提交结果', async () => {
    const { world, unit, tool } = fixture();
    const result = await tool.execute('op-1', { name: '准备并施法', narration: '法师完成了施法。', calls: [
        call('start_battle', { turnOrder: [unit.id] }),
        call('advance_phase', { expectedPhase: 'turn_start' }),
        change('MP', -2),
        call('move_unit', { unitId: unit.id, x: 2, y: 3 }),
        addBuff(),
        call('update_buff', { unitId: unit.id, buffId: 'buff_1', remainingRounds: null }),
    ] });
    assert.notEqual(result.isError, true);
    assert.equal(result.details.status, 'committed');
    assert.equal(result.details.name, '准备并施法');
    assert.equal(result.details.narration, '法师完成了施法。');
    assert.deepEqual(result.details.results.map((entry: { index: number }) => entry.index), [1, 2, 3, 4, 5, 6]);
    assert.equal(world.battleState.phase, 'acting');
    assert.equal(unit.resources.MP!.current, 3);
    assert.deepEqual(unit.gridPosition, new GridPosition(2, 3));
    assert.equal(unit.buffInstance[0]!.remainingRounds, null);
    assert.equal(world.idGenerator.toJSON().buff, 1);
    unit.buffInstance[0]!.remainingRounds = 99;
    const buffResult = result.details.results[5].result;
    assert.deepEqual(Object.keys(buffResult), ['content']);
    assert.equal(JSON.parse(buffResult.content[0].text).buff.remainingRounds, null);
});

test('中途失败回滚资源、位置、Buff 与 ID，停止剩余调用并保留此前 operation', async context => {
    const spy = context.mock.method(MoveUnitTool.prototype, 'execute');
    const { world, unit, tool } = fixture();
    const committed = await tool.execute('op-1', { name: '已完成的伤害', calls: [change('HP', -1)] });
    assert.equal(committed.details.status, 'committed');
    const before = JSON.stringify(world);
    const hp = unit.resources.HP;
    const result = await tool.execute('op-2', { name: '失败的施法', narration: '这段失败叙述不应展示。', calls: [
        change('MP', -1), addBuff(),
        call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
        change('MP', -99),
        call('move_unit', { unitId: unit.id, x: 4, y: 4 }),
    ] });
    assert.equal(result.isError, true);
    assert.equal(result.details.status, 'rolled_back');
    assert.deepEqual(result.details.failedCall, { index: 4, tool: 'apply_changes' });
    assert.match(result.details.error, /资源不足/);
    assert.equal('results' in result.details, false, '不应把已回滚步骤作为成功结果返回');
    assert.equal('narration' in result.details, false, '回滚时不应返回成功叙述');
    assert.equal(spy.mock.callCount(), 1, '失败后的移动不应执行');
    assert.equal(JSON.stringify(world), before);
    assert.equal(unit.resources.HP, hp);
    assert.equal(unit.resources.HP!.current, 9);
    const retry = await tool.execute('op-3', { name: '重新添加', calls: [addBuff()] });
    assert.equal(retry.details.status, 'committed');
    assert.equal(unit.buffInstance[0]!.id, 'buff_1');
});

test('阶段工具失败时，先前的开始战斗和阶段推进一起恢复', async () => {
    const { world, tool } = fixture();
    const state = world.battleState;
    const before = JSON.stringify(world);
    const result = await tool.execute('op', { name: '错误推进', calls: [
        call('start_battle', { turnOrder: ['unit_1'] }),
        call('advance_phase', { expectedPhase: 'turn_start' }),
        call('advance_phase', { expectedPhase: 'turn_start' }),
    ] });
    assert.equal(result.isError, true);
    assert.deepEqual(result.details.failedCall, { index: 3, tool: 'advance_phase' });
    assert.equal(world.battleState, state);
    assert.equal(JSON.stringify(world), before);
});

test('参数错误、未知工具、查询、骰子与嵌套 operation 均拒绝并回滚', async () => {
    const { world, tool } = fixture();
    const before = JSON.stringify(world);
    const badInputs = [null, {}, { name: ' ', calls: [change('HP', -1)] },
        { name: '空操作', calls: [] }, { name: '非数组', calls: {} },
        { name: '多余字段', calls: [change('HP', -1)], extra: true }];
    for (const input of badInputs) {
        const result = await tool.execute('bad', input);
        assert.equal(result.isError, true);
        assert.equal(result.details.failedCall, null);
        assert.equal(JSON.stringify(world), before);
    }
    const badCalls = [null, {}, { tool: 'move_unit' },
        { ...change('HP', -1), extra: true },
        call('missing', {}), call('get_units', {}), call('roll_dice', { count: 1, sides: 6 }),
        call('execute_operations', { name: '嵌套', calls: [change('HP', -1)] }),
        call('move_unit', { unitId: 'unit_1', x: '无效', y: 1 }),
        call('move_unit', { unitId: 'unit_1', x: 1, y: 1, extra: true }),
        { tool: 'move_unit', arguments: [] },
    ];
    for (const bad of badCalls) {
        const result = await tool.execute('bad', { name: '错误调用', calls: [change('HP', -1), bad] });
        assert.equal(result.isError, true);
        assert.equal(result.details.status, 'rolled_back');
        assert.equal(result.details.failedCall.index, 2);
        assert.equal(JSON.stringify(world), before);
    }
});

test('内部工具返回 isError 时同样回滚，包括该工具失败前已产生的修改', async context => {
    const { world, unit, tool } = fixture();
    const before = JSON.stringify(world);
    context.mock.method(MoveUnitTool.prototype, 'execute', async () => {
        unit.gridPosition.x = 4;
        const result = jsonResult({ error: '模拟写入后失败' });
        result.isError = true;
        return result;
    });
    const result = await tool.execute('op', { name: '返回失败', calls: [
        addBuff(), call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
    ] });
    assert.equal(result.isError, true);
    assert.match(result.details.error, /模拟写入后失败/);
    assert.deepEqual(result.details.failedCall, { index: 2, tool: 'move_unit' });
    assert.equal(JSON.stringify(world), before);
});

test('请求提前取消或在最后一项执行中取消，均不提交 operation', async context => {
    const { world, unit, tool } = fixture();
    const before = JSON.stringify(world);
    const aborted = new AbortController();
    aborted.abort();
    const early = await tool.execute('early', { name: '提前取消', calls: [change('HP', -1)] }, aborted.signal);
    assert.equal(early.isError, true);
    assert.equal(early.details.failedCall, null);
    assert.equal(JSON.stringify(world), before);

    const controller = new AbortController();
    context.mock.method(MoveUnitTool.prototype, 'execute', async (id: string, _params: unknown, signal?: AbortSignal) => {
        assert.equal(id, 'during/2');
        assert.equal(signal, controller.signal);
        unit.gridPosition.x = 4;
        await Promise.resolve();
        controller.abort();
        return jsonResult({ moved: true });
    });
    const during = await tool.execute('during', { name: '中途取消', calls: [
        change('HP', -1), call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
    ] }, controller.signal);
    assert.equal(during.isError, true);
    assert.equal(during.details.status, 'rolled_back');
    assert.equal(JSON.stringify(world), before);
});

test('生成的 Schema 接受现有写入参数，拒绝嵌套、缺失参数和不匹配的工具参数', () => {
    const { tool } = fixture();
    function validate(calls: unknown[]) {
        const toolCall: ToolCall = {
            type: 'toolCall', id: 'schema', name: tool.name,
            arguments: { name: '验证结构', calls: calls as ToolCall['arguments'][] },
        };
        return validateToolArguments(tool, toolCall);
    }
    const calls = [change('HP', -1), addBuff(), call('move_unit', { unitId: 'unit_1', x: 1, y: 1 })];
    assert.deepEqual(validate(calls).calls, calls);
    assert.throws(() => validate([call('execute_operations', { name: '嵌套', calls })]));
    assert.throws(() => validate([call('move_unit', { unitId: 'unit_1' })]));
    assert.throws(() => validate([call('apply_changes', { unitId: 'unit_1', x: 1, y: 1 })]));
    assert.throws(() => validate([]));
    assert.equal(tool.executionMode, 'sequential');
});
