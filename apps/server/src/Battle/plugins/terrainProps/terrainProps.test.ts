import { assert, test } from '../../../test/testApi.js';
import { createTestEncounter } from '../../../test/fixtures/createTestEncounter.js';
import { createBattleTools } from '../../../Agent/tools/createBattleTools.js';
import { createGetWorldStateTool } from '../../../Agent/tools/getWorldStateTool.js';
import { parsePropIconCatalog, propIconCatalog } from '../../content/propIconCatalog.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from '../../../web/battlePageSession.js';
import { Item } from '../../Unit/item.js';
import { Skill } from '../../Unit/skill.js';
import { createBattleFlowTools } from '../../../Agent/tools/battleFlowTools.js';
import { BattleFlow } from '../../BattleFlow.js';
import { availableBuiltinIds, createBuiltinPlugins, resolveModBundle } from '../../mods/index.js';
import { World } from '../../World/World.js';
import { WorldSnapshot } from '../../World/WorldSnapshot.js';
import { BattleMap } from '../../World/BattleMap.js';
import { loadBattleMap } from '../../World/mapCatalog.js';
import { findFastestPath } from '../../World/pathfinding.js';
import { evaluateJumpInWorld } from '../../World/radiusHelper.js';
import { collectAreaTerrainFacts } from './areaQuery.js';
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

test('图标清单允许空数组，校验 ID、图片文件名、名称与标签', () => {
    const icon = { id: 'oak-barrel', file: 'oak.webp', name: '木桶', tags: ['木桶'] };
    assert.deepEqual(parsePropIconCatalog([]), []);
    assert.deepEqual(parsePropIconCatalog([icon]), [icon]);
    assert.throws(() => parsePropIconCatalog([icon, icon]), /重复/);
    for (const invalid of [{ id: 'Oak Barrel' }, { file: 'oak.svg' }, { file: '../oak.png' },
        { name: ' ' }, { tags: [] }, { tags: [' '] }]) {
        assert.throws(() => parsePropIconCatalog([{ ...icon, ...invalid }]), /格式无效/);
    }
});

test('插件默认关闭，地图种子、工具与快照按局隔离', () => {
    const off = fixture(false);
    const on = fixture();
    const seeds = { surfaces: [{ name: '木地板', description: '可燃', cells: [a], visual: {} }], props: [{ name: '冰墙', blocksMovement: true, gridPosition: b }] };
    loadMapSeeds(off.world, seeds);
    loadMapSeeds(on.world, seeds);
    assert.deepEqual(off.external, []);
    assert.deepEqual(off.operations, []);
    assert.deepEqual(off.world.pluginHost.serializeCatalog(off.world), {});
    assert.deepEqual(off.world.pluginHost.serializeClientState(off.world), {});
    assert.equal(off.world.pluginStates.size, 0);
    assert.deepEqual(on.external.map(entry => entry.tool.name), ['preview_move_path']);
    assert.equal(on.external[0]?.activityLabel, '规划移动路径');
    assert.deepEqual(on.operations.map(({ tool }) => tool.name), [
        'set_surface_effect', 'remove_surface_effect', 'spawn_prop', 'update_prop', 'remove_prop', 'remove_unit',
    ]);
    assert.ok(on.operations.every(entry => entry.isActionEffect === true && entry.activityLabel));
    assert.equal(terrainState(on.world)!.surfaceEffects[0]?.fromMap, true);
    assert.equal(findFastestPath(on.world, on.actor, c).reachable, false);
    assert.equal(findFastestPath(off.world, off.actor, c).reachable, true);
});

test('测试地图按清单载入七片地表、成组冰墙和具名拉杆', () => {
    const { battleMap, seeds } = loadBattleMap('sandbox_lab');
    const { world } = fixture(true, battleMap);
    loadMapSeeds(world, seeds);
    const { surfaceEffects, props } = terrainState(world)!;
    assert.equal(surfaceEffects.length, 7);
    assert.ok(surfaceEffects.every(surface => surface.fromMap && surface.remainingRounds === null));
    assert.equal(surfaceEffects.flatMap(surface => surface.cells).length, 32);
    assert.equal(surfaceEffects.find(surface => surface.name === '深水')?.passable, false);
    assert.equal(props.length, 15);
    const walls = props.filter(prop => prop.groupId === 'north_ice_wall');
    assert.equal(walls.length, 3);
    assert.ok(walls.every(wall => wall.blocksLineOfSight && wall.blocksMovement));
    assert.equal(props.find(prop => prop.name === '冰墙解封拉杆')?.blocksMovement, false);
});

test('地图地表与新建地表共同参与寻路并下发给 AI 和前端', async () => {
    const { world, actor, run } = fixture(true, new BattleMap(300, 1));
    const host = world.pluginHost;
    assert.equal(bundle.mods[0]?.status, 'loaded');
    assert.ok(bundle.battlePromptPatches[0]?.customEntries?.length);
    loadMapSeeds(world, { surfaces: [{
        name: '流沙', description: '缓慢通行', extraMoveCost: 2, hazardLabel: '流沙下陷', visual: {}, cells: [a, b, b],
    }] });
    const [route, same] = await run('preview_move_path', { unitId: actor.id, from: c, targets: [b, c] });
    assert.deepEqual(route.path, [c, b]);
    assert.equal(route.moveCost, 3);
    assert.equal(route.hazards[0].items[0].label, '流沙下陷');
    assert.equal(same.moveCost, 0);
    const far = { x: 299, y: 0 };
    const effect = { 检定: '抵抗瘴气' };
    await run('set_surface_effect', { name: '毒瘴', cells: [b, far], effect });
    await run('spawn_prop', { name: '沼泽图腾', positions: [b], specialRules: effect });
    const read = await createGetWorldStateTool(world).execute('read', {});
    const block = read.content[0]!;
    assert.ok(block.type === 'text');
    const view = JSON.parse(block.text);
    assert.ok(!('terrainLegend' in view) && !('terrainRegions' in view));
    assert.deepEqual(view.surfaceEffects[0].cells, [a, b]);
    assert.deepEqual(view.surfaceEffects[1].cells, [b, far]);
    assert.equal(view.props[0].name, '沼泽图腾');
    assert.deepEqual(host.serializeCatalog(world)[pluginId], { propIcons: propIconCatalog });
    const snapshot = JSON.parse(JSON.stringify(host.serializeClientState(world)))[pluginId];
    assert.ok(!('terrains' in snapshot));
    assert.equal(snapshot.surfaceEffects[0].fromMap, true);
    assert.ok(!snapshot.surfaceEffects[1].fromMap);
    assert.deepEqual(snapshot.surfaceEffects[1].effect, effect);
    assert.deepEqual(snapshot.props[0].specialRules, effect);
});

test('工具校验参数，叠加地表消耗，支持局部擦除和成组移除', async () => {
    const { run, world, actor } = fixture();
    const state = terrainState(world)!;
    await assert.rejects(run('preview_move_path', { unitId: actor.id, targets: [a, b, c, a, b] }));
    await assert.rejects(run('set_surface_effect', { cells: [a] }), /name/);
    await assert.rejects(run('set_surface_effect', { type: 'wrong', name: '非法字段', cells: [a] }));
    await assert.rejects(run('remove_surface_effect', {}));
    await assert.rejects(run('spawn_prop', { presetKey: 'bad', name: '非法字段', positions: [a] }));
    await assert.rejects(run('update_prop', { propId: 'unknown', hp: { current: -1, max: 5 } }));
    await assert.rejects(run('remove_prop', { propId: 'x', groupId: 'y' }));
    await assert.rejects(run('spawn_prop', { name: '机关拉杆', positions: [b, { x: 10, y: 0 }] }));
    assert.equal(state.props.length, 0);
    const rubble = await run('set_surface_effect', { name: '碎石', extraMoveCost: 2, cells: [a, b] });
    await run('set_surface_effect', { name: '蛛网', extraMoveCost: 1, cells: [b] });
    assert.equal(findFastestPath(world, actor, b).moveCost, 4);
    await run('remove_surface_effect', { surfaceId: rubble.id, cells: [a] });
    assert.deepEqual(state.surfaceEffects[0]?.cells, [b]);
    await run('remove_surface_effect', { cells: [b] });
    assert.deepEqual(state.surfaceEffects, []);
    const props = await run('spawn_prop', { name: '冰墙', blocksMovement: true, groupId: 'wall', visual: { iconKey: 'wall' }, positions: [a, b, c] });
    const updated = await run('update_prop', {
        propId: props[0].id, name: '残墙', description: '墙面开裂', hp: { current: 3, max: 20 },
        blocksMovement: false, blocksLineOfSight: true, visual: { imageUrl: 'wall.png' },
    });
    assert.deepEqual(updated.visual, { iconKey: 'wall', imageUrl: 'wall.png' });
    assert.equal(updated.blocksLineOfSight, true);
    assert.equal(updated.name, '残墙');
    assert.equal(updated.description, '墙面开裂');
    assert.equal(state.props[0]?.hp?.current, 3);
    await run('remove_prop', { propId: props[0].id });
    assert.deepEqual((await run('remove_prop', { groupId: 'wall' })).removed, props.slice(1).map((p: { id: string }) => p.id));
    assert.equal(state.props.length, 0);
});

test('同一 operation 中途失败，完整恢复实体、双 Map、坐标、HP 和 ID 序列', async () => {
    const { run, world } = fixture();
    const state = terrainState(world)!;
    await run('set_surface_effect', { name: '冰面', cells: [a], specialRules: { 行走: '检定' } });
    await run('spawn_prop', { name: '滚石', pushable: true, hp: { current: 25, max: 25 }, positions: [b], effect: { 撞击: '伤害' } });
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
        call('set_surface_effect', { name: '岩浆', cells: [a] }),
        call('update_prop', { propId: prop.id, gridPosition: c, hp: { max: 3, current: 1 }, effect: {} }),
        call('set_surface_effect', { surfaceId: surface.id, cells: [c], specialRules: {} }),
        call('remove_prop', { propId: prop.id }), call('remove_surface_effect', { surfaceId: surface.id }),
        call('spawn_prop', { name: '机关拉杆', positions: [b] }),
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
        await run('set_surface_effect', { ...owner, name: '燃烧', description: '遇水熄灭', hazardLabel: '火焰灼烧', cells: [a], remainingRounds: 1 });
        await run('spawn_prop', { ...owner, name: '机关拉杆', positions: [a], remainingRounds: 1 });
    }
    await run('spawn_prop', { name: '机关拉杆', positions: [c] });
    world.battleState.delayedUnitIds = [actor.id];
    const delayed = {};
    flow.advancePhase('acting', delayed);
    assert.ok(!('expiredProps' in delayed) && !('expiredSurfaces' in delayed));
    flow.advancePhase('turn_end');
    const round = {};
    flow.advancePhase('turn_start', round);
    const prop = (n: number) => ({ id: 'prop_' + n, name: '机关拉杆', description: '', gridPosition: a });
    const surface = (n: number) => ({ id: 'surface_' + n, name: '燃烧', description: '遇水熄灭', cells: [a] });
    assert.deepEqual(round, { expiredProps: [2, 3, 4].map(prop), expiredSurfaces: [2, 3, 4].map(surface) });
    const advance = createBattleFlowTools(world).find(tool => tool.name === 'advance_phase')!;
    const { details: start } = await advance.execute('start', { toPhase: 'acting' });
    assert.deepEqual(start.expiredProps, [prop(1)]);
    assert.deepEqual(start.expiredSurfaces, [surface(1)]);
    assert.equal(terrainState(world)!.surfaceEffects.length, 0);
    assert.deepEqual(terrainState(world)!.props.map(prop => prop.remainingRounds), [null]);
});

test('网页物件选靶、相邻交互、不可达移动和路径附注使用本局插件状态', async () => {
    const { world, actor, encounter, run } = fixture();
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);
    flow.advancePhase('acting');
    actor.items.push(new Item({ id: 'test_item', name: '酸液瓶', description: '腐蚀物件' }));
    const basic = new Skill({ ...actor.skills[0]!, kind: 'basicAttack', id: 'basic', name: '普攻' });
    const interact = new Skill({ ...actor.skills[0]!, kind: 'interact', id: 'interact', name: '交互', costSpec: { action: 'BONUS_ACTION' } });
    actor.skills.push(basic, interact);
    const [lever, far] = await run('spawn_prop', { name: '机关拉杆', description: '相邻时可拉动', positions: [b, c], hp: { current: 8, max: 10 } });
    await run('spawn_prop', { name: '捕兽夹', hazardLabel: '捕兽夹陷阱', positions: [b] });
    await run('set_surface_effect', { name: '深水', passable: false, cells: [c] });
    await run('set_surface_effect', { name: '燃烧', description: '遇水熄灭', hazardLabel: '火焰灼烧', cells: [b] });
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        recordPlayerInput: text => prompts.push(text),
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
    });
    const act = (action: object) => session.act(session.view.revision, parseBattleAction(action, world.pluginHost));
    const bad = (err: unknown) => err instanceof WebBattleError && err.status === 400;
    await assert.rejects(act({ kind: 'move', ...c }), bad);
    await assert.rejects(act({ kind: 'skill', skillId: interact.id, target: { kind: 'prop', propId: far.id } }), bad);
    await assert.rejects(act({ kind: 'skill', skillId: interact.id, target: { kind: 'cell', ...b } }), bad);
    const target = { kind: 'prop', propId: lever.id };
    const skillId = actor.skills[0]!.id;
    await assert.rejects(act({ kind: 'skill', skillId, target: { ...target, propId: 'missing' } }), bad);
    await act({ kind: 'skill', skillId, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*prop_1.*1, 0.*HP 8\/10.*相邻时可拉动/);
    await act({ kind: 'skill', skillId: basic.id, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*使用「普攻」/);
    await act({ kind: 'item', itemId: actor.items[0]!.id, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*prop_1.*HP 8\/10.*使用物品/);
    await act({ kind: 'skill', skillId: interact.id, target });
    assert.match(prompts.at(-1)!, /机关拉杆.*kind=interact.*BONUS_ACTION/);
    await act({ kind: 'move', ...b });
    assert.match(prompts.at(-1)!, /1 MOVE.*火焰灼烧.*捕兽夹陷阱.*潜在借机攻击者/);
    await session.close();
});

test('地图地表更新和擦除保留来源，移动同时报告危险与借机者', async () => {
    const { world, run } = fixture();
    world.units.length = 0;
    const [actor, , enemy] = createTestEncounter().world.units;
    assert.ok(actor && enemy);
    Object.assign(actor.gridPosition, b);
    Object.assign(enemy.gridPosition, a);
    world.units.push(actor, enemy);
    loadMapSeeds(world, { surfaces: [{ name: '木质地面', description: '', cells: [c], visual: {} }] });
    const wood = terrainState(world)!.surfaceEffects[0]!;
    const updated = await run('set_surface_effect', {
        surfaceId: wood.id, cells: [c], extraMoveCost: 3, hazardLabel: '木质地面', visual: { color: '#abcdef' },
    });
    assert.equal(updated.fromMap, true);
    assert.deepEqual(updated.visual, { color: '#abcdef', opacity: 0.45 });
    const route = findFastestPath(world, actor, c);
    assert.equal(route.moveCost, 4);
    assert.equal(route.hazards[0]?.items[0]?.label, '木质地面');
    assert.deepEqual(route.opportunityAttackers, [{ unitId: enemy.id, unitName: enemy.name, triggerFrom: b }]);
    await run('remove_surface_effect', { surfaceId: wood.id });
    assert.equal(findFastestPath(world, actor, c).moveCost, 1);
});

test('玩家圆形和直线指令包含覆盖的物件、地表交集与格数', async () => {
    const { world, actor, encounter, run } = fixture();
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);
    flow.advancePhase('acting');
    const far = { x: 5, y: 0 };
    await run('spawn_prop', { name: '黑火药桶', blocksMovement: true, description: '被引燃时爆炸', hp: { current: 10, max: 10 }, positions: [b] });
    await run('spawn_prop', { name: '机关拉杆', positions: [far] });
    await run('set_surface_effect', { name: '油渍', description: '遇火点燃', cells: [c, far] });
    await run('set_surface_effect', { name: '草丛', description: '提供轻度隐蔽，可点燃', cells: [b, c, far] });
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
        assert.match(prompt, /范围内地表：油渍（.*覆盖 1 格，遇火点燃/);
        assert.match(prompt, /草丛（.*覆盖 2 格，提供轻度隐蔽，可点燃/);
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
    const spawn = async (name: string, pushable?: boolean) =>
        (await run('spawn_prop', { name, positions: [b], ...(pushable !== undefined && { pushable }) }))[0];
    for (const prop of [await spawn('滚石', true), await spawn('木桶', true), await spawn('lever', true)]) {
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
    const [far] = await run('spawn_prop', { name: '滚石', pushable: true, hp: { current: 25, max: 25 }, positions: [c] });
    await assert.rejects(push(far.id), bad('推挤只能对相邻 1 格内的物件使用'));
    world.battleMap.grids[b.y]![b.x]!.height = 2;
    await assert.rejects(push(snapshot.props[0].id), bad('推挤只能对相邻 1 格内的物件使用'));
    assert.equal(prompts.length, 3);
    await session.close();
});

test('地表 blocksLineOfSight 支持地图种子、工具写入、跳跃阻挡与范围查询', async () => {
    const { world, actor, run } = fixture(true, new BattleMap(6, 1));
    loadMapSeeds(world, {
        surfaces: [{
            name: '实心岩壁', badge: '岩壁', description: '整块天然洞壁',
            passable: false, blocksLineOfSight: true, visual: { color: '#2b303a', opacity: 0.2 }, cells: [b],
        }],
    });
    const jump = evaluateJumpInWorld(world, actor, c);
    assert.equal(jump.blockedReason, '跳跃直线路径被实心岩壁阻挡');
    assert.deepEqual(jump.blockedAt, b);
    const area = collectAreaTerrainFacts(world, [b]);
    assert.equal(area.coveredSurfaces[0]?.blocksLineOfSight, true);
    const fog = await run('set_surface_effect', {
        name: '黑雾帷幕', cells: [{ x: 4, y: 0 }], blocksLineOfSight: true,
    });
    assert.equal(fog.blocksLineOfSight, true);
    assert.equal(terrainState(world)?.surfaceEffects.find(s => s.id === fog.id)?.blocksLineOfSight, true);
});

test('hiddenRules 仅对裁判视角和到期摘要可见，对前端与阵营观测者完全隔离且支持快照回滚', async () => {
    const { world, actor, run } = fixture(true, new BattleMap(6, 1));
    const flow = new BattleFlow(world);
    flow.startBattle([actor.id]);

    const secretProp = { 真相: '稻草人魔像伪装；任意单位靠近 2 格内时移除物件并召唤稻草人魔像。' };
    const secretSurface = { 触发: '首次踏入投 1d6，5~6 触发暗流拖拽。' };

    loadMapSeeds(world, {
        surfaces: [{
            name: '浑浊浅滩', description: '涉水行进，移动 +1', visual: {}, cells: [b],
            hiddenRules: secretSurface,
        }],
        props: [{
            name: '麦田稻草人', description: '旧麻袋绑成的稻草人，易燃。', gridPosition: b,
            blocksMovement: true, hiddenRules: secretProp, remainingRounds: 1,
        }],
    });

    const state = terrainState(world)!;
    const prop = state.props[0]!;
    const surface = state.surfaceEffects[0]!;
    assert.equal(prop.hiddenRules.get('真相'), secretProp.真相);

    // 1. 裁判视角可见 hiddenRules
    const gmRead = await createGetWorldStateTool(world).execute('gm', {});
    const gmView = JSON.parse((gmRead.content[0] as { text: string }).text);
    assert.deepEqual(gmView.props[0].hiddenRules, secretProp);
    assert.deepEqual(gmView.surfaceEffects[0].hiddenRules, secretSurface);

    // 2. 阵营观测视角（玩家助手 / 独立敌人 AI）不可见 hiddenRules
    const teamRead = await createGetWorldStateTool(world, actor.teamId).execute('team', {});
    const teamView = JSON.parse((teamRead.content[0] as { text: string }).text);
    assert.equal('hiddenRules' in teamView.props[0], false);
    assert.equal('hiddenRules' in teamView.surfaceEffects[0], false);

    // 3. 前端客户端状态不可见 hiddenRules
    const clientState = JSON.parse(JSON.stringify(world.pluginHost.serializeClientState(world)))[pluginId];
    assert.equal('hiddenRules' in clientState.props[0], false);
    assert.equal('hiddenRules' in clientState.surfaceEffects[0], false);

    // 4. 范围查询按视角隔离
    const publicArea = collectAreaTerrainFacts(world, [b], false);
    const gmArea = collectAreaTerrainFacts(world, [b], true);
    assert.equal('hiddenRules' in publicArea.coveredProps[0]!, false);
    assert.equal('hiddenRules' in publicArea.coveredSurfaces[0]!, false);
    assert.deepEqual(gmArea.coveredProps[0]?.hiddenRules, secretProp);
    assert.deepEqual(gmArea.coveredSurfaces[0]?.hiddenRules, secretSurface);

    // 5. 快照回滚完整恢复 hiddenRules
    const snapshot = new WorldSnapshot(world);
    await run('update_prop', { propId: prop.id, hiddenRules: { 真相: '已揭穿' } });
    assert.equal(prop.hiddenRules.get('真相'), '已揭穿');
    snapshot.restore();
    assert.equal(prop.hiddenRules.get('真相'), secretProp.真相);

    // 6. 到期摘要向裁判带出 hiddenRules
    const roundExtras: Record<string, unknown> = {};
    flow.advancePhase('acting');
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start', roundExtras);
    const expired = roundExtras.expiredProps as Array<Record<string, unknown>>;
    assert.deepEqual(expired?.[0]?.hiddenRules, secretProp);
    assert.equal(surface.hiddenRules.get('触发'), secretSurface.触发);
});
