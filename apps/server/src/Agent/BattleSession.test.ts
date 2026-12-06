import assert from 'node:assert/strict';
import test from 'node:test';
import type { BeforeToolCallContext } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { ExecuteOperationsTool } from './tools/ExecuteOperationsTool.js';
import { BattleSession } from './BattleSession.js';
import type { BattleAgent } from './BattleSession.js';

function scriptedAgent(encounter: Encounter, script: (call: (name: string, params: unknown) => Promise<boolean>, input: string) => Promise<void>): BattleAgent {
    const tools = createBattleTools(encounter.world);
    const agent: BattleAgent = {
        state: {}, toolExecution: 'parallel',
        async prompt(input) { await script(call, input); },
        abort() {},
    };
    async function call(name: string, params: unknown): Promise<boolean> {
        const isWriteTool = !['get_battle_state', 'get_units', 'roll_dice'].includes(name);
        const tool = tools.find(candidate => candidate.name === (isWriteTool ? 'execute_operations' : name));
        assert.ok(tool, name);
        const scheduledToolArgs = isWriteTool
            ? { operations: [{ name: '离线操作', calls: [{ tool: name, arguments: params }] }] }
            : params;
        const context = { toolCall: { type: 'toolCall', id: 'offline', name: tool.name, arguments: scheduledToolArgs }, args: scheduledToolArgs } as BeforeToolCallContext;
        const decision = await agent.beforeToolCall?.(context);
        if (decision?.block) return false;
        if (tool instanceof ExecuteOperationsTool) {
            tool.beforeOperation = async (operationIndex, opName, signal) => {
                const boundaryCall = { type: 'toolCall' as const, id: `offline/${operationIndex}`, name: tool.name, arguments: { name: opName } };
                const boundaryContext = { ...context, toolCall: boundaryCall, args: boundaryCall.arguments, operationBoundary: 'operation_start' as const };
                const boundaryDecision = await agent.beforeToolCall?.(boundaryContext, signal);
                if (boundaryDecision?.block) throw new Error(boundaryDecision.reason);
            };
            tool.beforeCall = async (toolCall, args, signal) => {
                const nestedContext = { ...context, toolCall, args, operationCallId: context.toolCall.id };
                const nestedDecision = await agent.beforeToolCall?.(nestedContext, signal);
                if (nestedDecision?.block) throw new Error(nestedDecision.reason);
            };
        }
        const result = await tool.execute('offline', scheduledToolArgs);
        return result.isError !== true;
    }
    return agent;
}

test('四人场景具备双方控制权、独立技能和资源，格子只有 height', () => {
    const first = createTestEncounter();
    const second = createTestEncounter();
    assert.equal(first.world.units.length, 4);
    assert.deepEqual(first.world.units.map(unit => unit.stats.armorClass), [16, 12, 13, 13]);
    for (const unit of first.world.units) {
        assert.equal(unit.stats.speedCells, 4);
        assert.equal(unit.resources.MOVE?.max, unit.stats.speedCells);
    }
    assert.equal(first.playerUnitIds.length, 2);
    assert.equal(new Set(first.turnOrder).size, 4);
    assert.deepEqual(first.turnOrder, ['unit_1', 'unit_2', 'unit_3', 'unit_4']);
    assert.equal(first.world.units.filter(unit => unit.teamId === 'goblins').length, 2);
    const ids = first.world.units.flatMap(unit => [unit.id, ...unit.skills.map(skill => skill.id)]);
    assert.equal(new Set(ids).size, ids.length);
    for (const row of first.world.battleMap.grids) for (const grid of row) assert.deepEqual(Object.keys(grid), ['height']);
    assert.equal(first.world.battleMap.grids[2]![8]!.height, 1);
    first.world.units[0]!.resources.HP!.current = 0;
    assert.equal(second.world.units[0]!.resources.HP!.current, 28);
});

test('调度等待玩家指令，玩家可分条行动，四个角色完成后进入第二轮', async () => {
    const encounter = createTestEncounter();
    const world = encounter.world;
    const flow = new BattleFlow(world);
    const agent = scriptedAgent(encounter, async (call, input) => {
        const phase = world.battleState.phase;
        if (phase === 'preparing') { await call('start_battle', { turnOrder: encounter.turnOrder }); return; }
        if (phase === 'acting' && input.includes('只攻击')) {
            await call('apply_changes', { reason: '离线攻击', resourceChanges: [
                { unitId: flow.currentUnitId, resource: 'ACTION', delta: -1 },
                { unitId: 'unit_3', resource: 'HP', delta: -5 },
            ] });
            return;
        }
        if (phase === 'turn_start') {
            const currentUnit = world.units.find(candidate => candidate.id === flow.currentUnitId)!;
            await call('apply_changes', { reason: '恢复行动资源', resourceChanges: [
                { unitId: currentUnit.id, resource: 'MOVE', delta: 4 - currentUnit.resources.MOVE!.current },
                { unitId: currentUnit.id, resource: 'ACTION', delta: 1 - currentUnit.resources.ACTION!.current },
            ] });
        }
        if (phase === 'finished') return;
        const nextPhase = { turn_start: 'acting', acting: 'turn_end', turn_end: 'turn_start' } as const;
        await call('advance_phase', { toPhase: nextPhase[phase] });
    });
    const session = new BattleSession(encounter, agent);
    assert.equal(agent.toolExecution, 'sequential');
    await session.step();
    await session.step();
    assert.equal(session.needsPlayerInput, true);
    await assert.rejects(session.step(), /需要玩家输入/);
    assert.equal(await session.step('只攻击，不结束回合'), false);
    assert.equal(world.units[0]!.resources.ACTION!.current, 0);
    assert.equal(world.units[2]!.resources.HP!.current, 15);
    assert.equal(await session.step('结束回合'), true);
    assert.equal(session.needsPlayerInput, false);
    await assert.rejects(session.step('替敌人行动'), /不接受/);
    const actingUnitIds = ['unit_1'];
    while (world.battleState.round === 1) {
        if (world.battleState.phase === 'acting') actingUnitIds.push(flow.currentUnitId!);
        await session.step(session.needsPlayerInput ? '结束回合' : undefined);
    }
    assert.deepEqual(actingUnitIds, encounter.turnOrder);
    assert.equal(world.battleState.round, 2);
    assert.equal(flow.currentUnitId, 'unit_1');
});

test('玩家角色独立切换托管，关闭后恢复玩家输入', () => {
    const encounter = createTestEncounter();
    const [warriorId, mageId] = encounter.playerUnitIds;
    assert.ok(warriorId && mageId);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const agent = scriptedAgent(encounter, async () => {});
    const session = new BattleSession(encounter, agent);

    assert.equal(session.needsPlayerInput, true);
    assert.equal(session.setUnitAutoControl(warriorId, true), true);
    assert.equal(session.setUnitAutoControl(warriorId, true), false);
    assert.equal(session.needsPlayerInput, false);
    session.getAiControlledPlayerUnitIds().push(mageId);
    assert.deepEqual(session.getAiControlledPlayerUnitIds(), [warriorId]);
    assert.equal(session.setUnitAutoControl(warriorId, false), true);
    assert.equal(session.needsPlayerInput, true);
    assert.equal(session.setUnitAutoControl(warriorId, false), false);

    session.setUnitAutoControl(warriorId, true);
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    flow.advancePhase('acting');
    assert.equal(flow.currentUnitId, mageId);
    assert.equal(session.needsPlayerInput, true);
    assert.throws(() => session.setUnitAutoControl('unit_3', true), RangeError);
    assert.throws(() => session.setUnitAutoControl('unknown', false), RangeError);
    assert.deepEqual(session.getAiControlledPlayerUnitIds(), [warriorId]);
});

test('玩家输入按战棋操作指令构造，只读查询时不修改资源和当前回合', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const before = JSON.stringify(encounter.world);
    const agent = scriptedAgent(encounter, async (call, input) => {
        assert.match(input, /玩家的战棋操作指令/);
        assert.match(input, /未要求结束回合时不擅自结束/);
        await call('get_units', { ids: ['unit_1'], sections: ['skills'] });
    });
    const session = new BattleSession(encounter, agent);
    assert.equal(await session.step('我现在能攻击他吗？'), false);
    assert.equal(JSON.stringify(encounter.world), before);
    assert.equal(session.needsPlayerInput, true);
});

test('到达玩家输入点后，后续工具不能替该玩家行动', async () => {
    const encounter = createTestEncounter();
    let blocked = false;
    const agent = scriptedAgent(encounter, async call => {
        await call('start_battle', { turnOrder: encounter.turnOrder });
        await call('advance_phase', { toPhase: 'acting' });
        blocked = !(await call('apply_changes', { reason: '越界修改', resourceChanges: [{ unitId: 'unit_1', resource: 'HP', delta: -10 }] }));
    });
    await new BattleSession(encounter, agent).step();
    assert.equal(blocked, true);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
    assert.equal(encounter.world.battleState.phase, 'acting');
    assert.equal(agent.beforeToolCall, undefined);
});

test('工具超预算时停止并还原 Hook，不重复调用模型', async () => {
    const encounter = createTestEncounter();
    let prompts = 0;
    const agent = scriptedAgent(encounter, async call => {
        prompts += 1;
        for (let index = 0; index < 81; index += 1) await call('get_battle_state', {});
    });
    await assert.rejects(new BattleSession(encounter, agent).step(), /超过 80/);
    assert.equal(prompts, 1);
    assert.equal(agent.beforeToolCall, undefined);
    assert.equal(encounter.world.battleState.phase, 'preparing');
});

test('请求中断保留已写入资源，不自动重放，倒下玩家角色不等待输入', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    let prompts = 0;
    const agent = scriptedAgent(encounter, async call => {
        prompts += 1;
        await call('apply_changes', { reason: '部分完成', resourceChanges: [{ unitId: 'unit_1', resource: 'HP', delta: -3 }] });
        throw new Error('模拟连接中断');
    });
    const session = new BattleSession(encounter, agent);
    await assert.rejects(session.step('执行行动'), /连接中断/);
    assert.equal(prompts, 1);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 25);
    assert.equal(agent.beforeToolCall, undefined);
    encounter.world.units[0]!.resources.HP!.current = 0;
    assert.equal(session.needsPlayerInput, false);
});

test('请求超时会取消 Agent 并清理 Hook', async () => {
    let release: (() => void) | undefined;
    let aborted = false;
    const agent: BattleAgent = {
        state: {}, toolExecution: 'parallel',
        async prompt() { await new Promise<void>(resolve => { release = resolve; }); },
        abort() { aborted = true; release?.(); },
    };
    await assert.rejects(new BattleSession(createTestEncounter(), agent, 5).step(), /超时/);
    assert.equal(aborted, true);
    assert.equal(agent.beforeToolCall, undefined);
});

test('Agent 可通过真实结算和结束工具完成战斗，结束后不再调度行动', async () => {
    const encounter = createTestEncounter();
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    const agent = scriptedAgent(encounter, async call => {
        await call('apply_changes', { reason: '离线结算最终伤害', resourceChanges: [
            { unitId: 'unit_3', resource: 'HP', delta: -20 },
            { unitId: 'unit_4', resource: 'HP', delta: -14 },
        ] });
        await call('finish_battle', { reason: '哥布林全部倒下，冒险者获胜' });
    });
    const session = new BattleSession(encounter, agent);
    assert.equal(await session.step(), true);
    assert.equal(encounter.world.battleState.phase, 'finished');
    assert.equal(new BattleFlow(encounter.world).currentUnitId, null);
    assert.equal(session.needsPlayerInput, false);
    await assert.rejects(session.step(), /战斗已结束/);
});

test('Pi 返回服务错误时保留具体原因供调用方排查', async () => {
    const agent: BattleAgent = {
        state: { errorMessage: '模拟认证失败' }, toolExecution: 'parallel',
        // 模拟 Pi 将服务错误记录在 state 中而不是抛出异常。
        async prompt() {},
        abort() {},
    };
    await assert.rejects(new BattleSession(createTestEncounter(), agent).step(), /模拟认证失败/);
});

test('ask_player 在等待玩家回复期间暂停超时计时，且受单次提问次数上限保护', async () => {
    const encounter = createTestEncounter();
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    let capturedAnswer = '';
    let askToolError: unknown;
    const agent: BattleAgent = {
        state: { tools: createBattleTools(encounter.world) },
        toolExecution: 'sequential',
        async prompt() {
            const askTool = this.state.tools?.find(tool => tool.name === 'ask_player');
            assert.ok(askTool, '配置 onAskPlayer 后应挂载 ask_player 工具');
            const res = await askTool.execute('ask-1', {
                question: '是否发动借机攻击？',
                options: ['发动', '放弃'],
            });
            capturedAnswer = String((res.details as { answer?: string }).answer ?? '');
            // 连续超出 5 次调用保护上限
            for (let i = 0; i < 4; i += 1) {
                await askTool.execute(`ask-more-${i}`, {
                    question: `追问 ${i}`,
                    options: ['A', 'B'],
                });
            }
            try {
                await askTool.execute('ask-overflow', { question: '超限追问', options: ['A', 'B'] });
            } catch (error) {
                askToolError = error;
            }
        },
        abort() {},
    };

    const session = new BattleSession(encounter, agent, {
        timeoutMs: 40,
        async onAskPlayer(request) {
            // 首次等待 70ms（明显超过 40ms），验证等待玩家期间超时计时已暂停。
            if (request.question.includes('借机攻击')) {
                await new Promise(resolve => setTimeout(resolve, 70));
            }
            return { selectedOptions: [request.options[0]!], answer: request.options[0]! };
        },
    });
    await session.step();
    assert.equal(capturedAnswer, '发动');
    assert.match(String(askToolError), /最多调用 5 次 ask_player/);
    const ask = agent.state.tools?.find(tool => tool.name === 'ask_player');
    assert.ok(ask);
    await assert.rejects(ask.execute('idle', { question: '继续？', options: ['是', '否'] }), /没有可处理 ask_player 的请求/);
});

test('反应策略默认为自动，每次步骤提示词均附带最新纯文本策略（含切回自动后）', async () => {
    const encounter = createTestEncounter();
    new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
    const prompts: string[] = [];
    const agent: BattleAgent = {
        state: {},
        toolExecution: 'sequential',
        async prompt(input) { prompts.push(input); },
        abort() {},
    };
    const session = new BattleSession(encounter, agent);
    assert.equal(session.getReactionPolicy('unit_1', '__opportunity_attack__'), 'auto');
    await session.step();
    assert.match(prompts[0] ?? '', /玩家角色当前反应策略/);
    assert.match(prompts[0] ?? '', /战士（unit_1）：借机攻击=自动/);

    assert.equal(session.setReactionPolicy('unit_1', '__opportunity_attack__', 'ask'), true);
    assert.equal(session.setReactionPolicy('unit_1', '__opportunity_attack__', 'ask'), false);
    assert.equal(session.setReactionPolicy('unit_2', '__opportunity_attack__', 'off'), true);
    await session.step();
    assert.match(prompts[1] ?? '', /战士（unit_1）：借机攻击=每次询问/);
    assert.match(prompts[1] ?? '', /法师（unit_2）：借机攻击=关闭/);

    // 全部切回「自动」后仍显式注入，防止模型受历史消息残留影响
    assert.equal(session.setReactionPolicy('unit_1', '__opportunity_attack__', 'auto'), true);
    assert.equal(session.setReactionPolicy('unit_2', '__opportunity_attack__', 'auto'), true);
    await session.step();
    assert.match(prompts[2] ?? '', /战士（unit_1）：借机攻击=自动/);
    assert.match(prompts[2] ?? '', /法师（unit_2）：借机攻击=自动/);

    assert.throws(() => session.setReactionPolicy('unit_3', '__opportunity_attack__', 'ask'), /不属于本场玩家可控角色/);
    assert.throws(() => session.setReactionPolicy('unit_1', 'no_such_reaction', 'ask'), /没有这个反应项/);
});

test('常驻工具在玩家请求、阶段切换及下一次自动请求期间保持同一份列表', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const agent = scriptedAgent(encounter, async () => {});
    agent.state.tools = [];
    const session = new BattleSession(encounter, agent, {
        async onAskPlayer() { return { answer: '是', selectedOptions: ['是'] }; },
    });
    const tools = agent.state.tools;
    assert.deepEqual(tools.map(tool => tool.name), ['declare_player_actions', 'ask_player']);
    const declare = tools[0]!;
    const args = { actions: [{ unitId: 'unit_1', instruction: '结束回合' }] };
    await assert.rejects(declare.execute('idle', args), /没有可登记/);
    agent.prompt = async () => {
        assert.equal(agent.state.tools, tools);
        assert.equal(agent.state.tools[0], declare);
        if (session.needsPlayerInput) {
            await declare.execute('active', args);
            flow.advancePhase('turn_end');
        }
        await assert.rejects(declare.execute('inactive', args), /没有可登记/);
    };
    await session.step('结束回合');
    await session.step();
    assert.equal(agent.state.tools, tools);
});

test('会话快照原地恢复消息、托管和反应策略，重复回档独立于后续修改', () => {
    const encounter = createTestEncounter();
    const agent = scriptedAgent(encounter, async () => {});
    const firstMessage = { content: '初始指令' };
    const messages = [firstMessage];
    agent.state.messages = messages;
    const session = new BattleSession(encounter, agent);
    const reaction = '__opportunity_attack__';
    session.setUnitAutoControl('unit_1', true);
    session.setReactionPolicy('unit_1', reaction, 'ask');
    const snapshot = session.captureSessionState();
    let clears = 0;
    agent.clearAllQueues = () => {
        assert.equal(messages.length, 2);
        clears++;
    };
    for (let i = 0; i < 2; i++) {
        messages.push({ content: '后续指令' });
        session.setUnitAutoControl('unit_1', false);
        session.setUnitAutoControl('unit_2', true);
        session.setReactionPolicy('unit_1', reaction, 'off');
        session.setReactionPolicy('unit_2', reaction, 'ask');
        session.restoreSessionState(snapshot);
        assert.equal(agent.state.messages, messages);
        assert.equal(messages.length, 1);
        assert.equal(messages[0], firstMessage);
        assert.deepEqual(session.getAiControlledPlayerUnitIds(), ['unit_1']);
        assert.equal(session.getReactionPolicy('unit_1', reaction), 'ask');
        assert.equal(session.getReactionPolicy('unit_2', reaction), 'auto');
    }
    assert.equal(clears, 2);
});

test('安全中断先取消请求，再等待 Agent 空闲', async () => {
    const encounter = createTestEncounter();
    const agent = scriptedAgent(encounter, async () => {});
    const session = new BattleSession(encounter, agent);
    const calls: string[] = [];
    let release!: () => void;
    agent.abort = () => { calls.push('abort'); };
    agent.waitForIdle = () => {
        calls.push('wait');
        return new Promise(resolve => { release = resolve; });
    };
    const pending = session.abortAndWaitIdle().then(() => { calls.push('done'); });
    await Promise.resolve();
    assert.deepEqual(calls, ['abort', 'wait']);
    release();
    await pending;
    assert.deepEqual(calls, ['abort', 'wait', 'done']);
});

test('独立决策控制权过滤、原子切换、快照恢复和存活边界', async () => {
    const encounter = createTestEncounter();
    const agent = scriptedAgent(encounter, async () => {});
    const flow = new BattleFlow(encounter.world);
    const session = new BattleSession(encounter, agent);
    flow.startBattle(['unit_3', 'unit_1']);
    flow.advancePhase('acting');
    assert.equal(session.pendingInputSource, null);
    assert.equal(session.needsDecisionAiInput, false);
    await assert.rejects(session.stepDecisionAiCommand('攻击'), /当前阶段不接受独立决策 AI 指令/);
    assert.equal(session.setUnitDecisionAiControl('unit_3', true), true);
    assert.equal(session.setUnitDecisionAiControl('unit_3', true), false);
    assert.equal(session.needsDecisionAiInput, true);
    assert.equal(session.needsPlayerInput, false);
    await assert.rejects(session.stepDecisionAiCommand('   '), /不能为空/);
    await assert.rejects(session.stepDecisionAiCommand('攻击', ['unit_4']), /放行范围/);
    const snapshot = session.captureSessionState();
    assert.equal(session.setUnitDecisionAiControl('unit_3', false), true);
    assert.throws(() => session.setUnitDecisionAiControl('unit_1', true), RangeError);
    assert.throws(() => session.setAllDecisionAiControl(['unit_4', 'unknown'], true), RangeError);
    assert.deepEqual(session.getDecisionAiUnitIds(), []);
    session.restoreSessionState(snapshot);
    snapshot.decisionAiUnitIds.clear();
    assert.deepEqual(session.getDecisionAiUnitIds(), ['unit_3']);
    assert.equal(session.pendingInputSource, 'decision_ai');
    encounter.world.units[2]!.resources.HP!.current = 0;
    assert.equal(session.needsDecisionAiInput, false);
    const configured = new BattleSession(encounter, agent, { decisionAiUnitIds: ['unknown', 'unit_1', 'unit_4'] });
    assert.deepEqual(configured.getDecisionAiUnitIds(), ['unit_4']);
});

for (const batch of [false, true]) {
    test(batch ? '同组相邻两名决策单位连续执行，到人类角色刹停' : '缺省仅放行当前决策单位，到其他决策单位刹停', async () => {
        const encounter = createTestEncounter();
        const flow = new BattleFlow(encounter.world);
        flow.startBattle(['unit_3', 'unit_4', 'unit_1']);
        const prompts: string[] = [];
        const completed: string[] = [];
        const agent = scriptedAgent(encounter, async (call, input) => {
            prompts.push(input);
            for (let i = 0; i < 10; i++) {
                const phase = encounter.world.battleState.phase;
                assert.ok(phase === 'acting' || phase === 'turn_end' || phase === 'turn_start');
                const current = flow.currentUnitId!;
                const toPhase = { acting: 'turn_end', turn_end: 'turn_start', turn_start: 'acting' }[phase];
                if (!await call('advance_phase', { toPhase })) return;
                if (phase === 'acting') completed.push(current);
            }
            assert.fail('未停在输入边界');
        });
        const session = new BattleSession(encounter, agent);
        session.setAllDecisionAiControl(['unit_3', 'unit_4'], true);
        assert.equal(await session.step(), true);
        assert.equal(session.pendingInputSource, 'decision_ai');
        assert.equal(await session.step(), false);
        assert.deepEqual(completed, []);
        assert.equal(prompts.length, 1);
        const result = await session.stepDecisionAiCommand('结束回合', batch ? ['unit_3', 'unit_4', 'unit_1'] : undefined);
        assert.deepEqual(result, { phaseChanged: true, phase: 'acting', round: 1, currentUnitId: batch ? 'unit_1' : 'unit_4' });
        assert.deepEqual(completed, batch ? ['unit_3', 'unit_4'] : ['unit_3']);
        assert.equal(session.pendingInputSource, batch ? 'player' : 'decision_ai');
        assert.match(prompts[1]!, /独立决策 AI 指令（请严格按指令执行，未要求结束当前回合时不擅自结束）：结束回合$/);
        if (batch) {
            await session.step('结束回合');
            assert.deepEqual(completed, ['unit_3', 'unit_4', 'unit_1']);
            assert.equal(session.pendingInputSource, 'decision_ai');
        }
    });
}

test('上帝指令在敌方决策点修改资源，单次请求后停在原回合', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(['unit_3', 'unit_1']);
    flow.advancePhase('acting');
    let prompts = 0;
    const agent = scriptedAgent(encounter, async (call, input) => {
        assert.equal(++prompts, 1);
        assert.match(input, /上帝模式改局指令（最高优先级，无条件落实且改完即停）：扣去战士 3 HP$/);
        assert.doesNotMatch(input, /按回合顺序处理本步及后续自动结算/);
        assert.equal(await call('apply_changes', { reason: '改局', resourceChanges: [
            { unitId: 'unit_1', resource: 'HP', delta: -3 },
        ] }), true);
    });
    const session = new BattleSession(encounter, agent, { decisionAiUnitIds: ['unit_3'] });
    assert.equal(session.pendingInputSource, 'decision_ai');
    const result = await session.stepGodCommand('  扣去战士 3 HP  ');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 25);
    assert.deepEqual(result, { phaseChanged: false, round: 1, phase: 'acting', currentUnitId: 'unit_3' });
    assert.equal(session.pendingInputSource, 'decision_ai');
});

test('上帝指令可在战斗结束后复活角色', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    encounter.world.units[0]!.resources.HP!.current = 0;
    flow.finishBattle('战斗结束');
    const agent = scriptedAgent(encounter, async call => {
        assert.equal(await call('apply_changes', { reason: '复活战士', resourceChanges: [
            { unitId: 'unit_1', resource: 'HP', delta: 1 },
        ] }), true);
    });
    const result = await new BattleSession(encounter, agent).stepGodCommand('复活战士到 1 HP');
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 1);
    assert.deepEqual(result, { phaseChanged: false, round: 1, phase: 'finished', currentUnitId: null });
});

test('上帝指令可在玩家输入点显式结束回合，但不能登记玩家行动计划', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const agent = scriptedAgent(encounter, async call => {
        const declare = agent.state.tools?.find(tool => tool.name === 'declare_player_actions');
        assert.ok(declare);
        await assert.rejects(declare.execute('god', { actions: [{ unitId: 'unit_1', instruction: '结束回合' }] }), /没有可登记/);
        assert.equal(await call('advance_phase', { toPhase: 'turn_end' }), true);
    });
    agent.state.tools = [];
    const result = await new BattleSession(encounter, agent).stepGodCommand('结束回合');
    assert.deepEqual(result, { phaseChanged: true, round: 1, phase: 'turn_end', currentUnitId: 'unit_1' });
});

test('空白上帝指令在调用模型前被拒绝', async () => {
    const encounter = createTestEncounter();
    const agent = scriptedAgent(encounter, async () => assert.fail('不应调用模型'));
    const session = new BattleSession(encounter, agent);
    await assert.rejects(session.stepGodCommand(' \n\t '), /上帝模式改局指令不能为空/);
});

test('abortAndWaitIdle 中止执行中的上帝指令并恢复会话', async () => {
    const controller = new AbortController();
    let waited = false;
    const agent: BattleAgent = {
        state: {}, toolExecution: 'sequential',
        async prompt() {
            await new Promise<void>((_, reject) => {
                controller.signal.addEventListener('abort', () => reject(new Error('改局已中止')), { once: true });
            });
        },
        abort() { controller.abort(); },
        async waitForIdle() { await pending; waited = true; },
    };
    const session = new BattleSession(createTestEncounter(), agent);
    const pending = assert.rejects(session.stepGodCommand('修改战局'), /改局已中止/);
    await session.abortAndWaitIdle();
    assert.equal(waited, true);
    assert.equal(agent.beforeToolCall, undefined);
    agent.prompt = async () => {};
    await session.stepGodCommand('重新核对战局');
});

test('execute_operations 携带 done=true 且无错误时，finishTurn 直接结束玩家非结束回合步，避免多余模型调用', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    let llmTurns = 0;
    const agent: BattleAgent = {
        state: { tools: [] },
        toolExecution: 'sequential',
        abort() {},
        async prompt() {
            llmTurns += 1;
            const decision = await this.finishTurn?.({
                message: {} as never,
                toolResults: [{
                    role: 'toolResult',
                    toolCallId: 'op_1',
                    toolName: 'execute_operations',
                    content: [{ type: 'text', text: '{"status":"committed","done":true}' }],
                    details: { status: 'committed', done: true },
                    isError: false,
                    timestamp: 0,
                }],
                context: {} as never,
                newMessages: [],
            });
            assert.deepEqual(decision, { action: 'end' });
        },
    };
    const session = new BattleSession(encounter, agent);
    await session.step('战士移动到 (4, 4)');
    assert.equal(llmTurns, 1);
    assert.equal(session.needsPlayerInput, true);
});

test('BattleSession 注入独立决策 AI 名单并支持 trigger_decision_ai_reaction 暂停计时与次数护栏', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    let seenPrompt = '';
    const calls: Array<{ unitIds: string[]; event: string }> = [];
    const agent: BattleAgent = {
        state: { tools: [] },
        toolExecution: 'sequential',
        abort() {},
        async prompt(input) {
            seenPrompt = input;
            const tool = this.state.tools?.find(t => t.name === 'trigger_decision_ai_reaction');
            assert.ok(tool);
            await tool.execute('r1', { unitIds: ['unit_3'], event: '战士公开喊话劝降' });
            await tool.execute('r2', { unitIds: ['unit_4'], event: '二次喊话' });
            await assert.rejects(
                tool.execute('r3', { unitIds: ['unit_3'], event: '超限调用' }),
                /最多调用 2 次/,
            );
        },
    };
    const session = new BattleSession(encounter, agent, {
        timeoutMs: 40,
        decisionAiUnitIds: ['unit_3', 'unit_4'],
        onDecisionAiReaction: async request => {
            calls.push(request);
            await new Promise(resolve => setTimeout(resolve, 55));
            return {
                reactions: [{
                    agentId: 'da_1',
                    agentName: '哥布林打手',
                    unitIds: request.unitIds,
                    speeches: [],
                    attitude: '冷哼不屑',
                }],
            };
        },
    });
    await session.step('战士喊话劝降');
    assert.match(seenPrompt, /当前由独立决策 AI 管辖的存活单位：.*unit_3.*unit_4/);
    assert.equal(calls.length, 2);
});
