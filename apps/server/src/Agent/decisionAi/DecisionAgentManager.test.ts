import type { AgentTool } from '@earendil-works/pi-agent-core';
import { assert, test } from '../../test/testApi.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { DecisionAgentManager } from './index.js';
import type { BattleSpeech, DecisionAgentManagerOptions, DecisionAiCommandResult, DecisionPlayerAgent, DecisionTurnParams } from './types.js';

class MockAgent implements DecisionPlayerAgent {
    toolExecution: DecisionPlayerAgent['toolExecution'] = 'parallel';
    finishTurn: DecisionPlayerAgent['finishTurn'];
    abortCount = 0;
    clearCount = 0;
    waitCount = 0;
    onAbort = () => {};
    state: { messages: string[]; tools: AgentTool[] };
    constructor(readonly systemPrompt: string, tools: AgentTool[], private act: (agent: MockAgent, prompt: string) => Promise<void>) {
        this.state = { messages: [], tools };
    }
    async prompt(text: string) {
        this.state.messages.push(text);
        await this.act(this, text);
    }
    async call(name: string, params: object) {
        const tool = this.state.tools.find(tool => tool.name === name);
        assert.ok(tool);
        return (await tool.execute('test', params)).details;
    }
    abort() { this.abortCount++; this.onAbort(); }
    clearAllQueues() { this.clearCount++; }
    async waitForIdle() { this.waitCount++; }
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
}

function fixture(options: Partial<DecisionAgentManagerOptions> = {}) {
    const encounter = createTestEncounter();
    const { world } = encounter;
    const [player, ally, boss, scout] = world.units;
    assert.ok(player && ally && boss && scout);
    encounter.decisionAgents = [boss, scout].map((unit, i) => ({ id: 'da_' + (i + 1), name: unit.name,
        unitIds: [unit.id], profile: { persona: '性格' + i, relationships: ['关系' + i], catchphrases: ['口癖' + i] } }));
    const agents: MockAgent[] = [];
    const created: string[] = [];
    const speeches: BattleSpeech[] = [];
    const narrations: string[] = [];
    const behavior = { act: async (_agent: MockAgent, _prompt: string) => {} };
    const manager = new DecisionAgentManager({ encounter, agentFactory(system, tools) {
        const agent = new MockAgent(system, tools, (agent, prompt) => behavior.act(agent, prompt));
        agents.push(agent);
        return agent;
    }, onAgentCreated: (_, spec) => created.push(spec.id), onSpeech: speech => speeches.push(speech), ...options });
    const state = world.battleState;
    Object.assign(state, { round: 1, phase: 'acting', turnOrder: encounter.turnOrder, turnIndex: 2 });
    function result(ok = true, error?: string): DecisionAiCommandResult {
        return { ok, error, narrations: [], round: state.round, phase: state.phase,
            currentUnitId: state.turnOrder[state.turnIndex!]!, unitStillActing: state.phase === 'acting', battleFinished: false };
    }
    const commands: string[] = [];
    const play = (unitId = boss.id, executeCommand: DecisionTurnParams['executeCommand'] = async instruction => {
        commands.push(instruction);
        state.phase = 'turn_end';
        return result();
    }, signal?: AbortSignal) => {
        state.phase = 'acting';
        state.turnIndex = encounter.turnOrder.indexOf(unitId);
        return manager.playTurn({ unitId, executeCommand, signal, allSpeeches: speeches, allNarrations: narrations });
    };
    return { manager, encounter, agents, created, speeches, narrations, behavior, play, commands, result, boss, scout, player, ally, state };
}

test('路径预查、公开喊话、裁判结算形成闭环，阵营视野取编组中首个存活角色', async () => {
    const f = fixture({ specs: [] });
    const { boss, scout, player, ally, encounter } = f;
    encounter.playerUnitIds = [player.id];
    ally.resources.HP!.current = 0;
    const unitIds = [ally.id, scout.id, boss.id];
    const groups = [{ id: 'group', name: '小队', unitIds }];
    const speeches: BattleSpeech[] = [];
    const commands: string[] = [];
    const manager = new DecisionAgentManager({ encounter, specs: groups, onSpeech: s => speeches.push(s),
        agentFactory: (system, tools) => new MockAgent(system, tools, async agent => {
            const view = await agent.call('get_units', { ids: [player.id, boss.id] });
            assert.equal(view.units.find((u: {id: string}) => u.id === player.id).resources, undefined);
            assert.ok(view.units.find((u: {id: string}) => u.id === boss.id).resources);
            const preview = await agent.call('preview_move_path', { unitId: boss.id, ...boss.gridPosition });
            assert.equal(preview.reachable, true);
            await assert.rejects(agent.call('speak', { unitId: ally.id, text: '倒下' }), /存活/);
            const { speech } = await agent.call('speak', { text: ' 出击 ', tone: 'command', targetUnitId: player.id });
            assert.ok(speech);
            assert.deepEqual(speeches[0], speech);
            assert.equal(speech.unitId, boss.id);
            assert.equal(speech.text, '出击');
            assert.equal(speech.agentId, 'group');
            await agent.call('issue_command', { instruction: '掩护射手', endTurn: true });
        }) });
    const outcome = await manager.playTurn({ unitId: boss.id, allSpeeches: [], allNarrations: [],
        async executeCommand(command, allowed, signal) {
            commands.push(command);
            assert.deepEqual(allowed, unitIds);
            assert.equal(signal.aborted, false);
            f.state.phase = 'turn_end';
            return f.result();
        } });
    assert.deepEqual(commands, ['掩护射手，随后结束本回合。']);
    assert.deepEqual(outcome, { fallbackEnded: false, timedOut: false });
});

test('裁判拒单后可自修，成功清零连续错误，达到指令上限后自动收尾', async () => {
    const f = fixture();
    f.behavior.act = async agent => {
        for (const ok of [false, true, false, true]) {
            const result = await agent.call('issue_command', { instruction: '试探' });
            assert.equal(result.ok, ok);
            if (!ok) assert.equal(result.error, '距离不足');
        }
        await assert.rejects(agent.call('issue_command', { instruction: '第五次' }), /上限/);
    };
    let calls = 0;
    const outcome = await f.play(f.boss.id, async command => {
        calls++;
        if (calls === 5) {
            assert.equal(command, `${f.boss.name}（${f.boss.id}）结束回合。`);
            f.state.phase = 'turn_end';
        } else if (calls % 2) return f.result(false, '距离不足');
        return f.result();
    });
    assert.equal(calls, 5);
    assert.deepEqual(outcome, { fallbackEnded: true, timedOut: false });
});

test('连续拒单触发 finishTurn 熔断，强制补发结束回合', async () => {
    const f = fixture();
    f.behavior.act = async agent => {
        for (let i = 0; i < 2; i++) await agent.call('issue_command', { instruction: '越界' });
        assert.deepEqual(await agent.finishTurn?.({} as never, undefined), { action: 'end' });
        await assert.rejects(agent.call('issue_command', { instruction: '重试' }), /上限/);
    };
    const result = await f.play(f.boss.id, async command => {
        if (command === '越界') return f.result(false, '距离不足');
        f.state.phase = 'turn_end';
        return f.result();
    });
    assert.deepEqual(result, { fallbackEnded: true, timedOut: false });
});

test('按单位懒路由，私有档案和思考互不可见，每个实例单独消费战报和台词', async () => {
    const f = fixture();
    assert.deepEqual(f.created, []);
    f.narrations.push('开场战报');
    f.behavior.act = async agent => {
        for (const id of [f.scout.id, f.player.id, 'missing']) await assert.rejects(agent.call('speak', { text: '冒名', unitId: id }));
        for (const text of ['  ', '字'.repeat(241)]) await assert.rejects(agent.call('speak', { text }));
        agent.state.messages.push('私有思考');
        for (const text of ['头领喊话', '第二句', '第三句']) await agent.call('speak', { text });
        await assert.rejects(agent.call('speak', { text: '第四句' }), /上限/);
    };
    assert.deepEqual(await f.play(), { fallbackEnded: true, timedOut: false });
    assert.deepEqual(f.created, ['da_1']);
    f.narrations.push('第二条战报');
    f.behavior.act = async (agent, prompt) => {
        assert.match(prompt, /首次行动/);
        for (const text of ['开场战报', '第二条战报', '头领喊话']) assert.ok(prompt.includes(text));
        assert.doesNotMatch(prompt, /私有思考/);
        await agent.call('speak', { text: '刺客回应' });
    };
    assert.equal((await f.play(f.scout.id)).error, undefined);
    for (const [i, agent] of f.agents.entries()) {
        for (const field of ['性格', '关系', '口癖']) {
            assert.ok(agent.systemPrompt.includes(field + i));
            assert.ok(!agent.systemPrompt.includes(field + (1 - i)));
        }
    }
    f.behavior.act = async (_, prompt) => {
        assert.doesNotMatch(prompt, /首次行动|开场战报/);
        assert.match(prompt, /第二条战报/);
        assert.match(prompt, /刺客回应/);
    };
    assert.equal((await f.play()).error, undefined);
    f.behavior.act = async (_, prompt) => {
        assert.doesNotMatch(prompt, /第二条战报|头领喊话/);
        assert.match(prompt, /刺客回应/);
    };
    assert.equal((await f.play(f.scout.id)).error, undefined);
    assert.deepEqual(f.created, ['da_1', 'da_2']);
});

test('嵌套裁判等待时暂停计时，返回后恢复，思考超时中断并补发结束回合', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture({ turnTimeoutMs: 20 });
    f.behavior.act = async agent => {
        await agent.call('issue_command', { instruction: '触发反应' });
        await new Promise<void>(resolve => {
            agent.onAbort = resolve;
            t.mock.timers.tick(21);
        });
    };
    const outcome = await f.play(f.boss.id, async (command, _, signal) => {
        if (command === '触发反应') {
            t.mock.timers.tick(2000);
            assert.equal(f.agents[0]!.abortCount, 0);
        } else f.state.phase = 'turn_end';
        assert.equal(signal.aborted, false);
        return f.result();
    });
    assert.deepEqual(outcome, { fallbackEnded: true, timedOut: true });
    assert.equal(f.agents[0]!.abortCount, 1);
});

test('外部取消和管理器中止均会取消嵌套裁判，等待清理完成且不补发指令', async () => {
    for (const external of [true, false]) {
        const f = fixture();
        const controller = new AbortController();
        const entered = deferred();
        const cleanup = deferred();
        f.behavior.act = async agent => { await agent.call('issue_command', { instruction: '等待' }); };
        let calls = 0;
        const turn = f.play(f.boss.id, async (_, __, signal) => {
            calls++;
            entered.resolve();
            await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
            await cleanup.promise;
            signal.throwIfAborted();
            return f.result();
        }, controller.signal);
        const rejected = assert.rejects(turn, { name: 'AbortError' });
        await entered.promise;
        if (external) {
            controller.abort();
            assert.equal(f.agents[0]!.abortCount, 1);
        }
        let idle = false;
        const waiting = f.manager.abortAllAndWaitIdle().then(() => { idle = true; });
        await Promise.resolve();
        assert.ok(f.agents[0]!.abortCount > 0);
        assert.equal(idle, false);
        cleanup.resolve();
        await Promise.all([rejected, waiting]);
        assert.equal(f.agents[0]!.waitCount, 1);
        assert.equal(calls, 1);
    }
});

test('回档恢复消息与两条游标，释放未来实例，动态编组可撤销和重建', async () => {
    const f = fixture({ specs: [] });
    const a = f.manager.ensureUnitSpec(f.boss.id);
    assert.equal(f.manager.ensureUnitSpec(f.boss.id), a);
    assert.throws(() => f.manager.ensureUnitSpec(f.player.id), /玩家/);
    assert.throws(() => f.manager.ensureUnitSpec('missing'), /不存在/);
    const before = f.manager.captureState();
    f.narrations.push('初始');
    f.behavior.act = async agent => { await agent.call('speak', { text: '第一句' }); };
    assert.equal((await f.play()).error, undefined);
    f.manager.ensureUnitSpec(f.scout.id);
    const midway = f.manager.captureState();
    f.narrations.push('增量');
    f.behavior.act = async agent => { agent.state.messages.push('未来记忆'); };
    await f.play();
    await f.play(f.scout.id);
    const future = f.manager.captureState();
    f.manager.restoreState(midway);
    assert.deepEqual(f.manager.captureState(), midway);
    assert.equal(f.agents[0]!.clearCount, 1);
    assert.equal(f.agents[1]!.clearCount, 1);
    f.behavior.act = async (_, prompt) => {
        assert.match(prompt, /第一句/);
        assert.match(prompt, /增量/);
        assert.doesNotMatch(prompt, /初始/);
    };
    assert.equal((await f.play()).error, undefined);
    f.behavior.act = async (agent, prompt) => {
        assert.match(prompt, /首次行动/);
        assert.equal(agent.state.messages.length, 1);
    };
    assert.equal((await f.play(f.scout.id)).error, undefined);
    assert.equal(f.agents.length, 3);
    f.manager.restoreState(before);
    assert.deepEqual(f.manager.getManagedUnitIds(), [f.boss.id]);
    assert.equal(f.manager.hasAgentForUnit(f.scout.id), false);
    assert.deepEqual(f.manager.captureState(), before);
    f.manager.restoreState(future);
    assert.deepEqual(f.manager.captureState(), future);
    assert.equal(f.manager.findSpecForUnit(f.scout.id)?.name, f.scout.name);
});

test('滚动列表保留 100 条时，先取各自未读部分，再限制到最近 20 条战报和 12 句台词', async () => {
    const f = fixture();
    function append(n: number) {
        f.narrations.push(`战报[${n}]`);
        f.speeches.push({ id: String(n), text: `发言[${n}]`, unitId: f.scout.id, unitName: f.scout.name, round: 1, tone: 'normal' });
    }
    for (let n = 1; n <= 100; n++) append(n);
    f.behavior.act = async (_, prompt) => {
        assert.ok(!prompt.includes('战报[80]') && prompt.includes('战报[81]'));
        assert.ok(!prompt.includes('发言[88]') && prompt.includes('发言[89]'));
    };
    assert.equal((await f.play()).error, undefined);
    f.narrations.shift();
    f.speeches.shift();
    append(101);
    f.behavior.act = async (_, prompt) => {
        assert.ok(!prompt.includes('战报[100]') && prompt.includes('战报[101]'));
        assert.ok(!prompt.includes('发言[100]') && prompt.includes('发言[101]'));
    };
    assert.equal((await f.play()).error, undefined);
});

test('reactUnits 支持多编组并行回合外回话、沉默表态、跳过忙碌/未启用单位并兼容 SL 回档', async () => {
    const f = fixture();
    const before = f.manager.captureState();
    // 把行动权切到玩家回合，验证回合外也能唤醒决策 AI 回话
    f.state.turnIndex = 0;
    f.state.phase = 'acting';
    f.narrations.push('旅人公开喊话劝和');

    const started: string[] = [];
    f.behavior.act = async (agent, prompt) => {
        assert.match(prompt, /回合外即时回话/);
        assert.match(prompt, /旅人公开喊话劝和/);
        assert.equal(agent.state.tools.some(t => t.name === 'issue_command'), false);
        assert.equal(agent.state.tools.some(t => t.name === 'speak'), true);
        if (prompt.includes(`- ${f.boss.name}（${f.boss.id}）`)) {
            started.push(f.boss.id);
            const res = await agent.call('speak', { text: '想得美，先问过我的刀！', tone: 'taunt', attitude: '激怒拒和' });
            assert.equal(res.terminate, true);
        } else {
            started.push(f.scout.id);
            // 刺客选择沉默不调用 speak，仅以文本返回简短态度
            (agent.state.messages as unknown[]).push({
                role: 'assistant',
                stopReason: 'stop',
                content: [{ type: 'text', text: '眼神躲闪，暗自准备开溜' }],
            });
        }
    };

    const batch = await f.manager.reactUnits({
        unitIds: [f.boss.id, f.scout.id, f.player.id],
        activeUnitIds: [f.boss.id, f.scout.id],
        event: '旅人喊话：放下武器立刻收手',
        allNarrations: f.narrations,
        allSpeeches: f.speeches,
    });
    assert.deepEqual(started.sort(), [f.boss.id, f.scout.id].sort());
    assert.equal(batch.reactions.length, 2);
    const bossReaction = batch.reactions.find(r => r.unitIds.includes(f.boss.id));
    const scoutReaction = batch.reactions.find(r => r.unitIds.includes(f.scout.id));
    assert.equal(bossReaction?.speeches.length, 1);
    assert.equal(bossReaction?.speeches[0]?.text, '想得美，先问过我的刀！');
    assert.equal(bossReaction?.attitude, '激怒拒和');
    assert.equal(scoutReaction?.speeches.length, 0);
    assert.equal(scoutReaction?.attitude, '眼神躲闪，暗自准备开溜');
    assert.equal(batch.skipped?.length, 1);
    assert.equal(batch.skipped?.[0]?.unitId, f.player.id);
    assert.equal(f.speeches.length, 1);

    // 验证 SL 回档可完整还原回合外反应前的记忆
    f.manager.restoreState(before);
    assert.deepEqual(f.manager.captureState(), before);
});
