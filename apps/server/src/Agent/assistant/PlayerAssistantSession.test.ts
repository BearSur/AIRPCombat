import type { AgentMessage, AgentTool } from '@earendil-works/pi-agent-core';
import { assert, test } from '../../test/testApi.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import type { BattleSpeech } from '../decisionAi/types.js';
import { PlayerAssistantSession } from './index.js';
import type { AssistantAgentLike, AssistantBattleStatus, AssistantChatMessage, AssistantHost, AssistantSessionOptions } from './types.js';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

class TestAgent implements AssistantAgentLike {
    toolExecution: AssistantAgentLike['toolExecution'] = 'parallel';
    state: { tools: AgentTool[]; messages: AgentMessage[] };
    onAbort = () => {};
    constructor(tools: AgentTool[], readonly act: (agent: TestAgent, prompt: string) => Promise<void>) {
        this.state = { tools, messages: [] };
    }
    async prompt(prompt: string) {
        this.state.messages.push({ role: 'user', content: prompt, timestamp: 0 });
        await this.act(this, prompt);
        this.state.messages.push({ role: 'assistant', content: [{ type: 'text', text: '收到。' }], stopReason: 'stop',
            timestamp: 0, api: 'openai-completions', model: 'offline', provider: 'deepseek',
            usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0,
                cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 } } });
    }
    abort() { this.onAbort(); }
    async call(name: string, args: object) {
        const tool = this.state.tools.find(t => t.name === name);
        assert.ok(tool);
        return (await tool.execute('test', args)).details;
    }
}

function fixture(options?: AssistantSessionOptions) {
    const encounter = createTestEncounter();
    const [player, ally, enemy] = encounter.world.units;
    assert.ok(player && ally && enemy);
    const narration: string[] = [];
    const speeches: BattleSpeech[] = [];
    const status: AssistantBattleStatus = { round: 1, phase: 'acting', currentUnitId: player.id,
        needsPlayerInput: true, busy: false, narration, speeches };
    const agents: TestAgent[] = [];
    const updates: AssistantChatMessage[][] = [];
    const prompts: string[] = [];
    const behavior = { async act(_agent: TestAgent) {} };
    const host: AssistantHost = {
        encounter, getBattleStatus: () => status,
        createAgent(system, tools) {
            assert.ok(system);
            const agent = new TestAgent(tools, async (current, prompt) => {
                prompts.push(prompt);
                await behavior.act(current);
            });
            agents.push(agent);
            return agent;
        },
        async runPlayerCommand() { assert.fail('意外调用常规指令'); },
        async runGodCommand() { assert.fail('意外调用上帝指令'); },
        setUnitControl() { assert.fail('意外切换托管'); },
        setReactionPolicy() { assert.fail('意外修改反应'); },
        onMessagesChange(messages) { updates.push(messages); },
    };
    return { session: new PlayerAssistantSession(host, options), status, player, ally, enemy, narration, speeches,
        agents, host, behavior, prompts, updates };
}

const command = (agent: TestAgent, instruction = '行动', endTurn = false) =>
    agent.call('issue_player_command', { instruction, endTurn });

test('懒启动，结算中可读取敌方完整资源，四类写工具均受控返回', async () => {
    const f = fixture();
    await assert.rejects(f.session.chat('  '), /空/);
    assert.equal(f.agents.length, 0);
    f.status.busy = true;
    f.behavior.act = async agent => {
        assert.equal(agent.toolExecution, 'sequential');
        assert.deepEqual(agent.state.tools.map(t => t.name).sort(), ['get_world_state', 'get_battle_state', 'get_units',
            'get_map_region', 'query_area_targets', 'preview_move_path', 'issue_player_command', 'issue_god_command',
            'set_unit_control', 'set_reaction_policy'].sort());
        const { units } = await agent.call('get_units', { ids: [f.enemy.id] });
        assert.ok(units[0].resources.HP);
        for (const tool of ['issue_player_command', 'issue_god_command', 'set_unit_control', 'set_reaction_policy']) {
            const result = await agent.call(tool, {});
            assert.equal(result.ok, false);
            assert.match(result.summary, /只读/);
        }
    };
    assert.deepEqual(await f.session.chat('分析局势'), { text: '收到。', usedGodMode: false });
    assert.match(f.prompts[0]!, /battleBusy=true[\s\S]*仅可只读分析/);
    assert.deepEqual(f.updates.map(messages => messages.at(-1)?.role), ['user', 'assistant']);
    f.status.busy = false;
    f.status.needsPlayerInput = false;
    f.behavior.act = async agent => assert.match((await command(agent)).summary, /未等待玩家/);
    await f.session.chat('攻击');
    assert.equal(f.agents.length, 1);
});

test('单角色连招与跨角色接力，等待嵌套 ask_player 期间暂停计时', async () => {
    const f = fixture({ timeoutMs: 40 });
    const calls: string[] = [];
    f.host.runPlayerCommand = async (instruction, endTurn, signal) => {
        calls.push(instruction);
        if (endTurn) {
            await wait(80);
            signal.throwIfAborted();
            f.narration.push('敌人发动反击，玩家已选择反应');
            f.status.currentUnitId = f.ally.id;
            f.status.round++;
        }
        return { ok: true, summary: instruction };
    };
    f.behavior.act = async agent => {
        assert.equal((await command(agent, '移动')).currentUnitId, f.player.id);
        const next = await command(agent, '攻击', true);
        assert.equal(next.currentUnitId, f.ally.id);
        assert.equal(next.round, 2);
        assert.equal(next.phase, 'acting');
        assert.equal(next.needsPlayerInput, true);
        assert.equal(next.unexpectedChange, null);
        assert.deepEqual(next.addedNarrations, f.narration);
        assert.equal(next.alliesSummary[1].resources.HP.current, f.ally.resources.HP!.current);
        assert.ok((await command(agent, '接力')).ok);
    };
    await f.session.chat('逐段执行');
    assert.deepEqual(calls, ['移动', '攻击', '接力']);
});

for (const event of ['队友倒下', '战斗结束', '敌方控制']) {
    test(`常规指令回传并阻断过期计划：${event}`, async () => {
        const f = fixture();
        let calls = 0;
        f.host.runPlayerCommand = async () => {
            calls++;
            if (event === '队友倒下') f.ally.resources.HP!.current = 0;
            if (event === '战斗结束') f.status.phase = 'finished';
            if (event === '敌方控制') f.status.currentUnitId = f.enemy.id;
            return { ok: true, summary: '已结算' };
        };
        f.behavior.act = async agent => {
            const result = await command(agent);
            assert.match(result.unexpectedChange, /停手/);
            assert.match(result.unexpectedChange, event === '队友倒下' ? /倒下/ : event === '战斗结束' ? /结束/ : /控制权/);
            assert.equal((await command(agent)).ok, false);
        };
        await f.session.chat('连招');
        assert.equal(calls, 1);
    });
}

test('常规指令单条消息限额与连续拒单熔断，成功及新消息重置计数', async () => {
    const f = fixture({ maxCommandsPerMessage: 4 });
    let outcomes = [false, true, false, true];
    let calls = 0;
    f.host.runPlayerCommand = async () => { calls++; return { ok: outcomes.shift()!, summary: '裁判结算' }; };
    f.behavior.act = async agent => {
        for (const ok of [false, true, false, true]) assert.equal((await command(agent)).ok, ok);
        assert.match((await command(agent)).summary, /指令上限/);
    };
    await f.session.chat('连招');
    outcomes = [false, false];
    f.behavior.act = async agent => {
        await command(agent);
        await command(agent);
        assert.match((await command(agent)).summary, /连续拒单/);
    };
    await f.session.chat('再尝试');
    assert.equal(calls, 6);
});

test('上帝指令仅匹配本条原话，空闲的终局可改局，仅调用宿主改局入口', async () => {
    const f = fixture({ timeoutMs: 40 });
    await f.session.chat('旧原话');
    f.status.phase = 'finished';
    f.status.needsPlayerInput = false;
    let calls = 0;
    f.host.runGodCommand = async (instruction, signal) => {
        assert.equal(instruction, '复活');
        calls++;
        await wait(80);
        signal.throwIfAborted();
        f.status.phase = 'acting';
        return { ok: true, summary: '已复活', addedNarrations: ['起身'] };
    };
    const god = (a: TestAgent, playerRequestQuote: string) => a.call('issue_god_command', { instruction: '复活', playerRequestQuote });
    f.behavior.act = async agent => {
        for (const quote of [' ', '旧原话', '编造']) assert.equal((await god(agent, quote)).ok, false);
    };
    assert.equal((await f.session.chat('看看')).usedGodMode, false);
    f.behavior.act = async agent => {
        const result = await god(agent, '上帝模式 复活');
        assert.equal(result.summary, '已复活');
        assert.equal(result.phase, 'acting');
        assert.deepEqual(result.addedNarrations, ['起身']);
    };
    assert.equal((await f.session.chat('请开上帝模式\n 复活')).usedGodMode, true);
    assert.equal(f.session.messages.at(-1)?.usedGodMode, true);
    assert.equal(calls, 1);
});

test('托管批量校验后一次生效，反应策略直接送宿主', async () => {
    const f = fixture();
    const calls: unknown[] = [];
    f.host.setUnitControl = (...args) => { calls.push(args); return { ok: true, summary: '已托管' }; };
    f.host.setReactionPolicy = (...args) => { calls.push(args); return { ok: true, summary: '已修改' }; };
    f.behavior.act = async agent => {
        const control = (unitIds: string[]) => agent.call('set_unit_control', { unitIds, enabled: true });
        assert.equal((await control([f.player.id, f.enemy.id])).ok, false);
        assert.equal((await control([f.player.id, f.ally.id])).summary, '已托管');
        const reaction = (policy: string) => agent.call('set_reaction_policy', { unitId: f.player.id, reactionId: 'oa', policy });
        assert.equal((await reaction('invalid')).ok, false);
        assert.ok((await reaction('ask')).ok);
    };
    await f.session.chat('开托管，借机攻击先问我');
    assert.deepEqual(calls, [[[f.player.id, f.ally.id], true], [f.player.id, 'oa', 'ask']]);
});

function speech(id: string): BattleSpeech {
    return { id, unitId: 'speaker', unitName: '角色', round: 1, text: id, tone: 'normal' };
}

test('增量提示按滚动窗口对齐并限制条数、单条长度', async () => {
    const f = fixture();
    for (let i = 0; i < 30; i++) {
        f.narration.push(`战报[${i}]`);
        f.speeches.push(speech(`台词[${i}]`));
    }
    f.narration.push('长'.repeat(5000));
    await f.session.chat('初次观察');
    assert.doesNotMatch(f.prompts[0]!, /战报\[10\]|台词\[17\]|长{601}/);
    assert.match(f.prompts[0]!, /战报\[11\]/);
    assert.match(f.prompts[0]!, /台词\[18\]/);
    f.narration.shift();
    f.narration.push('全新战报');
    f.speeches.shift();
    f.speeches.push(speech('全新台词'));
    await f.session.chat('再看看');
    assert.match(f.prompts[1]!, /全新战报[\s\S]*全新台词[\s\S]*再看看$/);
    assert.doesNotMatch(f.prompts[1]!, /战报\[|台词\[|长{2}/);
});

for (const action of ['notifyRollback', 'clear', 'abortAndWaitIdle'] as const) {
    test(`${action} 中止在途宿主指令，等待清理并恢复会话`, async () => {
        const f = fixture();
        await f.session.chat('原始问题');
        const firstAgent = f.agents[0]!;
        const original = firstAgent.state.messages.slice();
        let started!: () => void;
        const entered = new Promise<void>(resolve => { started = resolve; });
        let finished = false;
        f.host.runPlayerCommand = async (_instruction, _endTurn, signal) => {
            started();
            await new Promise<void>(done => signal.addEventListener('abort', () => done(), { once: true }));
            await wait(5);
            finished = true;
            return { ok: false, summary: '中止' };
        };
        f.behavior.act = async agent => { await command(agent); };
        const aborted = assert.rejects(f.session.chat('旧计划'), /abort/i);
        await entered;
        await assert.rejects(f.session.chat('并发'), /正在处理/);
        f.narration.push('已存在的战报');
        f.speeches.push(speech('已存在的台词'));
        if (action === 'notifyRollback') await f.session.notifyRollback({ round: 1, title: '起点' });
        else await f.session[action]();
        await aborted;
        assert.equal(f.session.busy, false);
        assert.equal(finished, true);
        assert.equal(f.agents.length, 1);
        if (action === 'clear') {
            assert.deepEqual(f.session.messages, []);
            assert.deepEqual(f.updates.at(-1), []);
        } else {
            assert.deepEqual(firstAgent.state.messages.slice(0, original.length), original);
            assert.equal(f.session.messages[2]?.text, '旧计划');
        }
        if (action === 'notifyRollback') assert.equal(f.session.messages.at(-1)?.role, 'system_notice');
        f.behavior.act = async () => {};
        f.narration.push('刚发生的战报');
        f.speeches.push(speech('刚发生的台词'));
        await f.session.chat('现在呢');
        assert.equal(f.agents.length, action === 'clear' ? 2 : 1);
        const next = f.prompts.at(-1)!;
        assert.match(next, /刚发生的战报[\s\S]*刚发生的台词/);
        if (action !== 'abortAndWaitIdle') assert.doesNotMatch(next, /已存在的/);
        if (action === 'notifyRollback') {
            assert.match(next, /【时溯回档】.*第 1 轮（起点）/);
            await f.session.chat('继续');
            assert.doesNotMatch(f.prompts.at(-1)!, /时溯回档/);
        }
    });
}

test('宿主返回后恢复超时计时，模型挂起可中止，下一轮可正常提问', async () => {
    const f = fixture({ timeoutMs: 30 });
    f.host.runPlayerCommand = async () => ({ ok: true, summary: '完成' });
    f.behavior.act = async agent => {
        await command(agent);
        await new Promise<void>(resolve => { agent.onAbort = resolve; });
    };
    await assert.rejects(f.session.chat('行动'), /超时/);
    assert.equal(f.session.busy, false);
    assert.deepEqual(f.session.messages.map(m => m.role), ['user']);
    f.behavior.act = async () => {};
    assert.equal((await f.session.chat('继续')).text, '收到。');
});
