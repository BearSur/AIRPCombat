import { assert, test } from '../../../test/testApi.js';
import { createTestEncounter } from '../../../test/fixtures/createTestEncounter.js';
import { createBattleTools } from '../../../Agent/tools/createBattleTools.js';
import { createGetWorldStateTool } from '../../../Agent/tools/getWorldStateTool.js';
import { buildCompactWorldState } from '../../../Agent/tools/mapHeightView.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from '../../../web/battlePageSession.js';
import { Item } from '../../Unit/item.js';
import { Skill } from '../../Unit/skill.js';
import { BattleFlow } from '../../BattleFlow.js';
import { availableBuiltinIds, createBuiltinPlugins, resolveModBundle } from '../../mods/index.js';
import { World } from '../../World/World.js';
import { WorldSnapshot } from '../../World/WorldSnapshot.js';
import { BattleMap } from '../../World/BattleMap.js';
import { findFastestPath } from '../../World/pathfinding.js';
import { loadMapSeeds, terrainState } from './state.js';
import { pluginId } from './types.js';

const exampleUrl = new URL('../../../../../../mods/examples/swamp-quicksand.example.json', import.meta.url);
const example = (await import(exampleUrl.href, { with: { type: 'json' } })).default;
const a = { x: 0, y: 0 }, b = { x: 1, y: 0 }, c = { x: 2, y: 0 };
const bundle = resolveModBundle({ enabledPluginIds: [pluginId], mods: [{ package: example }] }, availableBuiltinIds);

function fixture(enabled = true, map = new BattleMap(6, 1)) {
    const encounter = createTestEncounter();
    const plugins = createBuiltinPlugins(enabled ? [pluginId] : [], bundle);
    const world = new World(map, undefined, plugins, enabled ? bundle : undefined);
    const actor = encounter.world.units[0]!;
    Object.assign(actor.gridPosition, a);
    world.units.push(actor);
    const host = world.pluginHost;
    const external = host.collectExternalTools(world);
    const operations = host.collectOperationTools(world);
    async function run(name: string, args: Record<string, unknown>) {
        const entry = [...external, ...operations].find(entry => entry.tool.name === name)!;
        return (await entry.tool.execute('test', args)).details;
    }
    return { world, actor, external, operations, run, encounter: { ...encounter, world, turnOrder: [actor.id] } };
}

test('插件默认关闭，地图种子、工具与快照按局隔离', () => {
    const off = fixture(false);
    const on = fixture();
    const seeds = { terrains: [{ ...a, terrain: 'wood' }], props: [{ presetKey: 'ice_wall', gridPosition: b }] };
    loadMapSeeds(off.world, seeds);
    loadMapSeeds(on.world, seeds);
    assert.deepEqual(off.external, []);
    assert.deepEqual(off.operations, []);
    assert.deepEqual(off.world.pluginHost.serializeCatalog(off.world), {});
    assert.deepEqual(off.world.pluginHost.serializeClientState(off.world), {});
    assert.equal(off.world.pluginStates.size, 0);
    assert.deepEqual(on.external.map(entry => entry.tool.name), ['preview_move_path']);
    assert.equal(on.external[0]?.activityLabel, '规划移动路径');
    assert.equal(on.operations.length, 7);
    assert.ok(on.operations.every(entry => entry.isActionEffect === true && entry.activityLabel));
    assert.equal(terrainState(on.world)!.terrainByCell.get('0,0'), 'wood');
    assert.equal(findFastestPath(on.world, on.actor, c).reachable, false);
    assert.equal(findFastestPath(off.world, off.actor, c).reachable, true);
});

test('MOD 预设贯通工具、寻路、AI 裁切视野与可 JSON 化前端快照', async () => {
    const { world, actor, run } = fixture(true, new BattleMap(300, 1));
    const host = world.pluginHost;
    assert.equal(bundle.mods[0]?.status, 'loaded');
    assert.ok(bundle.battlePromptPatches[0]?.customEntries?.length);
    assert.equal('terrainLegend' in buildCompactWorldState(world), false);
    await run('set_terrain', { terrainId: 'swamp:quicksand', cells: [a, b, b] });
    const [route, same] = await run('preview_move_path', { unitId: actor.id, from: c, targets: [b, c] });
    assert.deepEqual(route.path, [c, b]);
    assert.equal(route.moveCost, 3);
    assert.equal(route.hazards[0].items[0].label, '流沙下陷');
    assert.equal(same.moveCost, 0);
    const far = { x: 299, y: 0 };
    await run('set_terrain', { terrainId: 'lava', cells: [far] });
    const effect = { 检定: '抵抗瘴气' };
    await run('set_surface_effect', { type: 'swamp:miasma', cells: [b, far], effect });
    await run('spawn_prop', { presetKey: 'swamp:totem', positions: [b], specialRules: effect });
    const read = await createGetWorldStateTool(world).execute('read', {});
    const block = read.content[0]!;
    assert.ok(block.type === 'text');
    const view = JSON.parse(block.text);
    assert.deepEqual(view.terrainLegend.map((entry: { symbol: string }) => entry.symbol), ['q', '.']);
    assert.equal(view.terrainRegions[0].grid, 'qq.....');
    assert.equal(view.units[0].groundTerrain, 'swamp:quicksand');
    assert.deepEqual(view.surfaceEffects[0].cells, [b, far]);
    assert.equal(view.props[0].name, '沼泽图腾');
    const catalog = JSON.parse(JSON.stringify(host.serializeCatalog(world)))[pluginId];
    assert.deepEqual(Object.values(catalog).map(entries => Object.keys(entries as object).length), [9, 11, 8]);
    assert.equal(catalog.terrains['swamp:quicksand'].visual.color, '#c2a25d');
    assert.equal(catalog.surfaceEffects['swamp:miasma'].rules, '进入时进行抗毒检定');
    assert.equal(catalog.propPresets['swamp:totem'].interactive, true);
    const snapshot = JSON.parse(JSON.stringify(host.serializeClientState(world)))[pluginId];
    assert.deepEqual(snapshot.terrains[0], { ...a, terrainId: 'swamp:quicksand' });
    assert.deepEqual(snapshot.surfaceEffects[0].cells, [b, far]);
    assert.deepEqual(snapshot.surfaceEffects[0].effect, effect);
    assert.deepEqual(snapshot.props[0].specialRules, effect);
});

test('七个工具执行参数校验；局部擦除、永久地形还原与成组移除生效', async () => {
    const { run, world, actor } = fixture();
    const state = terrainState(world)!;
    await assert.rejects(run('preview_move_path', { unitId: actor.id, targets: [a, b, c, a, b] }));
    await assert.rejects(run('set_terrain', { terrainId: 'bad', cells: [a] }));
    await assert.rejects(run('set_surface_effect', { type: 'wrong', cells: [a] }));
    await assert.rejects(run('remove_surface_effect', {}));
    await assert.rejects(run('spawn_prop', { presetKey: 'bad', positions: [a] }));
    await assert.rejects(run('update_prop', { propId: 'unknown', hp: { current: -1, max: 5 } }));
    await assert.rejects(run('remove_prop', { propId: 'x', groupId: 'y' }));
    await assert.rejects(run('spawn_prop', { presetKey: 'lever', positions: [b, { x: 10, y: 0 }] }));
    assert.equal(state.props.length, 0);
    await run('set_terrain', { terrainId: 'difficult', cells: [b] });
    const rubble = await run('set_surface_effect', { type: 'rubble', cells: [a, b] });
    await run('set_surface_effect', { type: 'web', cells: [b] });
    assert.equal(findFastestPath(world, actor, b).moveCost, 2);
    await run('remove_surface_effect', { surfaceId: rubble.id, cells: [a] });
    assert.deepEqual(state.surfaceEffects[0]?.cells, [b]);
    await run('remove_surface_effect', { cells: [b] });
    assert.deepEqual(state.surfaceEffects, []);
    await run('set_terrain', { terrainId: 'normal', cells: [b] });
    assert.equal(state.terrainByCell.size, 0);
    const props = await run('spawn_prop', { presetKey: 'ice_wall', groupId: 'wall', positions: [a, b, c] });
    await run('update_prop', { propId: props[0].id, hp: { current: 3, max: 20 }, blocksMovement: false });
    assert.equal(state.props[0]?.hp?.current, 3);
    await run('remove_prop', { propId: props[0].id });
    assert.deepEqual((await run('remove_prop', { groupId: 'wall' })).removed, props.slice(1).map((p: { id: string }) => p.id));
    assert.equal(state.props.length, 0);
});

test('同一 operation 中途失败，完整恢复实体、双 Map、坐标、HP 和 ID 序列', async () => {
    const { run, world } = fixture();
    const state = terrainState(world)!;
    await run('set_surface_effect', { type: 'ice', cells: [a], specialRules: { 行走: '检定' } });
    await run('spawn_prop', { presetKey: 'boulder', positions: [b], effect: { 撞击: '伤害' } });
    const prop = state.props[0]!, surface = state.surfaceEffects[0]!;
    const { hp, effect, gridPosition } = prop;
    const { cells, specialRules } = surface;
    const snapshot = new WorldSnapshot(world);
    hp!.current = 0;
    effect.clear();
    gridPosition.x = 5;
    cells[0]!.x = 2;
    specialRules.clear();
    snapshot.restore();
    assert.equal(hp!.current, 25);
    assert.equal(effect.get('撞击'), '伤害');
    assert.equal(gridPosition.x, 1);
    assert.deepEqual(cells, [a]);
    assert.equal(specialRules.get('行走'), '检定');
    const before = world.pluginHost.serializeClientState(world);
    const call = (tool: string, args: object) => ({ tool, arguments: args });
    const execute = createBattleTools(world).find(tool => tool.name === 'execute_operations')!;
    const result = await execute.execute('batch', { operations: [{ name: '改变战场', calls: [
        call('set_terrain', { terrainId: 'lava', cells: [a] }),
        call('update_prop', { propId: prop.id, gridPosition: c, hp: { max: 3, current: 1 }, effect: {} }),
        call('set_surface_effect', { surfaceId: surface.id, cells: [c], specialRules: {} }),
        call('remove_prop', { propId: prop.id }), call('remove_surface_effect', { surfaceId: surface.id }),
        call('spawn_prop', { presetKey: 'lever', positions: [b] }),
        call('remove_prop', { propId: 'missing' }),
    ] }] });
    assert.equal(result.details.status, 'rolled_back');
    assert.match(result.details.error, /没有匹配的物件/);
    assert.deepEqual(world.pluginHost.serializeClientState(world), before);
    assert.equal(state.props[0], prop);
    assert.equal(prop.hp, hp);
    assert.equal(prop.gridPosition, gridPosition);
    assert.equal(prop.effect, effect);
    assert.equal(state.surfaceEffects[0], surface);
    assert.equal(surface.cells, cells);
    assert.equal(surface.specialRules, specialRules);
    assert.equal(world.idGenerator.next('prop'), 'prop_2');
});

test('延迟回合跳过倒计时；无主、离场和阵亡来源跨轮到期，存活来源在自己回合到期', async () => {
    const { world, actor, run } = fixture();
    const flow = new BattleFlow(world);
    const dead = createTestEncounter().world.units[1]!;
    dead.resources.HP!.current = 0;
    world.units.push(dead);
    flow.startBattle([actor.id]);
    for (const sourceId of [actor.id, undefined, 'absent', dead.id]) {
        const owner = sourceId ? { sourceId } : {};
        await run('set_surface_effect', { ...owner, type: 'fire', cells: [a], remainingRounds: 1 });
        await run('spawn_prop', { ...owner, presetKey: 'lever', positions: [a], remainingRounds: 1 });
    }
    await run('spawn_prop', { presetKey: 'lever', positions: [c] });
    world.battleState.delayedUnitIds = [actor.id];
    const delayed = {};
    flow.advancePhase('acting', delayed);
    assert.ok(!('expiredProps' in delayed) && !('expiredSurfaces' in delayed));
    flow.advancePhase('turn_end');
    const round = {};
    flow.advancePhase('turn_start', round);
    assert.deepEqual(round, { expiredProps: ['prop_2', 'prop_3', 'prop_4'], expiredSurfaces: ['surface_2', 'surface_3', 'surface_4'] });
    const start: Record<string, unknown> = {};
    flow.advancePhase('acting', start);
    assert.deepEqual(start.expiredProps, ['prop_1']);
    assert.deepEqual(start.expiredSurfaces, ['surface_1']);
    assert.deepEqual(terrainState(world)!.props.map(prop => prop.remainingRounds), [null]);
});

test('网页物件选靶、相邻交互、不可达移动和路径附注使用本局插件状态', async () => {
    const { world, actor, encounter, run } = fixture();
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);
    flow.advancePhase('acting');
    actor.items.push(new Item({ id: 'test_item', name: '酸液瓶', description: '腐蚀物件' }));
    const basic = new Skill({ ...actor.skills[0]!, kind: 'basicAttack', id: 'basic', name: '普攻' });
    actor.skills.push(basic);
    const [lever, far] = await run('spawn_prop', { presetKey: 'lever', positions: [b, c], hp: { current: 8, max: 10 } });
    await run('spawn_prop', { presetKey: 'bear_trap', positions: [b] });
    await run('set_terrain', { terrainId: 'deep_water', cells: [c] });
    await run('set_surface_effect', { type: 'fire', cells: [b] });
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        recordPlayerInput: text => prompts.push(text),
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
    });
    const act = (action: object) => session.act(session.view.revision, parseBattleAction(action, world.pluginHost));
    const bad = (err: unknown) => err instanceof WebBattleError && err.status === 400;
    await assert.rejects(act({ kind: 'move', ...c }), bad);
    await assert.rejects(act({ kind: 'interact', propId: far.id }), bad);
    const target = { kind: 'prop', propId: lever.id };
    const skillId = actor.skills[0]!.id;
    await assert.rejects(act({ kind: 'skill', skillId, target: { ...target, propId: 'missing' } }), bad);
    await act({ kind: 'skill', skillId, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*prop_1.*1, 0.*HP 8\/10.*相邻时可拉动/);
    await act({ kind: 'skill', skillId: basic.id, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*使用「普攻」/);
    await act({ kind: 'item', itemId: actor.items[0]!.id, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*prop_1.*HP 8\/10.*使用物品/);
    await act({ kind: 'interact', propId: lever.id });
    assert.match(prompts.at(-1)!, /拉动机关/);
    await act({ kind: 'move', ...b });
    assert.match(prompts.at(-1)!, /1 MOVE.*火焰灼烧.*捕兽夹陷阱.*潜在借机攻击者/);
    await session.close();
});

test('多层 MOD 覆盖保留默认外观，沿途借机名单与静态危险独立报告', () => {
    const mods = ['#123456', '#abcdef'].map(color => ({ package: {
        manifest: { id: color.slice(1), name: '木地板', version: '1' },
        contributes: { terrains: [{ id: 'wood', visual: { color }, extraMoveCost: 3 }] },
    } }));
    const layers = resolveModBundle({ enabledPluginIds: [pluginId], mods }, availableBuiltinIds);
    const world = new World(new BattleMap(4, 1), undefined, createBuiltinPlugins([pluginId], layers));
    const [actor, , enemy] = createTestEncounter().world.units;
    assert.ok(actor && enemy);
    Object.assign(actor.gridPosition, b);
    Object.assign(enemy.gridPosition, a);
    world.units.push(actor, enemy);
    loadMapSeeds(world, { terrains: [{ ...c, terrain: 'wood' }] });
    const wood = terrainState(world)!.terrains.wood!;
    assert.deepEqual(wood.visual, { color: '#abcdef', opacity: 0.4 });
    assert.ok(Object.isFrozen(wood.visual));
    const route = findFastestPath(world, actor, c);
    assert.equal(route.moveCost, 4);
    assert.equal(route.hazards[0]?.items[0]?.label, '木质地面');
    assert.deepEqual(route.opportunityAttackers, [{ unitId: enemy.id, unitName: enemy.name, triggerFrom: b }]);
});

test('玩家圆形和直线指令包含覆盖的物件、地表交集和特殊地形计数', async () => {
    const { world, actor, encounter, run } = fixture();
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);
    flow.advancePhase('acting');
    const far = { x: 5, y: 0 };
    await run('spawn_prop', { presetKey: 'barrel_bomb', positions: [b] });
    await run('spawn_prop', { presetKey: 'lever', positions: [far] });
    await run('set_surface_effect', { type: 'oil', cells: [c, far] });
    await run('set_terrain', { terrainId: 'foliage', cells: [b, c, far] });
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        recordPlayerInput: text => prompts.push(text),
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
    });
    for (const shape of ['circle', 'line'] as const) {
        const item = new Item({ id: shape, name: '火球', description: '', targeting: { mode: 'area', shape, radius: 2 } });
        actor.items.push(item);
        await session.act(session.view.revision, { kind: 'item', itemId: item.id, target: { kind: 'cell', ...b } });
        const prompt = prompts.at(-1)!;
        assert.match(prompt, /范围内场景物件：黑火药桶（prop_1，位置 \(1, 0\).*HP 10\/10.*阻挡移动.*被引燃时爆炸/);
        assert.match(prompt, /范围内动态地表：油渍（.*覆盖 1 格，遇火点燃/);
        assert.match(prompt, /范围内特殊地形：草丛（2 格，提供轻度隐蔽，可点燃/);
        assert.doesNotMatch(prompt, /普通地面|机关拉杆/);
    }
    await session.close();
});

test('推挤读取物件实例的可推动属性，并用三维距离校验相邻', async () => {
    const { world, actor, encounter, run } = fixture();
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);
    flow.advancePhase('acting');
    const shove = new Skill({ ...actor.skills[0]!, id: 'shove', name: '推挤', kind: 'shove' });
    actor.skills.push(shove);
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        recordPlayerInput: text => prompts.push(text),
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
    });
    const push = (propId: string) => session.act(session.view.revision, {
        kind: 'skill', skillId: shove.id, target: { kind: 'prop', propId },
    });
    const bad = (message: string) => (err: unknown) =>
        err instanceof WebBattleError && err.status === 400 && err.message === message;
    const spawn = async (presetKey: string, pushable?: boolean) =>
        (await run('spawn_prop', { presetKey, positions: [b], ...(pushable !== undefined && { pushable }) }))[0];
    for (const prop of [await spawn('boulder'), await spawn('barrel_bomb'), await spawn('lever', true)]) {
        await push(prop.id);
        assert.match(prompts.at(-1)!, new RegExp(prop.name + '.*' + prop.id));
        assert.match(prompts.at(-1)!, /扣除 1 BONUS_ACTION.*力量调整值 2.*力量检定.*方向 \(1, 0\).*基础位移 2 格.*update_prop.*gridPosition.*碾压.*滚落.*碰撞.*爆炸/);
    }
    for (const prop of [await spawn('ice_wall'), await spawn('lever'), await spawn('boulder', false)]) {
        await assert.rejects(push(prop.id), bad('该物件无法被推挤移动'));
    }
    const snapshot = JSON.parse(JSON.stringify(session.view.extensions))[pluginId];
    assert.deepEqual(snapshot.props.map((prop: { pushable: boolean }) => prop.pushable),
        [true, true, true, false, false, false]);
    await assert.rejects(push('missing'), bad('目标物件不存在'));
    const [far] = await run('spawn_prop', { presetKey: 'boulder', positions: [c] });
    await assert.rejects(push(far.id), bad('推挤只能对相邻 1 格内的物件使用'));
    world.battleMap.grids[b.y]![b.x]!.height = 2;
    await assert.rejects(push(snapshot.props[0].id), bad('推挤只能对相邻 1 格内的物件使用'));
    assert.equal(prompts.length, 3);
    await session.close();
});
