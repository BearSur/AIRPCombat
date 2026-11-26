import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { BeforeToolCallContext } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createGoblinAmbush } from '../Battle/encounters/goblinAmbush.js';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import { buildGoblinAmbushScenarioPrompt } from '../Agent/prompts/goblinAmbushScenarioPrompt.js';
import { createBattleTools } from '../Agent/tools/createBattleTools.js';
import { ExecuteOperationsTool } from '../Agent/tools/ExecuteOperationsTool.js';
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
        const scheduledToolArgs = isWriteTool ? { name: '离线操作', calls: [{ tool: name, arguments: params }] } : params;
        const context = { toolCall: { type: 'toolCall', id: 'offline', name: tool.name, arguments: scheduledToolArgs }, args: scheduledToolArgs } as BeforeToolCallContext;
        const decision = await agent.beforeToolCall?.(context);
        if (decision?.block) return false;
        if (tool instanceof ExecuteOperationsTool) {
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
    const first = createGoblinAmbush();
    const second = createGoblinAmbush();
    assert.equal(first.world.units.length, 4);
    assert.deepEqual(first.world.units.map(unit => unit.stats.armorClass), [16, 12, 13, 13]);
    const scenarioPrompt = buildGoblinAmbushScenarioPrompt(first);
    for (const unit of first.world.units) {
        assert.equal(unit.stats.speedCells, 4);
        assert.equal(unit.resources.MOVE?.max, unit.stats.speedCells);
        assert.ok(scenarioPrompt.includes(`${unit.name}=${unit.stats.armorClass}`));
        assert.ok(scenarioPrompt.includes(`${unit.name}=${unit.stats.speedCells}`));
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
    const encounter = createGoblinAmbush();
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
        await call('advance_phase', { expectedPhase: phase });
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

test('玩家闲聊或询问只读取状态，保持资源和当前回合不变', async () => {
    const encounter = createGoblinAmbush();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('turn_start');
    const before = JSON.stringify(encounter.world);
    const agent = scriptedAgent(encounter, async (call, input) => {
        assert.match(input, /聊天消息，不一定是行动指令/);
        assert.match(input, /只回答，不修改状态或推进回合/);
        await call('get_units', { ids: ['unit_1'], sections: ['skills'] });
    });
    const session = new BattleSession(encounter, agent);
    assert.equal(await session.step('我现在能攻击他吗？'), false);
    assert.equal(JSON.stringify(encounter.world), before);
    assert.equal(session.needsPlayerInput, true);
});

test('到达玩家输入点后，后续工具不能替该玩家行动', async () => {
    const encounter = createGoblinAmbush();
    let blocked = false;
    const agent = scriptedAgent(encounter, async call => {
        await call('start_battle', { turnOrder: encounter.turnOrder });
        await call('advance_phase', { expectedPhase: 'turn_start' });
        blocked = !(await call('apply_changes', { reason: '越界修改', resourceChanges: [{ unitId: 'unit_1', resource: 'HP', delta: -10 }] }));
    });
    await new BattleSession(encounter, agent).step();
    assert.equal(blocked, true);
    assert.equal(encounter.world.units[0]!.resources.HP!.current, 28);
    assert.equal(encounter.world.battleState.phase, 'acting');
    assert.equal(agent.beforeToolCall, undefined);
});

test('工具超预算时停止并还原 Hook，不重复调用模型', async () => {
    const encounter = createGoblinAmbush();
    let prompts = 0;
    const agent = scriptedAgent(encounter, async call => {
        prompts += 1;
        for (let index = 0; index < 41; index += 1) await call('get_battle_state', {});
    });
    await assert.rejects(new BattleSession(encounter, agent).step(), /超过 40/);
    assert.equal(prompts, 1);
    assert.equal(agent.beforeToolCall, undefined);
    assert.equal(encounter.world.battleState.phase, 'preparing');
});

test('请求中断保留已写入资源，不自动重放，倒下玩家角色不等待输入', async () => {
    const encounter = createGoblinAmbush();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('turn_start');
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
    await assert.rejects(new BattleSession(createGoblinAmbush(), agent, 5).step(), /超时/);
    assert.equal(aborted, true);
    assert.equal(agent.beforeToolCall, undefined);
});

test('Agent 可通过真实结算和结束工具完成战斗，结束后不再调度行动', async () => {
    const encounter = createGoblinAmbush();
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

test('Pi 返回服务错误时保留具体原因供 CLI 排查', async () => {
    const agent: BattleAgent = {
        state: { errorMessage: '模拟认证失败' }, toolExecution: 'parallel',
        // 模拟 Pi 将服务错误记录在 state 中而不是抛出异常。
        async prompt() {},
        abort() {},
    };
    await assert.rejects(new BattleSession(createGoblinAmbush(), agent).step(), /模拟认证失败/);
});

test('离线预览和帮助无需密钥；真实入口缺少密钥时明确退出', () => {
    const entry = fileURLToPath(new URL('./main.js', import.meta.url));
    const env = { ...process.env, DEEPSEEK_API_KEY: '' };
    const preview = spawnSync(process.execPath, [entry, '--preview'], { env, encoding: 'utf8' });
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /哥布林伏击/);
    assert.match(preview.stdout, /高度/);
    assert.match(preview.stdout, /<combat_rules>[\s\S]*天然 20 命中[\s\S]*<\/combat_rules>\s*<encounter_scenario>[\s\S]*打手优先接近并攻击法师/);
    const help = spawnSync(process.execPath, [entry, '--help'], { env, encoding: 'utf8' });
    assert.equal(help.status, 0, help.stderr);
    const live = spawnSync(process.execPath, [entry], { env, encoding: 'utf8' });
    assert.equal(live.status, 1);
    assert.match(live.stderr, /DEEPSEEK_API_KEY/);
});
