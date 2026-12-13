import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, createModels } from '@earendil-works/pi-ai';
import type { AssistantMessage, Message, ToolCall } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { attachOperationScheduling } from './attachOperationScheduling.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { buildBattleSystemPrompt } from './prompts/battleSystemPrompt.js';
import { AiCallLog } from './telemetry/aiCallLog.js';
import { AiMetrics } from './telemetry/aiMetrics.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import { BattleSession } from './BattleSession.js';
import { BattleFlow } from '../Battle/BattleFlow.js';

function change(resource: string, delta: number) {
    return { tool: 'apply_changes', arguments: { reason: '离线验证', resourceChanges: [{ unitId: 'unit_1', resource, delta }] } };
}

function operation(operationId: string, calls: { tool: string; arguments: object }[], narration?: string): ToolCall {
    return {
        type: 'toolCall',
        id: operationId,
        name: 'execute_operations',
        arguments: {
            operations: [{ name: operationId, ...(narration === undefined ? {} : { narration }), calls }],
        } as ToolCall['arguments'],
    };
}

function batchOperation(
    toolCallId: string,
    operations: { name: string; narration?: string; calls: { tool: string; arguments: object }[] }[],
): ToolCall {
    return {
        type: 'toolCall',
        id: toolCallId,
        name: 'execute_operations',
        arguments: { operations } as ToolCall['arguments'],
    };
}

type ToolCallBatch = ToolCall[] | ((messages: readonly Message[]) => ToolCall[]);

function fixture(assistantToolCallBatches: ToolCallBatch[]) {
    const encounter = createTestEncounter();
    const models = createModels();
    models.setProvider(deepseekProvider());
    const pendingToolCallBatches = [...assistantToolCallBatches, []];
    let requests = 0;
    const agent = attachOperationScheduling(new Agent({
        initialState: {
            model: models.getModel('deepseek', 'deepseek-flash')!, systemPrompt: buildBattleSystemPrompt(),
            tools: [createGetWorldStateTool(encounter.world), ...createBattleTools(encounter.world)],
        },
        // 每组代表一次完整模型回复，工具必须在该回复结束后才执行。
        streamFn: (_model, context) => {
            requests += 1;
            const batch = pendingToolCallBatches.shift();
            assert.ok(batch, '不应额外请求模型');
            const assistantToolCalls = typeof batch === 'function' ? batch(context.messages) : batch;
            const message: AssistantMessage = {
                role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                stopReason: assistantToolCalls.length ? 'toolUse' : 'stop',
                content: assistantToolCalls.length ? assistantToolCalls : [{ type: 'text', text: '处理完毕。' }],
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            };
            const stream = createAssistantMessageEventStream();
            stream.push({ type: 'done', reason: assistantToolCalls.length ? 'toolUse' : 'stop', message });
            return stream;
        },
    }));
    const events: AgentEvent[] = [];
    agent.subscribe(event => { events.push(event); });
    return { encounter, agent, events, requests: () => requests };
}

test('真实 Agent 同批多操作保留成功前缀、回滚失败项并跳过余项，下一回复可修正且日志保留边界', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-operation-'));
    const { encounter, agent, events } = fixture([
        [operation('o1', [change('HP', -1)]), operation('o2', [change('MOVE', 1),
            { tool: 'add_buff', arguments: { unitId: 'unit_1', name: '燃烧', description: '测试', remainingRounds: 3 } },
            { tool: 'move_unit', arguments: { unitId: 'unit_1', x: 999, y: 0 } }]),
        operation('o3', [change('HP', -10)])],
        [operation('repair', [change('HP', -2)])],
    ]);
    const log = new AiCallLog(directory);
    const detach = agent.subscribe(event => log.recordAgentEvent(event));
    context.after(() => { detach(); log.close(new AiMetrics().snapshot()); rmSync(directory, { recursive: true, force: true }); });
    const originalMovePoints = encounter.world.units[0]!.resources.MOVE!.current;
    await agent.prompt('验证同批失败');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 25);
    assert.equal(encounter.world.units[0]!.resources.MOVE!.current, originalMovePoints);
    assert.equal(encounter.world.units[0]!.buffInstance.length, 0);
    assert.equal(encounter.world.idGenerator.toJSON().buff, 0);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.deepEqual(ends.map(event => event.toolCallId), ['o1', 'o2', 'o3', 'repair']);
    assert.equal(ends[0]!.result.details.status, 'committed');
    assert.equal(ends[1]!.result.details.status, 'rolled_back');
    assert.equal(ends[2]!.durationMs, undefined);
    assert.match(JSON.stringify(ends[2]!.result), /已跳过/);
    assert.equal(ends[3]!.result.details.status, 'committed');
    const rows = readFileSync(log.path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.ok(rows.some(row => row.type === 'tool_progress' && row.partialResult.details.operationEvent === 'call_end'
        && row.partialResult.details.pending === true));
    assert.ok(rows.some(row => row.type === 'tool_result' && row.result.details.status === 'rolled_back'));
    assert.ok(rows.some(row => row.type === 'tool_result' && row.toolCallId === 'o3' && row.executed === false));
});

test('外层 Schema 错误或 JSON 解析错误同样截断后续操作', async () => {
    for (const invalid of [
        { type: 'toolCall', id: 'invalid', name: 'execute_operations', arguments: { name: '缺少 calls' } } as ToolCall,
        { ...operation('invalid', [change('HP', -10)]), argumentsError: 'JSON 未闭合' },
    ]) {
        const { encounter, agent, events } = fixture([
            [operation('prefix', [change('HP', -1)]), invalid, operation('skip', [change('HP', -10)])],
        ]);
        await agent.prompt('验证参数错误');
        assert.equal(encounter.world.units[0]!.resources.HP!.current, 27);
        const ends = events.filter(event => event.type === 'tool_execution_end');
        assert.equal(ends[1]!.durationMs, undefined, '参数错误不应进入 execute');
        assert.equal(ends[1]!.isError, true);
        assert.equal(ends[2]!.durationMs, undefined);
        assert.match(JSON.stringify(ends[2]!.result), /已跳过/);
    }
});

test('模型不能直接调用写入工具，公开列表只包含查询、骰子和 operation', async () => {
    const direct: ToolCall = { type: 'toolCall', id: 'direct', name: 'apply_changes', arguments: change('HP', -10).arguments };
    const { encounter, agent } = fixture([[direct, operation('skip', [change('HP', -10)])]]);
    assert.deepEqual(agent.state.tools.map(tool => tool.name).sort(),
        ['execute_operations', 'forge_blueprints', 'get_battle_state', 'get_map_region', 'get_units', 'get_world_state', 'preview_move_path', 'query_area_targets', 'roll_dice']);
    await agent.prompt('验证写入入口');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
});

test('范围查询与掷骰可在同一次模型回复中成功执行', async () => {
    const { encounter, agent, events } = fixture([[
        {
            type: 'toolCall', id: 'area', name: 'query_area_targets',
            arguments: { actorId: 'unit_1', targeting: { mode: 'self', radius: 1 } },
        },
        { type: 'toolCall', id: 'dice', name: 'roll_dice', arguments: { count: 1, sides: 6 } },
    ]]);
    const before = JSON.stringify(encounter.world);
    await agent.prompt('查询范围目标并掷骰');
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.deepEqual(ends.map(event => [event.toolCallId, event.isError]), [['area', false], ['dice', false]]);
    assert.equal(JSON.stringify(encounter.world), before);
});

test('operation 内跨阶段写入整组回滚，跨 operation 可连续推进并停在玩家输入点', async () => {
    const { encounter, agent, events } = fixture([
        [operation('bad-stage', [
            { tool: 'start_battle', arguments: { turnOrder: ['unit_1'] } }, change('HP', -10),
        ])],
        [operation('start', [{ tool: 'start_battle', arguments: { turnOrder: ['unit_1'] } }]),
        operation('player-start', [{ tool: 'advance_phase', arguments: { toPhase: 'acting' } }]),
        operation('next-stage', [change('HP', -10)])],
    ]);
    const originalHook = agent.beforeToolCall;
    assert.equal(await new BattleSession(encounter, agent).step(), true);
    assert.equal(encounter.world.battleState.phase, 'acting');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
    assert.equal(agent.beforeToolCall, originalHook);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.equal(ends[0]!.result.details.status, 'rolled_back');
    assert.equal(ends[0]!.result.details.failedOperation.failedCall.index, 2);
    assert.equal(ends[1]!.result.details.status, 'committed');
    assert.equal(ends[2]!.result.details.status, 'committed');
    assert.equal(ends[3]!.durationMs, undefined);
});

test('动态工具预算覆盖 operation 内部调用，超限回滚当前操作并保留此前提交', async () => {
    const { encounter, agent, events } = fixture([[
        operation('prefix', [change('HP', -1)]),
        operation('too-many', Array.from({ length: 80 }, () => change('HP', -0.1))),
        operation('skip', [change('HP', -10)]),
    ]]);
    const originalHook = agent.beforeToolCall;
    await assert.rejects(new BattleSession(encounter, agent).step(), /超过 80/);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 27);
    assert.equal(agent.beforeToolCall, originalHook);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.equal(ends[1]!.result.details.status, 'rolled_back');
    assert.equal(ends[1]!.result.details.failedOperation.failedCall.index, 80);
    assert.equal(ends[2]!.durationMs, undefined);
});

test('一次 execute_operations 数组调用连续完成两个 NPC 的完整回合，到下一玩家前停下且不请求收尾', async () => {
    const advanceOp = (name: string, toPhase: string) => ({
        name,
        calls: [{ tool: 'advance_phase', arguments: { toPhase } }],
    });
    const attackNarration = '哥布林击中了战士，造成 2 点伤害。';
    const { encounter, agent, events, requests } = fixture([[
        batchOperation('npc-round', [
            advanceOp('mage-end', 'turn_start'),
            advanceOp('bruiser-start', 'acting'),
            { name: 'goblin-attack', narration: attackNarration, calls: [change('HP', -2)] },
            advanceOp('bruiser-acting-end', 'turn_end'),
            advanceOp('bruiser-end', 'turn_start'),
            advanceOp('archer-start', 'acting'),
            advanceOp('archer-acting-end', 'turn_end'),
            advanceOp('archer-end', 'turn_start'),
            advanceOp('warrior-start', 'acting'),
            { name: 'forbidden-player-action', calls: [change('HP', -10)] },
        ]),
    ]]);
    const world = encounter.world;
    new BattleFlow(world).startBattle(encounter.turnOrder);
    world.battleState.turnIndex = 1;
    world.battleState.phase = 'turn_end';
    const previousFinish = agent.finishTurn;
    const session = new BattleSession(encounter, agent);
    assert.equal(await session.step(), true);
    assert.equal(requests(), 1, '不应为逐阶段调度或最终收尾增加模型请求');
    assert.equal(events.filter(event => event.type === 'agent_start').length, 1);
    assert.equal(world.battleState.round, 2);
    assert.equal(world.battleState.phase, 'acting');
    assert.equal(new BattleFlow(world).currentUnitId, 'unit_1');
    assert.equal(session.needsPlayerInput, true);
    assert.equal(world.units[0]!.resources.HP!.current, 26);
    assert.equal(agent.finishTurn, previousFinish);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.equal(ends.length, 1);
    assert.equal(ends[0]!.result.details.status, 'partial');
    assert.equal(ends[0]!.result.details.committedOperations.length, 9);
    assert.equal(ends[0]!.result.details.committedOperations[2].narration, attackNarration);
    assert.equal(ends[0]!.result.details.failedOperation.name, 'forbidden-player-action');
});

test('自动段跳过倒下玩家，战斗结束后也不继续执行或请求收尾', async () => {
    const { encounter, agent, events, requests } = fixture([[
        operation('downed-player-skip', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_end' } }]),
        operation('next-unit', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_start' } }]),
        operation('finish', [{ tool: 'finish_battle', arguments: { reason: '离线验证结束' } }]),
        operation('after-finish', [change('HP', 5)]),
    ]]);
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    encounter.world.battleState.phase = 'acting';
    encounter.world.units[0]!.resources.HP!.current = 0;
    const session = new BattleSession(encounter, agent);
    assert.equal(session.needsPlayerInput, false);
    await session.step();
    assert.equal(encounter.world.battleState.phase, 'finished');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 0);
    assert.equal(requests(), 1);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.equal(ends[0]!.result.details.status, 'committed');
    assert.equal(ends.at(-1)!.durationMs, undefined);
});

test('玩家一条消息授权战士和法师，声明与全部连续操作同回复完成，在下一轮玩家前停下', async () => {
    const playerInput = '战士结束回合，法师用火焰术攻击打手，然后结束回合';
    const advance = (id: string, toPhase: string) => operation(id, [
        { tool: 'advance_phase', arguments: { toPhase } },
    ]);
    const declaration: ToolCall = { type: 'toolCall', id: 'plan', name: 'declare_player_actions', arguments: {
        actions: [
            { unitId: 'unit_1', instruction: '战士结束回合' },
            { unitId: 'unit_2', instruction: '法师用火焰术攻击打手，然后结束回合' },
        ],
    } };
    const { encounter, agent, events, requests } = fixture([[
        declaration,
        advance('warrior-end', 'turn_end'), advance('next-mage', 'turn_start'),
        operation('mage-start', [
            { tool: 'apply_changes', arguments: { reason: '恢复动作', resourceChanges: [{ unitId: 'unit_2', resource: 'ACTION', delta: 1 }] } },
            { tool: 'advance_phase', arguments: { toPhase: 'acting' } },
        ]),
        operation('mage-fire', [{ tool: 'apply_changes', arguments: { reason: '已确定的火焰伤害', resourceChanges: [
            { unitId: 'unit_2', resource: 'ACTION', delta: -1, allowPartial: false },
            { unitId: 'unit_2', resource: 'MP', delta: -3, allowPartial: false },
            { unitId: 'unit_3', resource: 'HP', delta: -6 },
        ] } }]),
        advance('mage-end', 'turn_end'), advance('next-bruiser', 'turn_start'),
        advance('bruiser-start', 'acting'), advance('bruiser-end', 'turn_end'), advance('next-archer', 'turn_start'),
        advance('archer-start', 'acting'), advance('archer-end', 'turn_end'), advance('next-warrior', 'turn_start'),
        advance('warrior-start', 'acting'), operation('unrequested-next-round', [change('HP', -10)]),
    ]]);
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    encounter.world.battleState.phase = 'acting';
    const session = new BattleSession(encounter, agent);
    const originalTools = agent.state.tools;
    await session.step(playerInput);
    assert.equal(requests(), 1, '声明不应要求额外模型往返');
    assert.equal(encounter.world.units[1]!.resources.MP!.current, 7);
    assert.equal(encounter.world.units[2]!.resources.HP!.current, 14);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
    assert.equal(encounter.world.battleState.round, 2);
    assert.equal(new BattleFlow(encounter.world).currentUnitId, 'unit_1');
    assert.equal(session.needsPlayerInput, true);
    assert.equal(agent.state.tools, originalTools);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.ok(ends.slice(0, -1).every(event => !event.isError));
    assert.equal(ends.at(-1)!.durationMs, undefined);
});

test('同一请求内延迟玩家、完成 NPC 回合后，在该玩家本轮的输入点停下', async () => {
    const advance = (id: string, toPhase: string) => operation(id, [
        { tool: 'advance_phase', arguments: { toPhase } },
    ]);
    const { encounter, agent, events, requests } = fixture([[
        operation('delay-player', [{ tool: 'delay_turn', arguments: {} }]),
        advance('npc-start', 'acting'), advance('npc-end', 'turn_end'), advance('next-player', 'turn_start'),
        advance('player-start', 'acting'), operation('unrequested-attack', [change('ACTION', -1)]),
    ], [
        operation('requested-attack', [change('ACTION', -1)]),
    ]]);
    encounter.playerUnitIds = ['unit_1'];
    const { world } = encounter;
    const flow = new BattleFlow(world);
    flow.startBattle(['unit_1', 'unit_3']);
    flow.advancePhase('acting');
    const session = new BattleSession(encounter, agent);
    await session.step('战士选择延迟行动');
    assert.equal(requests(), 1);
    assert.equal(flow.currentUnitId, 'unit_1');
    assert.equal(world.battleState.round, 1);
    assert.equal(world.battleState.phase, 'acting');
    assert.equal(session.needsPlayerInput, true);
    assert.equal(world.units[0]!.resources.ACTION!.current, 1);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.ok(ends.slice(0, -1).every(event => !event.isError));
    assert.equal(ends.at(-1)?.toolCallId, 'unrequested-attack');
    assert.equal(ends.at(-1)?.durationMs, undefined);
    await assert.rejects(session.step(), /需要玩家输入/);
    await session.step('战士现在攻击');
    assert.equal(world.units[0]!.resources.ACTION!.current, 0);
});

test('重排当前角色下标后仍允许在同一 operation 内进行本阶段结算', async () => {
    const turnOrder = ['unit_2', 'unit_1', 'unit_3', 'unit_4'];
    const { encounter, agent } = fixture([[
        operation('reorder-and-act', [{ tool: 'set_turn_order', arguments: { turnOrder } }, change('ACTION', -1)]),
    ]]);
    const { world } = encounter;
    const flow = new BattleFlow(world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const session = new BattleSession(encounter, agent);
    assert.equal(await session.step('战士调整顺位后行动'), false);
    assert.deepEqual(world.battleState.turnOrder, turnOrder);
    assert.equal(flow.currentUnitId, 'unit_1');
    assert.equal(world.battleState.turnIndex, 1);
    assert.equal(world.units[0]!.resources.ACTION!.current, 0);
});

test('只结束当前角色时仍停在法师输入点，不默认授权后续玩家', async () => {
    const { encounter, agent, requests } = fixture([[
        operation('end-warrior', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_end' } }]),
        operation('next-mage', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_start' } }]),
        operation('mage-start', [{ tool: 'advance_phase', arguments: { toPhase: 'acting' } }]),
        operation('unrequested-attack', [change('HP', -10)]),
    ]]);
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    encounter.world.battleState.phase = 'acting';
    const session = new BattleSession(encounter, agent);
    await session.step('结束回合');
    assert.equal(new BattleFlow(encounter.world).currentUnitId, 'unit_2');
    assert.equal(session.needsPlayerInput, true);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
    assert.equal(requests(), 1);
});

test('操作失败后修正时保留本条消息的玩家计划，不必重新声明，下一段自动回合拒绝沿用计划', async () => {
    const playerInput = '战士结束回合，法师用火焰术攻击打手';
    const declaration: ToolCall = { type: 'toolCall', id: 'plan', name: 'declare_player_actions', arguments: {
        actions: [{ unitId: 'unit_2', instruction: '法师用火焰术攻击打手' }],
    } };
    const { encounter, agent, events } = fixture([
        [declaration, operation('bad-boundary', [
            { tool: 'advance_phase', arguments: { toPhase: 'turn_end' } },
            { tool: 'advance_phase', arguments: { toPhase: 'turn_start' } },
        ])],
        [operation('warrior-end', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_end' } }]),
        operation('next-mage', [{ tool: 'advance_phase', arguments: { toPhase: 'turn_start' } }]),
        operation('mage-start', [{ tool: 'advance_phase', arguments: { toPhase: 'acting' } }]),
        operation('mage-action', [{ tool: 'apply_changes', arguments: {
            reason: '验证后续玩家写入已放行', resourceChanges: [{ unitId: 'unit_2', resource: 'MP', delta: -3 }],
        } }])],
        [],
        [{ ...declaration, id: 'stale-plan' }],
    ]);
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    encounter.world.battleState.phase = 'acting';
    const session = new BattleSession(encounter, agent);
    const originalTools = agent.state.tools;
    await session.step(playerInput);
    assert.equal(encounter.world.units[1]!.resources.MP!.current, 7);
    assert.equal(new BattleFlow(encounter.world).currentUnitId, 'unit_2');
    assert.equal(session.needsPlayerInput, true, '没有结束法师回合，仍等待其后续消息');
    session.setUnitAutoControl('unit_2', true);
    await session.step();
    assert.equal(agent.state.tools, originalTools);
    const rejected = agent.state.messages.findLast(message => message.role === 'toolResult' && message.toolCallId === 'stale-plan');
    assert.ok(rejected?.role === 'toolResult' && rejected.isError);
    assert.match(JSON.stringify(rejected.content), /当前阶段没有可登记指令的玩家计划/);
    const ends = events.filter(event => event.type === 'tool_execution_end');
    assert.equal(ends.filter(event => event.toolName === 'declare_player_actions' && !event.isError).length, 1);
    assert.equal(ends.find(event => event.toolCallId === 'bad-boundary')!.result.details.status, 'rolled_back');
    assert.equal(ends.find(event => event.toolCallId === 'mage-action')!.result.details.status, 'committed');
});

test('一次掷骰得到命中和伤害，后续回复读取结果后才提交攻击', async context => {
    context.mock.method(Math, 'random', () => 0.75);
    const { encounter, agent, events } = fixture([
        [{ type: 'toolCall', id: 'attack-rolls', name: 'roll_dice', arguments: { groups: [
            { id: 'hit', count: 1, sides: 20, modifier: 4 },
            { id: 'damage', count: 1, sides: 8, modifier: 2 },
        ] } }],
        messages => {
            const result = messages.findLast(message => message.role === 'toolResult' && message.toolCallId === 'attack-rolls');
            assert.ok(result?.role === 'toolResult' && !result.isError);
            const content = result.content[0];
            assert.ok(content?.type === 'text');
            const [hit, damage] = JSON.parse(content.text).groups;
            assert.equal(hit.total, 20);
            assert.equal(damage.total, 9);
            assert.equal(encounter.world.units[2]!.resources.HP!.current, 20);
            return [operation('resolve-attack', [{ tool: 'apply_changes', arguments: {
                reason: '长剑命中', resourceChanges: [
                    { unitId: 'unit_1', resource: 'ACTION', delta: -1, allowPartial: false },
                    { unitId: 'unit_3', resource: 'HP', delta: -damage.total },
                ],
            } }])];
        },
    ]);
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    encounter.world.battleState.phase = 'acting';
    const warrior = encounter.world.units[0]!;
    warrior.gridPosition.x = 4;
    warrior.resources.ACTION!.current = 1;
    const session = new BattleSession(encounter, agent);
    await session.step('用长剑攻击相邻的哥布林打手');
    assert.equal(encounter.world.units[0]!.resources.ACTION!.current, 0);
    assert.equal(encounter.world.units[2]!.resources.HP!.current, 11);
    assert.equal(session.needsPlayerInput, true);
    assert.deepEqual(events.filter(event => event.type === 'tool_execution_end').map(event => event.toolCallId),
        ['attack-rolls', 'resolve-attack']);
});

test('工具参数末尾多打或漏打闭合括号、多余尾逗号可无损修复，真正截断的损坏 JSON 仍严格拒绝', async () => {
    const extraBraceJson = JSON.stringify({
        operations: [{
            name: 'unit_1 行动',
            narration: '[[unit_1]] 受伤。',
            calls: [change('HP', -2)],
        }],
    }) + '}';
    const missingBraceJson = JSON.stringify({
        operations: [{
            name: 'unit_1 再受伤',
            calls: [change('HP', -3)],
        }],
    }).slice(0, -1);
    const trailingCommaJson = '{"operations":[{"name":"去尾逗号","calls":[{"tool":"apply_changes","arguments":{"reason":"验证","resourceChanges":[{"unitId":"unit_1","resource":"HP","delta":-1,}],},}],},]}';
    const brokenTruncatedJson = '{"operations":[{"name":"截断","calls":[{"tool":"apply_changes","arguments":{"reason":"未闭合';

    const malformedCall = (id: string, rawJson: string): ToolCall => ({
        type: 'toolCall',
        id,
        name: 'execute_operations',
        arguments: {} as ToolCall['arguments'],
        argumentsError: `Unexpected token\n\nReceived arguments:\n${rawJson}`,
    });

    // 1. 三类无损尾部笔误均自动修复并在同一回复中顺利连续提交
    const { encounter, agent, events } = fixture([[
        malformedCall('extra-brace', extraBraceJson),
        malformedCall('missing-brace', missingBraceJson),
        malformedCall('trailing-comma', trailingCommaJson),
    ]]);
    await agent.prompt('验证无损尾部修复');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 22);
    const repairEnds = events.filter(event => event.type === 'tool_execution_end');
    assert.deepEqual(repairEnds.map(event => event.toolCallId), ['extra-brace', 'missing-brace', 'trailing-comma']);
    assert.ok(repairEnds.every(event => !event.isError && event.result.details.status === 'committed'));

    // 2. 真正损坏/截断的 JSON 不猜测补全，原样拒绝并跳过后续调用
    const brokenCase = fixture([[
        malformedCall('broken', brokenTruncatedJson),
        operation('after-broken', [change('HP', -10)]),
    ]]);
    await brokenCase.agent.prompt('验证损坏 JSON 仍拒绝');
    assert.equal(brokenCase.encounter.world.units[0]!.resources.HP!.current, 28);
    const brokenEnds = brokenCase.events.filter(event => event.type === 'tool_execution_end');
    assert.equal(brokenEnds[0]!.isError, true);
    assert.equal(brokenEnds[1]!.durationMs, undefined);
    assert.match(JSON.stringify(brokenEnds[1]!.result), /已跳过/);
});
