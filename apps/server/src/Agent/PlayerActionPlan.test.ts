import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { PlayerActionPlan } from './PlayerActionPlan.js';

function fixture() {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('turn_start');
    const input = '战士结束回合，法师用火焰术攻击打手，然后结束回合';
    const plan = new PlayerActionPlan(encounter.world, encounter.playerUnitIds, input);
    return { encounter, input, plan };
}

test('默认只允许当前玩家，声明后允许后续角色本次回合，不重复授权下一轮', async () => {
    const { encounter, plan } = fixture();
    const before = JSON.stringify(encounter.world);
    assert.equal(plan.allowsCurrentTurn(), true);
    encounter.world.battleState.turnIndex = 1;
    assert.equal(plan.allowsCurrentTurn(), false);
    await plan.execute('plan', { actions: [{ unitId: 'unit_2', instruction: '法师用火焰术攻击打手，然后结束回合' }] });
    assert.equal(plan.allowsCurrentTurn(), true);
    encounter.world.battleState.turnIndex = 0;
    assert.equal(JSON.stringify(encounter.world), before, '声明本身不修改世界');
    encounter.world.battleState.round = 2;
    assert.equal(plan.allowsCurrentTurn(), false);
    encounter.world.battleState.turnIndex = 1;
    assert.equal(plan.allowsCurrentTurn(), false);
});

test('拒绝非玩家、原文不存在和重复角色，失败声明不留下部分授权', async () => {
    const { encounter, plan } = fixture();
    const valid = { unitId: 'unit_2', instruction: '法师用火焰术攻击打手，然后结束回合' };
    encounter.world.battleState.turnIndex = 1;
    for (const invalid of [
        { unitId: 'unit_3', instruction: '战士结束回合' },
        { unitId: 'missing', instruction: '战士结束回合' },
        { unitId: 'unit_2', instruction: '法师自动攻击每一轮' },
        valid,
    ]) {
        await assert.rejects(plan.execute('invalid', { actions: [valid, invalid] }));
        assert.equal(plan.allowsCurrentTurn(), false);
    }
    await plan.execute('valid', { actions: [valid] });
    assert.equal(plan.allowsCurrentTurn(), true);
    await assert.rejects(plan.execute('again', { actions: [{ unitId: 'unit_1', instruction: '战士结束回合' }] }), /已登记/);
});

test('较早顺位角色的指令只适用接下来一轮，且旧计划不影响新消息', async () => {
    const { encounter } = fixture();
    encounter.world.battleState.turnIndex = 1;
    const plan = new PlayerActionPlan(encounter.world, encounter.playerUnitIds, '法师结束回合，战士下一回合移动');
    await plan.execute('plan', { actions: [{ unitId: 'unit_1', instruction: '战士下一回合移动' }] });
    encounter.world.battleState.turnIndex = 0;
    assert.equal(plan.allowsCurrentTurn(), false);
    encounter.world.battleState.round = 2;
    assert.equal(plan.allowsCurrentTurn(), true);
    const newPlan = new PlayerActionPlan(encounter.world, encounter.playerUnitIds, '结束回合');
    encounter.world.battleState.turnIndex = 1;
    assert.equal(newPlan.allowsCurrentTurn(), false);
    assert.equal(plan.allowsCurrentTurn(), false);
});

test('声明按最新行动顺序和当前下标推算授权轮次', async () => {
    const { encounter, plan } = fixture();
    const { world } = encounter;
    new BattleFlow(world).setTurnOrder(['unit_2', 'unit_3', 'unit_1', 'unit_4']);
    const result = await plan.execute('plan', {
        actions: [{ unitId: 'unit_2', instruction: '法师用火焰术攻击打手，然后结束回合' }],
    });
    assert.partialDeepStrictEqual(result.details, { actions: [{ unitId: 'unit_2', round: 2 }] });
    world.battleState.turnIndex = 0;
    assert.equal(plan.allowsCurrentTurn(), false);
    world.battleState.round = 2;
    assert.equal(plan.allowsCurrentTurn(), true);
});

test('延迟后旧消息无法通过补登记恢复授权，新消息可以操控回到末尾的角色', async () => {
    const { encounter } = fixture();
    const { world, playerUnitIds } = encounter;
    const flow = new BattleFlow(world);
    const input = '战士选择延迟行动';
    const plan = new PlayerActionPlan(world, playerUnitIds, input);
    flow.delayCurrentTurn();
    await assert.rejects(plan.execute('late-plan', {
        actions: [{ unitId: 'unit_1', instruction: input }],
    }), /请等待玩家输入/);
    world.battleState.turnIndex = world.battleState.turnOrder.length - 1;
    flow.advancePhase('turn_start');
    assert.equal(plan.allowsCurrentTurn(), false);
    assert.equal(new PlayerActionPlan(world, playerUnitIds, '战士结束回合').allowsCurrentTurn(), true);
});
