import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, createModels } from '@earendil-works/pi-ai';
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { attachOperationScheduling } from '../Agent/attachOperationScheduling.js';
import { createBattleTools } from '../Agent/tools/createBattleTools.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import {
    createAgentActivityForwarder,
    deriveNarrationTone,
    deriveOperationActorId,
    extractClosedJsonStringField,
    formatToolLabel,
    summarizeToolResult,
} from './battleActivity.js';
import type { BattleStreamEvent } from './battleActivity.js';
import { BattlePageSession } from './battlePageSession.js';
import type { BattleViewSnapshot } from './battlePageSession.js';

test('范围目标查询在战斗活动流使用中文标签', () => {
    assert.equal(formatToolLabel('query_area_targets'), '查询范围目标');
});

test('增量 JSON 字段提取只在引号闭合后返回完整字符串，且忽略嵌套字段', () => {
    assert.equal(extractClosedJsonStringField('{"name": "裂骨', 'name'), undefined);
    assert.equal(extractClosedJsonStringField('{"name": "裂骨重斩"', 'name'), '裂骨重斩');
    assert.equal(extractClosedJsonStringField('{"name": "含\\"引号\\"招式", "calls": []', 'name'), '含"引号"招式');
    // calls 数组内部的同名字段不应被提前误提取为顶层 name。
    assert.equal(
        extractClosedJsonStringField('{"calls": [{"tool": "add_buff", "arguments": {"name": "流血"}}], "na', 'name'),
        undefined,
    );
    assert.equal(
        extractClosedJsonStringField('{"calls": [{"tool": "add_buff", "arguments": {"name": "流血"}}], "name": "最终名称"', 'name'),
        '最终名称',
    );
});

test('战报色调与行动者按真实世界变更确定性推导', () => {
    assert.equal(deriveNarrationTone(
        [{ unitId: 'unit_3', resource: 'HP', delta: -12, before: 10, current: 0, max: 20 }],
        [],
        [],
    ), 'death');
    assert.equal(deriveNarrationTone(
        [
            { unitId: 'unit_2', resource: 'REACTION', delta: -1, before: 1, current: 0, max: 1 },
            { unitId: 'unit_3', resource: 'HP', delta: -5, before: 15, current: 10, max: 20 },
        ],
        [],
        [],
    ), 'react');
    assert.equal(deriveNarrationTone(
        [{ unitId: 'unit_1', resource: 'HP', delta: 6, before: 8, current: 14, max: 20 }],
        [],
        [],
    ), 'heal');
    assert.equal(deriveNarrationTone(
        [{ unitId: 'unit_1', resource: 'ACTION', delta: -1, before: 1, current: 0, max: 1 }],
        [],
        [],
    ), 'miss');
    assert.equal(deriveOperationActorId(
        'unit_1',
        [{ unitId: 'unit_2', resource: 'REACTION', delta: -1, before: 1, current: 0, max: 1 }],
        [],
    ), 'unit_2');
    for (const [before, current] of [[0, 4], [4, 0]] as const) {
        assert.equal(deriveNarrationTone([
            { unitId: 'unit_1', resource: 'ACTION', delta: -1, before: 1, current: 0, max: 1 },
            { unitId: 'unit_1', resource: 'SHIELD', delta: current - before, before, current, max: 4 },
            { unitId: 'unit_1', resource: 'rage', delta: 1, before: 0, current: 1, max: 4 },
        ], [], []), 'normal');
    }
});

test('BattlePageSession 实时发布思考流、增量操作名、结构化演出包与最终同步事件', async () => {
    const encounter = createTestEncounter();
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    let turn = 0;
    const agent = attachOperationScheduling(new Agent({
        initialState: { model, systemPrompt: '实时流测试', tools: createBattleTools(encounter.world) },
        streamFn: () => {
            const stream = createAssistantMessageEventStream();
            turn += 1;
            const baseMessage: AssistantMessage = {
                role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                stopReason: turn <= 2 ? 'toolUse' : 'stop', content: [],
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            };
            if (turn === 1) {
                const startCall: ToolCall = {
                    type: 'toolCall',
                    id: 'op-start',
                    name: 'execute_operations',
                    arguments: {
                        operations: [{
                            name: '回合开始',
                            calls: [{ tool: 'advance_phase', arguments: { toPhase: 'acting' } }],
                        }],
                    } as unknown as ToolCall['arguments'],
                };
                stream.push({ type: 'done', reason: 'toolUse', message: { ...baseMessage, content: [startCall] } });
                return stream;
            }
            if (turn === 2) {
                const args = {
                    operations: [{
                        name: '暗影步突袭',
                        narration: '[[unit_1]] 闪现贴近并斩伤 [[unit_3]]。',
                        calls: [
                            { tool: 'move_unit', arguments: { unitId: 'unit_1', x: 4, y: 4, style: 'teleport' } },
                            { tool: 'apply_changes', arguments: { reason: '斩击与护盾', resourceChanges: [
                                { unitId: 'unit_3', resource: 'HP', delta: -8 },
                                { unitId: 'unit_1', resource: 'SHIELD', delta: 5 },
                                { unitId: 'unit_1', resource: 'rage', delta: 2, createIfMissing: { name: '怒气' } },
                            ] } },
                            { tool: 'add_buff', arguments: { unitId: 'unit_3', name: '流血', description: '持续流血', remainingRounds: 2 } },
                        ],
                    }],
                };
                const toolCall: ToolCall = {
                    type: 'toolCall',
                    id: 'op-stream-1',
                    name: 'execute_operations',
                    arguments: args as unknown as ToolCall['arguments'],
                };
                const partialThinking: AssistantMessage = { ...baseMessage, content: [{ type: 'thinking', thinking: '' }] };
                stream.push({ type: 'start', partial: partialThinking });
                stream.push({ type: 'thinking_start', contentIndex: 0, partial: partialThinking });
                stream.push({ type: 'thinking_delta', contentIndex: 0, delta: '先闪现贴近目标', partial: partialThinking });
                stream.push({ type: 'thinking_end', contentIndex: 0, content: '先闪现贴近目标', partial: partialThinking });

                const partialTool: AssistantMessage = {
                    ...baseMessage,
                    content: [
                        { type: 'thinking', thinking: '先闪现贴近目标' },
                        { type: 'toolCall', id: 'op-stream-1', name: 'execute_operations', arguments: {} },
                    ],
                };
                stream.push({ type: 'toolcall_start', contentIndex: 1, partial: partialTool });
                // 分段吐出 operations[0].name，第一段未闭合不应发出 tool_plan，第二段闭合立刻发出完整名称。
                stream.push({ type: 'toolcall_delta', contentIndex: 1, delta: '{"operations":[{"name":"暗影', partial: partialTool });
                stream.push({ type: 'toolcall_delta', contentIndex: 1, delta: '步突袭","calls":[]}]}', partial: partialTool });
                stream.push({ type: 'toolcall_end', contentIndex: 1, toolCall, partial: partialTool });
                stream.push({
                    type: 'done',
                    reason: 'toolUse',
                    message: { ...baseMessage, content: [{ type: 'thinking', thinking: '先闪现贴近目标' }, toolCall] },
                });
            } else {
                stream.push({ type: 'done', reason: 'stop', message: baseMessage });
            }
            return stream;
        },
    }));

    const session = new BattlePageSession(encounter, { agent });
    await session.start();
    const received: BattleStreamEvent<BattleViewSnapshot>[] = [];
    session.subscribe(event => received.push(event));

    await session.act(session.view.revision, { kind: 'move', x: 4, y: 4 });

    assert.equal(received[0]?.type, 'activity_start');
    assert.deepEqual(
        received.filter(event => event.type === 'thinking_delta').map(event => event.delta),
        ['先闪现贴近目标'],
    );
    const plans = received.filter(event => event.type === 'tool_plan');
    assert.deepEqual(plans.map(plan => plan.label), ['暗影步突袭']);

    const committed = received.find(event => event.type === 'operation_committed');
    assert.ok(committed);
    assert.equal(committed.name, '暗影步突袭');
    assert.equal(committed.actorId, 'unit_1');
    assert.deepEqual(committed.movements, [
        { unitId: 'unit_1', from: { x: 3, y: 4 }, to: { x: 4, y: 4 }, style: 'teleport' },
    ]);
    assert.deepEqual(committed.resourceDeltas, [
        { unitId: 'unit_1', resource: 'SHIELD', delta: 5, before: 0, current: 5, max: 5 },
        { unitId: 'unit_1', resource: 'rage', delta: 2, before: 0, current: 2, max: 2 },
        { unitId: 'unit_3', resource: 'HP', delta: -8, before: 20, current: 12, max: 20 },
    ]);
    assert.deepEqual(committed.snapshot.units[0]?.resources.SHIELD, { name: '护盾', current: 5, max: 5 });
    assert.deepEqual(committed.buffChanges, [
        { unitId: 'unit_3', kind: 'add', name: '流血' },
    ]);
    assert.deepEqual(committed.narration, {
        text: '[[unit_1]] 闪现贴近并斩伤 [[unit_3]]。',
        actorId: 'unit_1',
        tone: 'dmg',
        round: 1,
    });
    assert.equal(committed.snapshot.busy, true);

    assert.equal(received.at(-2)?.type, 'activity_end');
    assert.equal(received.at(-1)?.type, 'battle_sync');
});

test('决策工具活动展示路径消耗或受阻原因、公开台词前 60 字及裁判结果', () => {
    assert.equal(formatToolLabel('preview_move_path'), '预查移动路径');
    assert.equal(formatToolLabel('speak'), '角色发言');
    assert.equal(formatToolLabel('issue_command'), '下达战术指令');
    const summary = (name: string, details: object) => summarizeToolResult(name, { details }, false);
    assert.equal(summary('preview_move_path', { reachable: true, moveCost: 4 }), '可达，消耗 4 MOVE');
    assert.equal(summary('preview_move_path', { reachable: false, blockedReason: '障碍' }), '不可达：障碍');
    assert.equal(summary('speak', { speech: { text: '🐉'.repeat(61) } }), '🐉'.repeat(60));
    assert.equal(summary('issue_command', { ok: true }), '指令已执行');
    assert.equal(summary('issue_command', { ok: false, error: '距离不足' }), '裁判拒绝：距离不足');
});

test('助手工具事件保留独立 scope 与战斗标识', () => {
    const events: BattleStreamEvent[] = [];
    const forward = createAgentActivityForwarder('assistant', event => events.push(event), 'battle-1');
    forward({
        type: 'tool_execution_start', toolCallId: 'a1', toolName: 'issue_god_command', args: {},
    });
    assert.deepEqual(events, [{ type: 'tool_start', scope: 'assistant', battleId: 'battle-1',
        toolCallId: 'a1', toolName: 'issue_god_command', label: '执行上帝指令' }]);
    const partial: AssistantMessage = { role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline',
        stopReason: 'stop', timestamp: 0, content: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
            totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    for (const type of ['thinking_delta', 'text_delta'] as const) {
        forward({ type: 'message_update', message: partial,
            assistantMessageEvent: { type, contentIndex: 0, delta: '当前局势', partial } });
        assert.deepEqual(events.at(-1), { type, scope: 'assistant', battleId: 'battle-1', delta: '当前局势' });
    }
});

test('submit_encounter 流式大 JSON 提取标题后不再重复发送或扫描后续分片', () => {
    const events: BattleStreamEvent[] = [];
    const forward = createAgentActivityForwarder('setup', event => events.push(event));
    const toolCall: ToolCall = { type: 'toolCall', id: 'setup-1', name: 'submit_encounter', arguments: { title: '酒馆巷战' } };
    const partial: AssistantMessage = {
        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline',
        stopReason: 'toolUse', timestamp: 0, content: [toolCall],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    forward({ type: 'message_update', message: partial,
        assistantMessageEvent: { type: 'toolcall_start', contentIndex: 0, partial } });
    for (const delta of ['{"map":{"width":12},', '"ti', 'tle":"酒馆', '巷战",', '"units":[{"name":"守卫"}]}']) {
        forward({ type: 'message_update', message: partial,
            assistantMessageEvent: { type: 'toolcall_delta', contentIndex: 0, delta, partial } });
    }
    forward({ type: 'message_update', message: partial,
        assistantMessageEvent: { type: 'toolcall_end', contentIndex: 0, toolCall, partial } });
    const plans = events.filter(event => event.type === 'tool_plan');
    assert.deepEqual(plans.map(plan => plan.label), ['生成战场：酒馆巷战']);
});
