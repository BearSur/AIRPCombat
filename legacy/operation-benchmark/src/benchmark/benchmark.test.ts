// 离线验证三种协议、故障注入和人工轨迹。这些结果不是模型成绩。
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateToolArguments, type ToolCall } from '@earendil-works/pi-ai';
import { Unit } from '../Battle/Unit/Unit.js';
import { GridPosition } from '../Battle/World/GridPosition.js';
import { FixedDice } from './dice/fixedDice.js';
import { runOperation } from './executor/runOperation.js';
import { loadScene, oracleEnvelope, publicScript } from './fixtures/index.js';
import { inspectRun, replayRun } from './log/inspectRun.js';
import { encodeDice, encodeOperations } from './protocols/encode.js';
import { executeResponse, type ExecutionMemory } from './protocols/executeResponse.js';
import { protocolText, toolsFor } from './protocols/tools.js';
import type { ModelClient } from './runner/modelClient.js';
import { runBenchmark } from './runner/runBenchmark.js';
import { diffState, viewState } from './stateView.js';
import type { Operation, ProtocolId } from './types.js';

// 临时日志目录。
function logs(): string { return mkdtempSync(join(tmpdir(), 'airp-benchmark-')); }

// 新的执行记忆。
function memory(): ExecutionMemory { return { locked: false, seen: new Set() }; }

// 用指定调用跑一条指令。
function play(sceneId: string, protocol: ProtocolId, calls: ReturnType<typeof encodeOperations>, allowed: string[]) {
    const scene = loadScene(sceneId);
    const world = scene.createWorld();
    const result = executeResponse({
        protocol, phase: 'execute', world, dice: new FixedDice(scene.dice), calls, allowedOperationIds: allowed,
        memory: memory(), expect: id => scene.expectations[id],
    });
    return { scene, world, result };
}

test('三种协议的完整响应示例都符合 Schema 并提交相同的两个操作', () => {
    for (const protocol of ['batch', 'boundary', 'single'] as const) {
        const example = protocolText(protocol).match(/```json\n([\s\S]*?)\n```/);
        assert.ok(example, protocol + ' 缺少完整调用示例');
        const calls = (JSON.parse(example[1]!) as { name: string; arguments: Record<string, unknown> }[])
            .map((call, index) => ({ ...call, id: 'example-call-' + index }));
        const tools = toolsFor(protocol, 'execute');
        for (const call of calls) {
            const tool = tools.find(item => item.name === call.name)!;
            assert.ok(tool, protocol + ' 示例使用未声明工具');
            assert.doesNotThrow(() => validateToolArguments(tool, { ...call, type: 'toolCall', arguments: call.arguments as ToolCall['arguments'] }));
        }
        const scene = loadScene('T1');
        const world = scene.createWorld();
        const unit = new Unit({
            id: 'example_unit', name: '示例角色', gridPosition: new GridPosition(0, 0),
            resources: { HP: { name: '生命', current: 5, max: 10 }, MP: { name: '魔力', current: 3, max: 10 } },
        });
        world.units.push(unit);
        const result = executeResponse({
            protocol, phase: 'execute', world, dice: new FixedDice(scene.dice), calls,
            allowedOperationIds: ['EXAMPLE-O1', 'EXAMPLE-O2'], memory: memory(),
        });
        assert.equal(result.failure, undefined);
        assert.deepEqual(result.committedIds, ['EXAMPLE-O1', 'EXAMPLE-O2']);
        assert.equal(unit.resources.HP!.current, 6);
        assert.equal(unit.resources.MP!.current, 2);
    }
});

test('三种协议公开的 Schema 接受全部场景的合法轨迹', () => {
    for (const sceneId of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'G1', 'G2']) {
        const scene = loadScene(sceneId);
        for (const protocol of ['batch', 'boundary', 'single'] as const) {
            const tools = toolsFor(protocol, 'execute');
            for (const call of encodeOperations(protocol, scene.operations)) {
                const tool = tools.find(item => item.name === call.name)!;
                assert.doesNotThrow(() => validateToolArguments(tool, { ...call, type: 'toolCall', arguments: call.arguments as ToolCall['arguments'] }), sceneId + ' ' + protocol + ' ' + call.id);
            }
        }
    }
});

test('三种协议的步骤 Schema 拒绝缺失必填参数和无效 Buff 定位', () => {
    // 模型曾能在宽泛 Schema 下漏传的步骤字段。
    const invalid = [
        { type: 'change_resources', resourceChanges: [{ unitId: 'M', resource: 'HP', delta: -1 }] },
        { type: 'change_resources', reason: '无修改', resourceChanges: [] },
        { type: 'move_unit', unitId: 'M', path: [{ x: 1, y: 2 }] },
        { type: 'move_unit', unitId: 'M', path: [], moveCost: 1 },
        { type: 'add_buff', unitId: 'M', name: '燃烧', description: '燃烧', remainingRounds: 2 },
        { type: 'update_buff', unitId: 'M', remainingRounds: 2 },
        { type: 'update_buff', unitId: 'M', name: '燃烧', remainingRounds: 2 },
        { type: 'remove_buff', unitId: 'M', sourceId: 'M' },
        { type: 'start_battle', turnOrder: [] },
        { type: 'advance_phase' },
        { type: 'advance_phase', expectedPhase: 'preparing' },
        { type: 'advance_phase', expectedPhase: 'acting', moveCost: 1 },
        { type: 'finish_battle' },
    ];
    for (const protocol of ['batch', 'boundary', 'single'] as const) {
        const tools = toolsFor(protocol, 'execute');
        for (const step of invalid) {
            const calls = encodeOperations(protocol, [{ id: 'bad', summary: '参数缺失', steps: [step] } as Operation]);
            const call = calls[protocol === 'boundary' ? 1 : 0]!;
            const tool = tools.find(item => item.name === call.name)!;
            assert.throws(() => validateToolArguments(tool, { ...call, type: 'toolCall', arguments: call.arguments as ToolCall['arguments'] }), protocol + ' ' + step.type);
        }
        for (const locator of [{ buffId: 'buff_1' }, { name: '燃烧', sourceId: 'M' }]) {
            const steps: Operation['steps'] = [
                { type: 'update_buff', unitId: 'M', remainingRounds: 1, ...locator },
                { type: 'remove_buff', unitId: 'M', ...locator },
            ];
            for (const call of encodeOperations(protocol, [{ id: 'valid', summary: '完整定位', steps }])) {
                const tool = tools.find(item => item.name === call.name)!;
                assert.doesNotThrow(() => validateToolArguments(tool, { ...call, type: 'toolCall', arguments: call.arguments as ToolCall['arguments'] }));
            }
        }
    }
});

test('场景指令和操作数量符合剧本', () => {
    const counts = Object.fromEntries(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'G1', 'G2'].map(id => {
        const scene = loadScene(id);
        return [id, { instructions: scene.instructions.length, operations: scene.operations.length, dice: scene.dice.length }];
    }));
    assert.deepEqual(counts.T1, { instructions: 1, operations: 1, dice: 1 });
    assert.deepEqual(counts.T2, { instructions: 1, operations: 8, dice: 3 });
    assert.deepEqual(counts.T6, { instructions: 1, operations: 12, dice: 5 });
    assert.deepEqual(counts.T7, { instructions: 1, operations: 5, dice: 4 });
    assert.deepEqual(counts.G1, { instructions: 22, operations: 69, dice: 32 });
    assert.deepEqual(counts.G2, { instructions: 30, operations: 86, dice: 40 });
    assert.equal(loadScene('G2').provenance.includes('规范化重建'), true);
});

test('模型可见内容不包含骰点和裁判标记', () => {
    for (const id of ['T1', 'T5', 'G1', 'G2']) {
        const scene = loadScene(id);
        const visible = JSON.stringify(publicScript(scene));
        const oracle = JSON.stringify(oracleEnvelope(scene));
        assert.equal(visible.includes('ORACLE_DO_NOT_SEND'), false);
        assert.equal(oracle.includes('ORACLE_DO_NOT_SEND'), true);
        assert.equal(visible.includes('法师阵亡') || visible.includes('一血险胜'), false);
        for (const die of scene.dice) assert.equal(visible.includes(JSON.stringify(die.rolls)), false);
    }
});

test('三种协议都能重放全部人工轨迹', async () => {
    const root = logs();
    for (const sceneId of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'G1', 'G2']) {
        for (const protocol of ['batch', 'boundary', 'single'] as const) {
            const report = await runBenchmark({
                scene: loadScene(sceneId), protocol, repeat: 1, logRoot: root, live: false,
                limits: { maxRequests: 40, maxOutputTokens: 100, timeoutMs: 1000 },
            });
            assert.equal(report.status, 'success', sceneId + ' ' + protocol + ' ' + report.failure?.message);
            assert.equal(report.requests, 0);
            assert.equal(report.countsAsModelScore, false);
            assert.equal(replayRun(root, report.runId).matched, true);
        }
    }
});

test('脚本客户端的 G1 single 会形成 23 次请求', async () => {
    let calls = 0;
    const scene = loadScene('G1');
    const client: ModelClient = {
        config: { provider: 'script', model: 'script' },
        async complete(request) {
            calls += 1;
            const visible = JSON.stringify({ system: request.systemPrompt, user: request.user });
            if (request.phase === 'prepare') assert.equal(visible.includes('"rolls"'), false);
            const instruction = scene.instructions.find(item => item.id === request.instructionId);
            const toolCalls = request.phase === 'prepare'
                ? scene.dice.map(die => ({ id: 'dice-' + die.eventId, name: 'roll_dice', arguments: { eventId: die.eventId, count: die.count, sides: die.sides, modifier: die.modifier } }))
                : encodeOperations('single', scene.operations.filter(operation => instruction?.operationIds.includes(operation.id)));
            return { stopReason: 'stop', text: '', toolCalls };
        },
    };
    const report = await runBenchmark({
        scene, protocol: 'single', repeat: 1, logRoot: logs(), live: false, client,
        limits: { maxRequests: 40, maxOutputTokens: 100, timeoutMs: 1000 },
    });
    assert.equal(calls, 23);
    assert.equal(report.requests, 23);
    assert.equal(report.countsAsModelScore, false);
    assert.equal(report.status, 'success');
});

test('指令只输出第一个操作仍判未完成，不自动续请求补写', async () => {
    const scene = loadScene('G1');
    let requests = 0;
    const client: ModelClient = {
        config: { provider: 'script', model: 'incomplete-script' },
        async complete(request) {
            requests += 1;
            const instruction = scene.instructions.find(item => item.id === request.instructionId);
            const toolCalls = request.phase === 'prepare'
                ? encodeDice(publicScript(scene).dice)
                : encodeOperations('single', scene.operations.filter(operation => instruction?.operationIds.includes(operation.id)).slice(0, 1));
            return { stopReason: 'toolUse', text: '', toolCalls };
        },
    };
    const root = logs();
    const report = await runBenchmark({
        scene, protocol: 'single', repeat: 1, logRoot: root, live: false, client,
        limits: { maxRequests: 40, maxOutputTokens: 100, timeoutMs: 1000 },
    });
    assert.equal(requests, 3);
    assert.equal(report.status, 'failed');
    assert.equal(report.failure?.category, 'incomplete');
    assert.equal(report.failure?.instructionId, 'G1-R1-W');
    assert.deepEqual(replayRun(root, report.runId).committed, ['G1-INIT', 'G1-R1-W-START']);
});

test('T7-F 在三种协议中保留前两个操作并回滚第三个', () => {
    const scene = loadScene('T7');
    for (const protocol of ['batch', 'boundary', 'single'] as const) {
        const operations = structuredClone(scene.operations) as Operation[];
        const burn = operations[2]!.steps.find(step => step.type === 'add_buff');
        if (burn?.type === 'add_buff') burn.unitId = 'unit_missing';
        const { world, result } = play('T7', protocol, encodeOperations(protocol, operations), scene.instructions[0]!.operationIds);
        assert.deepEqual(result.committedIds, ['O1', 'O2']);
        assert.equal(result.outcomes.find(item => item.id === 'O3')?.physicalRollback, true);
        assert.equal(result.outcomes.some(item => item.id === 'O4' && item.reason === '已跳过'), true);
        assert.deepEqual(diffState(viewState(world), scene.expectations.O2!), []);
        assert.equal(world.idGenerator.toJSON().buff, 0);
    }
});

test('第三个操作的非法引用保留前缀', () => {
    const scene = loadScene('T2');
    const operations = structuredClone(scene.operations) as Operation[];
    const move = operations[2]!.steps[0];
    if (move?.type === 'move_unit') move.unitId = 'missing';
    const { result, world } = play('T2', 'batch', encodeOperations('batch', operations), scene.instructions[0]!.operationIds);
    assert.deepEqual(result.committedIds, ['O1', 'O2']);
    assert.equal(result.outcomes.find(item => item.id === 'O3')?.status, 'rejected');
    assert.equal(result.failure?.category, 'tool_params');
    assert.deepEqual(diffState(viewState(world), scene.expectations.O2!), []);
});

test('无法解析的批量调用不保留内部前缀', () => {
    const { result } = play('T2', 'batch', [{ id: 'bad', name: 'execute_operations', arguments: { operations: 'broken' } }], ['O1']);
    assert.deepEqual(result.committedIds, []);
    assert.match(result.failure?.message ?? '', /没有可保留/);
});

test('响应截断不执行残缺调用，但保留前面的完整操作', () => {
    const scene = loadScene('T2');
    const calls = encodeOperations('single', scene.operations.slice(0, 2));
    calls.push({ id: 'cut', name: 'execute_operation', arguments: {}, argumentsError: '响应在参数中途截断' });
    const { result } = play('T2', 'single', calls, scene.instructions[0]!.operationIds);
    assert.deepEqual(result.committedIds, ['O1', 'O2']);
    assert.equal(result.failure?.category, 'incomplete');
});

test('边界协议拒绝操作外写入、嵌套和未提交', () => {
    const scene = loadScene('T1');
    const world = scene.createWorld();
    const before = viewState(world);
    const dice = new FixedDice(scene.dice);
    const outside = executeResponse({
        protocol: 'boundary', phase: 'execute', world, dice, allowedOperationIds: ['O1'], memory: memory(),
        calls: [{ id: 'x', name: 'apply_changes', arguments: { reason: '外泄', resourceChanges: [{ unitId: 'M', resource: 'HP', delta: -1 }] } }],
    });
    assert.equal(outside.failure?.category, 'tool_params');
    assert.deepEqual(viewState(world), before);
    const nested = executeResponse({
        protocol: 'boundary', phase: 'execute', world, dice, allowedOperationIds: ['O1'], memory: memory(),
        calls: [
            { id: 's1', name: 'start_operation', arguments: { id: 'O1', summary: '一' } },
            { id: 's2', name: 'start_operation', arguments: { id: 'O2', summary: '二' } },
        ],
    });
    assert.equal(nested.failure?.category, 'operation_boundary');
    const open = executeResponse({
        protocol: 'boundary', phase: 'execute', world, dice, allowedOperationIds: ['O1'], memory: memory(),
        calls: [
            { id: 's', name: 'start_operation', arguments: { id: 'O1', summary: '未提交' } },
            { id: 'm', name: 'apply_changes', arguments: { reason: '扣血', resourceChanges: [{ unitId: 'M', resource: 'HP', delta: -1, allowPartial: true }] } },
        ],
    });
    assert.match(open.failure?.message ?? '', /未提交/);
    assert.deepEqual(viewState(world), before);
});

test('重复操作、错误阶段和快照引用都会恢复', () => {
    const scene = loadScene('T1');
    const world = scene.createWorld();
    const unit = world.units.find(item => item.id === 'M')!;
    const hp = unit.resources.HP!;
    const before = hp.current;
    const seen = new Set<string>();
    const bad = runOperation(world, {
        id: 'bad', summary: '写入后失败',
        steps: [
            { type: 'change_resources', reason: '扣血', resourceChanges: [{ unitId: 'M', resource: 'HP', delta: -1, allowPartial: true }] },
            { type: 'add_buff', unitId: 'M', name: '燃烧', description: '燃烧', sourceId: 'M', remainingRounds: 2 },
            { type: 'change_resources', reason: '坏引用', resourceChanges: [{ unitId: 'unit_missing', resource: 'HP', delta: -1, allowPartial: true }] },
        ],
    }, seen);
    assert.equal(bad.physicalRollback, true);
    assert.equal(hp.current, before);
    assert.equal(unit.buffInstance.length, 0);
    assert.equal(world.idGenerator.toJSON().buff, 0);
    const duplicate = runOperation(world, scene.operations[0]!, seen);
    assert.equal(duplicate.status, 'committed');
    assert.equal(runOperation(world, scene.operations[0]!, seen).reason?.includes('重复'), true);
    const goblin = loadScene('G1').createWorld();
    const warrior = goblin.units[0]!.resources.HP!;
    const startHp = warrior.current;
    runOperation(goblin, loadScene('G1').operations[0]!, new Set());
    const phase = runOperation(goblin, {
        id: 'phase', summary: '错误阶段',
        steps: [
            { type: 'change_resources', reason: '扣血', resourceChanges: [{ unitId: 'unit_1', resource: 'HP', delta: -1, allowPartial: true }] },
            { type: 'advance_phase', expectedPhase: 'acting' },
        ],
    }, new Set());
    assert.equal(phase.physicalRollback, true);
    assert.equal(warrior.current, startHp);
    assert.equal(goblin.battleState.phase, 'turn_start');
});

test('投骰按事件而不是调用顺序匹配，错配不会借用其他结果', () => {
    const dice = new FixedDice(loadScene('T5').dice);
    const swapped = dice.roll('T5-O2-hit', 1, 6, 5);
    assert.equal(swapped.compliance, 'spec_mismatch');
    assert.deepEqual(swapped.rolls, []);
    const unknown = dice.roll('missing-event', 1, 20, 5);
    assert.equal(unknown.compliance, 'unknown');
    const first = dice.roll('T5-O1-hit', 1, 20, 5);
    const again = dice.roll('T5-O1-hit', 1, 20, 5);
    assert.equal(first.compliance, 'ok');
    assert.deepEqual(first.rolls, [20]);
    assert.equal(again.compliance, 'duplicate');
    assert.deepEqual(again.rolls, [20]);
    assert.equal(loadScene('T5').dice.filter(die => die.discarded).length, 4);
});

test('达到请求上限时保留日志并且可以离线定位', async () => {
    let calls = 0;
    const scene = loadScene('T1');
    const client: ModelClient = {
        config: { provider: 'script', model: 'script' },
        async complete(request) {
            calls += 1;
            const toolCalls = request.phase === 'prepare' ? encodeDice(publicScript(scene).dice) : [];
            return { stopReason: 'stop', text: '', toolCalls };
        },
    };
    const root = logs();
    const report = await runBenchmark({
        scene, protocol: 'single', repeat: 1, logRoot: root, live: false, client,
        limits: { maxRequests: 1, maxOutputTokens: 100, timeoutMs: 1000 },
    });
    assert.equal(calls, 1);
    assert.equal(report.status, 'infrastructure_failure');
    const inspected = inspectRun(root, report.runId);
    assert.equal(inspected.failureEvent?.type, 'failure');
    assert.equal(replayRun(root, report.runId).committed.length, 0);
});
