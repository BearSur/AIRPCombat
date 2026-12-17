import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import { BuffInstance } from '../../Battle/Unit/BuffInstance.js';
import { Equipment } from '../../Battle/Unit/equipment.js';
import { loadMapSeeds } from '../../Battle/terrain/index.js';
import { registerBlueprint } from '../../Battle/dynamicEntities/index.js';
import { World } from '../../Battle/World/World.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { createBattleTools } from './createBattleTools.js';
import { createObserverTools } from './createObserverTools.js';
import { MoveUnitTool } from './MoveUnitTool.js';
import { PreviewMovePathTool } from './previewMovePathTool.js';

test('预查返回真实路径、代价、借机者与危险格，不消耗 MOVE', async () => {
    const world = new World(new BattleMap(5, 2));
    loadMapSeeds(world, { surfaces: [{ name: '火焰', description: '灼伤', hazardLabel: '火焰', visual: {}, cells: [{ x: 2, y: 0 }, { x: 2, y: 1 }] }] });
    const [actor, , enemy] = createTestEncounter().world.units;
    assert.ok(actor && enemy);
    Object.assign(actor.gridPosition, { x: 0, y: 0 });
    Object.assign(enemy.gridPosition, { x: 0, y: 1 });
    world.units.push(actor, enemy);
    const tool = new PreviewMovePathTool(world);
    const preview = async (x: number, y: number) => read([tool], tool.name, { unitId: actor.id, x, y });
    actor.resources.MOVE!.current = 2;
    const before = JSON.stringify(world);
    const route = await preview(2, 0);
    assert.equal(route.reachable, true);
    assert.equal(route.withinCurrentMove, true);
    assert.equal(route.moveCost, 2);
    assert.equal(route.remainingMove, 2);
    assert.deepEqual(route.path, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]);
    assert.deepEqual(route.hazards, [{ x: 2, y: 0, items: [{ kind: 'surface', label: '火焰', detail: '灼伤' }] }]);
    assert.deepEqual(route.opportunityAttackers, [{ unitId: enemy.id, unitName: enemy.name, triggerFrom: { x: 1, y: 0 } }]);
    const farther = await preview(3, 0);
    assert.equal(farther.reachable, true);
    assert.equal(farther.withinCurrentMove, false);
    assert.equal(JSON.stringify(world), before);
    world.battleMap.grids[1]![2]!.height = 4;
    for (const [x, y, reason] of [[9, 1, /范围/], [0, 1, /占用/], [2, 1, /无可达/]] as const) {
        const blocked = await preview(x, y);
        assert.equal(blocked.reachable, false);
        assert.equal(blocked.withinCurrentMove, false);
        assert.match(blocked.blockedReason, reason);
        assert.deepEqual(blocked.path, []);
    }
    enemy.resources.HP!.current = 0;
    assert.equal((await preview(0, 1)).reachable, true);
    actor.resources.HP!.current = 0;
    assert.match((await preview(0, 0)).blockedReason, /倒下/);
    await assert.rejects(tool.execute('test', { unitId: 'unknown', x: 0, y: 0 }), /不存在/);
    await assert.rejects(preview(0.5, 1), /整数/);
});

async function read(tools: AgentTool[], name: string, params = {}) {
    const tool = tools.find(candidate => candidate.name === name)!;
    const result = await tool.execute('test', params);
    const block = result.content[0];
    assert.ok(block?.type === 'text');
    const parsed = JSON.parse(block.text);
    if (name !== 'get_world_state') assert.deepEqual(result.details, parsed);
    return parsed;
}

test('观测工具完整且寻路工具独立，三种视图仅公开敌方外观与伤势', async () => {
    const { world } = createTestEncounter();
    const [enemy, , ally] = world.units;
    assert.ok(enemy && ally);
    enemy.resources.HP!.current = 1;
    enemy.buffInstance.push(new BuffInstance({ id: 'frost', name: '寒霜', description: '秘密机制', remainingRounds: 2 }));
    enemy.equipments = [true, false].map(isEquipped => new Equipment({
        id: String(isEquipped), name: isEquipped ? '铁甲' : '暗器', type: '甲', slot: '身', isEquipped, description: '秘密机制',
    }));
    const open = createObserverTools(world);
    const scoped = createObserverTools(world, { viewerTeamId: ally.teamId });
    assert.deepEqual(open.map(tool => tool.name), ['get_world_state', 'get_battle_state', 'get_units',
        'get_map_region', 'query_area_targets', 'preview_move_path']);
    assert.ok(createBattleTools(world).some(tool => tool.name === 'preview_move_path'));
    for (const name of ['get_world_state', 'get_battle_state', 'get_units']) {
        const full = await read(open, name);
        const view = await read(scoped, name);
        assert.deepEqual(full.units[0].resources, enemy.resources);
        assert.deepEqual(view.units[2], full.units[2]);
        assert.deepEqual(view.units[0], {
            id: enemy.id, name: enemy.name, teamId: enemy.teamId, gridPosition: { ...enemy.gridPosition },
            buffs: ['寒霜'], equipments: ['铁甲'], injuryStatus: '濒死',
        });
        const allyView = await read(createObserverTools(world, { viewerTeamId: enemy.teamId }), name);
        assert.deepEqual(allyView.units[0], full.units[0]);
    }
    const requested = await read(scoped, 'get_units', { ids: [enemy.id], sections: ['skills', 'stats', 'items', 'resources'] });
    assert.equal(requested.units.length, 1);
    assert.deepEqual(requested.units, [(await read(scoped, 'get_world_state')).units[0]]);
    await assert.rejects(read(scoped, 'preview_move_path', { unitId: enemy.id, x: 0, y: 0 }), /己方/);
    const area = { actorId: ally.id, targeting: { mode: 'self', radius: 10 } };
    const hits = (await read(scoped, 'query_area_targets', area)).results[0].coveredUnits;
    const { current, max } = ally.resources.HP!;
    assert.deepEqual(hits.find((hit: { id: string }) => hit.id === ally.id).hp, { current, max });
    const visibleEnemy = hits.find((hit: { id: string }) => hit.id === enemy.id);
    assert.equal('hp' in visibleEnemy, false);
    assert.equal(visibleEnemy.injuryStatus, '濒死');
    await assert.rejects(read(scoped, 'query_area_targets', { actorId: enemy.id, skillId: 'secret' }), /己方/);
});

test('阵营世界视图仅转发公共地形字段，排除实体蓝图', async () => {
    const world = new World(new BattleMap(2, 2));
    registerBlueprint(world.dynamicEntities.blueprints.skills, {
        blueprintKey: 'secret', name: '秘密招式', type: '主动', description: '秘密', target: '敌方', range: '1', cost: '动作', effect: '造成伤害',
    });
    loadMapSeeds(world, { props: [{ name: '掩体', gridPosition: { x: 1, y: 0 } }] });
    const open = await read(createObserverTools(world), 'get_world_state');
    assert.ok(open.blueprints);
    const scoped = await read(createObserverTools(world, { viewerTeamId: 'A' }), 'get_world_state');
    assert.equal('blueprints' in scoped, false);
    assert.deepEqual(scoped.props, open.props);
});

test('回合结束切换单位时清零本回合斜步计数，下轮 turn_start 预查不残留旧奇偶', async () => {
    const world = new World(new BattleMap(6, 6));
    const [first, , second] = createTestEncounter().world.units;
    assert.ok(first && second);
    Object.assign(first.gridPosition, { x: 0, y: 0 });
    Object.assign(second.gridPosition, { x: 5, y: 5 });
    world.units.push(first, second);
    const flow = new BattleFlow(world);
    flow.startBattle([first.id, second.id]);
    flow.advancePhase('acting');

    const move = new MoveUnitTool(world);
    const previewTool = new PreviewMovePathTool(world);
    await move.execute('r1_diag', { unitId: first.id, x: 1, y: 1 });
    assert.equal(world.battleState.turnDiagonalSteps?.[first.id], 1);

    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    assert.equal(world.battleState.turnDiagonalSteps?.[first.id], undefined);

    flow.advancePhase('acting');
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    assert.equal(world.battleState.round, 2);
    assert.equal(world.battleState.phase, 'turn_start');
    assert.equal(flow.currentUnitId, first.id);

    // 处于新回合 turn_start（尚未进入 acting）时预查斜步，应按第 1 次斜步（1 MOVE）计费而非残留第 2 次斜步（2 MOVE）。
    const preview = await read([previewTool], previewTool.name, { unitId: first.id, x: 2, y: 2 });
    assert.equal(preview.reachable, true);
    assert.equal(preview.moveCost, 1);
    assert.equal(preview.diagonalStepsAdded, 1);
    assert.equal(preview.endDiagonalSteps, 1);
});
