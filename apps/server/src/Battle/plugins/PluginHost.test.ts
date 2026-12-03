import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import { BattleFlow } from '../BattleFlow.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { WorldSnapshot } from '../World/WorldSnapshot.js';
import { createBattleTools } from '../../Agent/tools/createBattleTools.js';
import { createBattleFlowTools } from '../../Agent/tools/battleFlowTools.js';
import { buildCompactWorldState } from '../../Agent/tools/mapHeightView.js';
import { jsonResult } from '../../Agent/tools/toolHelpers.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { formatToolLabel } from '../../web/battleActivity.js';
import type { BattlePlugin } from './types.js';

interface Counter {
    value: number;
    attempts: number;
}
function tool(name: string, run: () => unknown): AgentTool {
    return {
        name, label: name, description: name, parameters: { type: 'object', additionalProperties: false },
        async execute() { return jsonResult(run()); },
    };
}
function counter(world: World) {
    const state = world.pluginHost.getState<Counter>(world, 'counter');
    assert.ok(state);
    return state;
}

const plugin: BattlePlugin<Counter> = {
    id: 'counter', version: '1',
    createState: () => ({ value: 0, attempts: 0 }),
    captureSnapshot(state) {
        const value = state.value;
        return () => { state.value = value; };
    },
    onTurnStart(_, { unitId, isDelayed, extras }) { extras.started = { unitId, isDelayed }; },
    onRoundEnd(_, { round, extras }) { extras.finishedRound = round; },
    onUnitMoved(state, { path }) { state.value += path?.length ?? 0; },
    evaluateMoveStep(_, { to }) {
        if (to.x === 3) return { blocked: true };
        if (to.x === 2) return { extraMoveCost: 1 };
        return { hazards: [{ kind: 'trap', label: '陷阱' }] };
    },
    getExternalTools: world => [{ tool: tool('read_counter', () => counter(world).value), activityLabel: '查询计数' }],
    getOperationTools: world => [{
        tool: tool('increment', () => {
            const state = counter(world);
            state.attempts++;
            state.value++;
            return world.idGenerator.next('marker');
        }),
        isActionEffect: args => typeof args === 'object',
        activityLabel: () => '增加计数',
    }],
    contributeWorldView(_, state, view) { view.counter = state.value; },
    serializeCatalog: () => ['marker'],
    serializeClientState: (_, state) => state.value,
    onFormatBattleRecord(_, { unitNames, appendixLines }) { appendixLines.push(...unitNames.values()); },
};

function fixture(plugins: BattlePlugin[] = [plugin]) {
    const world = new World(new BattleMap(4, 2), undefined, plugins);
    const unit = createTestEncounter().world.units[0]!;
    Object.assign(unit.gridPosition, { x: 0, y: 0 });
    world.units.push(unit);
    return { world, unit };
}

test('状态按世界和插件隔离，快照恢复原槽、插件选择的字段及全部 ID 前缀', () => {
    const { world } = fixture([plugin, { ...plugin, id: 'second' }]);
    const independent = fixture().world;
    const original = counter(world);
    assert.notEqual(original, world.pluginStates.get('second'));
    assert.notEqual(original, counter(independent));
    assert.equal(world.pluginHost.getState(world, 'missing'), undefined);
    assert.equal(world.idGenerator.next('constructor'), 'constructor_1');
    const before = new WorldSnapshot(world);
    original.value++;
    original.attempts++;
    world.pluginStates.clear();
    world.pluginStates.set('temp', {});
    world.idGenerator.next('extra_type2');
    world.idGenerator.next('constructor');
    before.restore();
    assert.equal(world.pluginStates.has('temp'), false);
    assert.equal(counter(world), original);
    assert.deepEqual(original, { value: 0, attempts: 1 });
    assert.equal(world.idGenerator.next('constructor'), 'constructor_2');
    assert.equal(world.idGenerator.toJSON().extra_type2, undefined);
    assert.equal(world.idGenerator.next('extra_type2'), 'extra_type2_1');
    assert.deepEqual(counter(independent), { value: 0, attempts: 0 });
    for (const prefix of ['', 'NotValid', 'a-b']) assert.throws(() => world.idGenerator.next(prefix), /前缀/);
});

test('advance_phase 返回开始与跨轮贡献，延迟标记可见并复位步数', async () => {
    const { world, unit } = fixture();
    new BattleFlow(world).startBattle([unit.id]);
    world.battleState.turnDiagonalSteps = { [unit.id]: 3 };
    world.battleState.delayedUnitIds = [unit.id];
    const advance = createBattleFlowTools(world).find(entry => entry.name === 'advance_phase')!;
    const phase = async (toPhase: string) => (await advance.execute('advance', { toPhase })).details;
    const start = await phase('acting');
    assert.deepEqual(start.started, { unitId: unit.id, isDelayed: true });
    assert.equal(world.battleState.turnDiagonalSteps[unit.id], 0);
    assert.deepEqual(await phase('turn_end'), { phase: 'turn_end', round: 1, turnIndex: 0, currentUnitId: unit.id });
    const next = await phase('turn_start');
    assert.equal(next.finishedRound, 1);
    assert.equal(next.round, 2);
    assert.deepEqual((await phase('acting')).started, { unitId: unit.id, isDelayed: false });
});

test('插件写工具进入 schema、参与行动标记；后续失败仅回滚当前 operation', async () => {
    const { world, unit } = fixture();
    const tools = createBattleTools(world);
    const execute = tools.find(entry => entry.name === 'execute_operations')!;
    const increment = { tool: 'increment', arguments: {} };
    const move = { tool: 'move_unit', arguments: { unitId: unit.id, x: 1, y: 1 } };
    const success = { name: '记数并步行', calls: [increment, move] };
    const args = { operations: [success] };
    validateToolArguments(execute, { type: 'toolCall', id: 'schema', name: execute.name, arguments: args });
    const result = await execute.execute('batch', { operations: [
        success, { name: '失败段', calls: [increment, { tool: 'unknown', arguments: {} }] },
    ] }, undefined, update => {
        if (update.details.operationEvent === 'operation_committed') {
            assert.equal(update.details.movements[0].afterAction, true);
            assert.deepEqual(update.details.movements[0].path, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
        }
    });
    assert.equal(result.details.status, 'partial');
    assert.match(result.details.error, /unknown/);
    assert.deepEqual(counter(world), { value: 3, attempts: 2 });
    assert.equal(world.idGenerator.next('marker'), 'marker_2');
    const read = tools.find(entry => entry.name === 'read_counter')!;
    assert.equal((await read.execute('read', {})).details, 3);
    const view = buildCompactWorldState(world);
    assert.equal(Reflect.get(view, 'counter'), 3);
    assert.equal(view.units[0]!.turnDiagonalSteps, 1);
    const host = world.pluginHost;
    const label = (name: string, args: unknown) => host.findToolActivityLabel(world, name, args);
    assert.equal(formatToolLabel('read_counter', {}, label), '查询计数');
    assert.equal(formatToolLabel('increment', {}, label), '增加计数');
    assert.equal(formatToolLabel('roll_dice', {}, label), '掷骰判定');
    assert.deepEqual(host.serializeCatalog(world), { counter: ['marker'] });
    assert.deepEqual(host.serializeClientState(world), { counter: 3 });
    const lines: string[] = [];
    host.emitFormatBattleRecord(world, { unitNames: new Map([[unit.id, unit.name]]), appendixLines: lines });
    assert.deepEqual(lines, [unit.name]);
});

test('重复插件、插件间同名工具及覆盖内建工具均拒绝', () => {
    assert.throws(() => fixture([plugin, plugin]), /插件 ID 重复.*counter/);
    function withNames(external: string, operation: string) {
        return fixture([{
            id: 'collision', version: '1',
            getExternalTools: () => [{ tool: tool(external, () => 0) }],
            getOperationTools: () => [{ tool: tool(operation, () => 0) }],
        }]).world;
    }
    for (const [external, operation] of [['same', 'same'], ['read', 'move_unit'], ['roll_dice', 'write'],
        ['move_unit', 'write'], ['read', 'get_world_state'], ['read', 'roll_dice']] as const) {
        assert.throws(() => createBattleTools(withNames(external, operation)), /工具名重复/);
    }
});

test('空宿主保持原工具、稀疏视图与阶段返回字段', async () => {
    const { world, unit } = fixture([]);
    assert.equal(world.pluginStates.size, 0);
    assert.equal('pluginStates' in JSON.parse(JSON.stringify(world)), false);
    assert.equal(createBattleTools(world).some(entry => entry.name === 'read_counter'), false);
    assert.equal('counter' in buildCompactWorldState(world), false);
    new BattleFlow(world).startBattle([unit.id]);
    const advance = createBattleFlowTools(world).find(entry => entry.name === 'advance_phase')!;
    const start = await advance.execute('advance', { toPhase: 'acting' });
    const { resourceChanges, ...phaseFields } = start.details;
    assert.ok(resourceChanges.length > 0);
    assert.deepEqual(phaseFields, { phase: 'acting', round: 1, turnIndex: 0, currentUnitId: unit.id });
    assert.equal('turnDiagonalSteps' in buildCompactWorldState(world).units[0]!, false);
    await advance.execute('advance', { toPhase: 'turn_end' });
    const next = await advance.execute('advance', { toPhase: 'turn_start' });
    assert.ok(!('finishedRound' in next.details) && !('turnDiagonalSteps' in next.details));
});
