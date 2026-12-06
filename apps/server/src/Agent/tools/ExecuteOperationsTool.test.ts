import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { ToolCall } from '@earendil-works/pi-ai';
import { World } from '../../Battle/World/World.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { Unit } from '../../Battle/Unit/Unit.js';
import { createCustomEncounter } from '../../Battle/encounters/createCustomEncounter.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { MoveUnitTool, type MovementRecord } from './MoveUnitTool.js';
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

function singleOp(name: string, calls: unknown[], narration?: string) {
    return { operations: [{ name, ...(narration === undefined ? {} : { narration }), calls }] };
}

test('内部调用顺序执行并共享修改，成功返回整组已提交结果', async () => {
    const { world, unit, tool } = fixture();
    const updates: unknown[] = [];
    const result = await tool.execute('op-1', singleOp('准备并施法', [
        call('start_battle', { turnOrder: [unit.id] }),
        call('advance_phase', { toPhase: 'acting' }),
        change('MP', -2),
        call('move_unit', { unitId: unit.id, x: 2, y: 3 }),
        addBuff(),
        call('update_buff', { unitId: unit.id, buffId: 'buff_1', remainingRounds: null }),
    ], '法师完成了施法。'), undefined, update => updates.push(update.details));
    assert.notEqual(result.isError, true);
    assert.equal(result.details.status, 'committed');
    assert.equal(result.details.operations.length, 1);
    const committedOp = result.details.operations[0];
    assert.equal(committedOp.name, '准备并施法');
    assert.equal(committedOp.narration, '法师完成了施法。');
    assert.deepEqual(committedOp.results.map((entry: { index: number }) => entry.index), [1, 2, 3, 4, 5, 6]);
    const committedEvent = updates.find((entry): entry is { operationEvent: string; movements: MovementRecord[] } =>
        typeof entry === 'object' && entry !== null && (entry as { operationEvent?: string }).operationEvent === 'operation_committed');
    assert.ok(committedEvent);
    const [movement] = committedEvent.movements;
    assert.ok(movement?.path);
    assert.deepEqual(movement.path[0], movement.from);
    assert.deepEqual(movement.path.at(-1), movement.to);
    assert.deepEqual(committedEvent.movements.map(({ path, ...fields }) => fields), [
        { unitId: unit.id, from: { x: 0, y: 0 }, to: { x: 2, y: 3 }, style: 'walk', afterAction: true },
    ]);
    assert.equal(world.battleState.phase, 'acting');
    assert.equal(unit.resources.MP!.current, 3);
    assert.deepEqual(unit.gridPosition, new GridPosition(2, 3));
    assert.equal(unit.buffInstance[0]!.remainingRounds, null);
    assert.equal(world.idGenerator.toJSON().buff, 1);
    unit.buffInstance[0]!.remainingRounds = 99;
    const buffResult = committedOp.results[5].result;
    assert.deepEqual(Object.keys(buffResult), ['content']);
    assert.equal(JSON.parse(buffResult.content[0].text).buff.remainingRounds, null);
});

test('单次调用顺序提交多段独立 operation，中途某段失败仅回滚该段并保留此前已提交项', async context => {
    const spy = context.mock.method(MoveUnitTool.prototype, 'execute');
    const { world, unit, tool } = fixture();
    const result = await tool.execute('batch-1', {
        operations: [
            { name: '已完成的伤害', narration: '先扣 1 点血。', calls: [change('HP', -1)] },
            {
                name: '失败的施法',
                narration: '这段失败叙述不应展示。',
                calls: [
                    change('MP', -1),
                    addBuff(),
                    call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
                    change('MP', -99),
                    call('move_unit', { unitId: unit.id, x: 4, y: 4 }),
                ],
            },
            { name: '不应执行的第三段', calls: [change('HP', -5)] },
        ],
    });
    assert.equal(result.isError, true);
    assert.equal(result.details.status, 'partial');
    assert.equal(result.details.committedOperations.length, 1);
    assert.equal(result.details.committedOperations[0].name, '已完成的伤害');
    assert.equal(result.details.failedOperation.index, 2);
    assert.equal(result.details.failedOperation.status, 'rolled_back');
    assert.deepEqual(result.details.failedOperation.failedCall, { index: 4, tool: 'apply_changes' });
    assert.match(result.details.error, /资源不足/);
    assert.equal(spy.mock.callCount(), 1, '失败后的移动不应执行');
    assert.equal(unit.resources.HP!.current, 9);
    assert.equal(unit.resources.MP!.current, 5);
    assert.equal(unit.buffInstance.length, 0);
    assert.equal(world.idGenerator.toJSON().buff, 0);

    const retry = await tool.execute('op-3', singleOp('重新添加', [addBuff()]));
    assert.equal(retry.details.status, 'committed');
    assert.equal(unit.buffInstance[0]!.id, 'buff_1');
});

test('阶段工具失败时，先前的开始战斗和阶段推进一起恢复', async () => {
    const { world, tool } = fixture();
    const state = world.battleState;
    const before = JSON.stringify(world);
    const result = await tool.execute('op', singleOp('错误推进', [
        call('start_battle', { turnOrder: ['unit_1'] }),
        call('advance_phase', { toPhase: 'acting' }),
        call('advance_phase', { toPhase: 'acting' }),
    ]));
    assert.equal(result.isError, true);
    assert.equal(result.details.status, 'rolled_back');
    assert.deepEqual(result.details.failedOperation.failedCall, { index: 3, tool: 'advance_phase' });
    assert.equal(world.battleState, state);
    assert.equal(JSON.stringify(world), before);
});

test('参数错误、未知工具、查询、骰子与嵌套 operation 均拒绝并回滚', async () => {
    const { world, tool } = fixture();
    const before = JSON.stringify(world);
    const badInputs = [
        null,
        {},
        { operations: [] },
        { operations: {} },
        { name: '旧单条格式', calls: [change('HP', -1)] },
        { operations: [{ name: ' ', calls: [change('HP', -1)] }] },
        { operations: [{ name: '空操作', calls: [] }] },
        { operations: [{ name: '非数组', calls: {} }] },
        { operations: [{ name: '多余字段', calls: [change('HP', -1)], extra: true }] },
        { operations: [{ name: '合法', calls: [change('HP', -1)] }], extra: true },
    ];
    for (const input of badInputs) {
        const result = await tool.execute('bad', input);
        assert.equal(result.isError, true);
        assert.equal(result.details.failedOperation.failedCall, null);
        assert.equal(JSON.stringify(world), before);
    }
    const badCalls = [null, {}, { tool: 'move_unit' },
        { ...change('HP', -1), extra: true },
        call('missing', {}), call('get_units', {}), call('roll_dice', { count: 1, sides: 6 }),
        call('query_area_targets', { actorId: 'unit_1', targeting: { mode: 'self', radius: 1 } }),
        call('execute_operations', singleOp('嵌套', [change('HP', -1)])),
        call('move_unit', { unitId: 'unit_1', x: '无效', y: 1 }),
        call('move_unit', { unitId: 'unit_1', x: 1, y: 1, extra: true }),
        { tool: 'move_unit', arguments: [] },
    ];
    for (const bad of badCalls) {
        const result = await tool.execute('bad', singleOp('错误调用', [change('HP', -1), bad]));
        assert.equal(result.isError, true);
        assert.equal(result.details.status, 'rolled_back');
        assert.equal(result.details.failedOperation.failedCall.index, 2);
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
    const result = await tool.execute('op', singleOp('返回失败', [
        addBuff(), call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
    ]));
    assert.equal(result.isError, true);
    assert.match(result.details.error, /模拟写入后失败/);
    assert.deepEqual(result.details.failedOperation.failedCall, { index: 2, tool: 'move_unit' });
    assert.equal(JSON.stringify(world), before);
});

test('请求提前取消或在最后一项执行中取消，均不提交 operation', async context => {
    const { world, unit, tool } = fixture();
    const before = JSON.stringify(world);
    const aborted = new AbortController();
    aborted.abort();
    const early = await tool.execute('early', singleOp('提前取消', [change('HP', -1)]), aborted.signal);
    assert.equal(early.isError, true);
    assert.equal(early.details.failedOperation.failedCall, null);
    assert.equal(JSON.stringify(world), before);

    const controller = new AbortController();
    context.mock.method(MoveUnitTool.prototype, 'execute', async (id: string, _params: unknown, signal?: AbortSignal) => {
        assert.equal(id, 'during/1/2');
        assert.equal(signal, controller.signal);
        unit.gridPosition.x = 4;
        await Promise.resolve();
        controller.abort();
        return jsonResult({ moved: true });
    });
    const during = await tool.execute('during', singleOp('中途取消', [
        change('HP', -1), call('move_unit', { unitId: unit.id, x: 1, y: 1 }),
    ]), controller.signal);
    assert.equal(during.isError, true);
    assert.equal(during.details.status, 'rolled_back');
    assert.equal(JSON.stringify(world), before);
});

test('生成的 Schema 接受 operations 数组，拒绝旧单条格式、嵌套、缺失参数和不匹配的工具参数', () => {
    const { tool } = fixture();
    function validate(calls: unknown[]) {
        const toolCall: ToolCall = {
            type: 'toolCall', id: 'schema', name: tool.name,
            arguments: singleOp('验证结构', calls) as ToolCall['arguments'],
        };
        return validateToolArguments(tool, toolCall);
    }
    const calls = [change('HP', -1), addBuff(), call('move_unit', { unitId: 'unit_1', x: 1, y: 1 })];
    assert.deepEqual(validate(calls).operations[0].calls, calls);
    assert.throws(() => validateToolArguments(tool, {
        type: 'toolCall', id: 'legacy', name: tool.name,
        arguments: { name: '旧单条', calls } as ToolCall['arguments'],
    }));
    assert.throws(() => validate([call('execute_operations', singleOp('嵌套', calls))]));
    assert.throws(() => validate([call('move_unit', { unitId: 'unit_1' })]));
    assert.throws(() => validate([call('apply_changes', { unitId: 'unit_1', x: 1, y: 1 })]));
    assert.throws(() => validate([]));
    assert.equal(tool.executionMode, 'sequential');
});

test('普攻与疾跑补齐；已走过的移动在疾跑后保留，失败回滚并在下回合重置额度', async () => {
    const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
        wisdom: 10, charisma: 10, armorClass: 10, speedCells: 6 };
    const attack = {
        kind: 'basicAttack' as const, name: '剑斩', type: '近战', description: '挥剑',
        target: '一名敌人', range: '1 格', cost: '1 ACTION 和 2 SP', effect: '命中后造成 1d6 伤害',
    };
    const { world, turnOrder } = createCustomEncounter({
        title: '测试疾跑', mapId: 'camp',
        units: [
            { name: '旅人', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 },
                stats, hp: { max: 10 }, mp: { max: 5, current: 3 }, sp: { max: 7 }, skills: [attack] },
            { name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 },
                stats, hp: { max: 10 }, skills: [] },
        ],
    });
    const [unit, enemy] = world.units;
    assert.ok(unit && enemy);
    assert.deepEqual(unit.skills.map(skill => [skill.kind, skill.name]), [
        ['basicAttack', '剑斩'], ['dash', '疾跑'], ['defend', '防御'], ['disengage', '脱离'], ['help', '协助'], ['jump', '跳跃'], ['shove', '推挤'], ['interact', '交互'],
        ['grab', '拾取'], ['throw', '投掷'], ['improvise', '见机行事'],
    ]);
    assert.equal(unit.skills[0]?.cost, '1 ACTION，0 MP，0 SP');
    assert.equal(unit.skills[0]?.effect.get('效果'), attack.effect);
    assert.deepEqual(enemy.skills.map(skill => skill.kind), ['basicAttack', 'dash', 'defend', 'disengage', 'help', 'jump', 'shove', 'interact', 'grab', 'throw', 'improvise']);
    assert.equal(enemy.resources.MP?.current, 0);
    assert.equal(enemy.resources.SP?.current, 0);
    assert.equal(unit.resources.MP?.current, 3);
    assert.equal(unit.resources.SP?.current, 7);

    const tool = new ExecuteOperationsTool(world);
    const run = (...calls: ReturnType<typeof call>[]) => tool.execute('test', singleOp('疾跑测试', calls));
    const advance = (toPhase: string) => call('advance_phase', { toPhase });
    assert.notEqual((await run(call('start_battle', { turnOrder }), advance('acting'), change('MOVE', -2))).isError, true);
    assert.equal(unit.resources.ACTION?.current, 1);
    assert.equal(unit.resources.BONUS_ACTION?.current, 1);
    const dash = call('dash', { unitId: unit.id });
    const failing = await run(dash, change('MP', -99));
    assert.equal(failing.isError, true);
    assert.equal(unit.resources.ACTION?.current, 1);
    assert.equal(unit.resources.MOVE?.current, 4);
    assert.equal(unit.resources.MOVE?.max, 6);

    assert.notEqual((await run(dash)).isError, true);
    assert.equal(unit.resources.ACTION?.current, 0);
    assert.equal(unit.resources.MOVE?.current, 10);
    assert.equal(unit.resources.MOVE?.max, 12);
    assert.equal(unit.resources.BONUS_ACTION?.current, 1);
    assert.equal((await run(dash)).isError, true);
    assert.equal((await run(call('dash', { unitId: enemy.id }))).isError, true);

    const renewed = await run(
        call('add_buff', { unitId: unit.id, name: '减速', description: '移动最多 2 格', remainingRounds: 1 }),
        advance('turn_end'), advance('turn_start'), advance('acting'),
        advance('turn_end'), advance('turn_start'), advance('acting'),
    );
    assert.notEqual(renewed.isError, true);
    assert.equal(unit.buffInstance.find(buff => buff.name === '减速')?.remainingRounds, 1);
    assert.equal(unit.resources.ACTION?.current, 1);
    assert.equal(unit.resources.MOVE?.current, unit.stats.speedCells);
    assert.equal(unit.resources.MOVE?.max, unit.stats.speedCells);
    assert.notEqual((await run(dash)).isError, true);
    assert.equal(unit.resources.MOVE?.current, unit.stats.speedCells * 2);
});

test('同一 operation 内按调用顺序标记 move_unit 是否发生在技能效果之后（afterAction）', async () => {
    const { unit, tool } = fixture();
    unit.resources.MOVE = { name: '移动', current: 4, max: 4 };
    const committed: Array<{ movements?: Array<{ unitId: string; from: { x: number; y: number }; to: { x: number; y: number }; afterAction?: boolean }> }> = [];
    const onUpdate = (update: { details?: unknown }) => {
        const d = update.details as { operationEvent?: string; movements?: Array<any> } | undefined;
        if (d?.operationEvent === 'operation_committed') committed.push(d);
    };

    // 情况 1：先扣 MOVE 再移动，再打伤害（移动在技能之前 -> 不标 afterAction）
    const moveBeforeAction = await tool.execute('seq1', singleOp('先移后攻', [
        change('MOVE', -1),
        call('move_unit', { unitId: unit.id, x: 1, y: 0 }),
        change('HP', -2),
    ]), undefined, onUpdate);
    assert.notEqual(moveBeforeAction.isError, true);
    assert.equal(committed.at(-1)?.movements?.length, 1);
    assert.equal(committed.at(-1)?.movements?.[0]?.afterAction, undefined);

    // 情况 2：先施法扣血/MP，再移动（移动在技能之后 -> 标 afterAction: true）
    const actionBeforeMove = await tool.execute('seq2', singleOp('先攻后移', [
        change('HP', -2),
        call('move_unit', { unitId: unit.id, x: 2, y: 0 }),
    ]), undefined, onUpdate);
    assert.notEqual(actionBeforeMove.isError, true);
    assert.equal(committed.at(-1)?.movements?.length, 1);
    assert.equal(committed.at(-1)?.movements?.[0]?.afterAction, true);

    // 情况 3：先移 → 施法 → 再移（第一段无 afterAction，第二段有 afterAction: true）
    const skirmish = await tool.execute('seq3', singleOp('游走施法', [
        call('move_unit', { unitId: unit.id, x: 3, y: 0 }),
        addBuff(),
        call('move_unit', { unitId: unit.id, x: 4, y: 0 }),
    ]), undefined, onUpdate);
    assert.notEqual(skirmish.isError, true);
    assert.equal(committed.at(-1)?.movements?.length, 2);
    assert.equal(committed.at(-1)?.movements?.[0]?.afterAction, undefined);
    assert.equal(committed.at(-1)?.movements?.[1]?.afterAction, true);
});

test('execute_operations 传 done=true 且全部提交成功时返回 terminate=true，回滚报错时忽略 done', async () => {
    const { tool } = fixture();
    const ok = await tool.execute('done-ok', {
        done: true,
        operations: [{ name: '扣血并结束', calls: [change('HP', -2)] }],
    });
    assert.notEqual(ok.isError, true);
    assert.equal(ok.terminate, true);
    assert.equal((ok.details as { done?: boolean }).done, true);

    const failed = await tool.execute('done-fail', {
        done: true,
        operations: [{ name: '越界移动回滚', calls: [call('move_unit', { unitId: 'unit_1', x: 99, y: 99 })] }],
    });
    assert.equal(failed.isError, true);
    assert.notEqual(failed.terminate, true);
    assert.equal((failed.details as { done?: boolean }).done, undefined);
});
