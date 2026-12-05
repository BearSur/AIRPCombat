import assert from 'node:assert/strict';
import test from 'node:test';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { ToolCall } from '@earendil-works/pi-ai';
import { createBuiltinPlugins, resolveModBundle } from '../../Battle/mods/index.js';
import { loadMapSeeds } from '../../Battle/plugins/terrainProps/state.js';
import { pluginId } from '../../Battle/plugins/terrainProps/types.js';
import type { BattlePlugin } from '../../Battle/plugins/types.js';
import { Item } from '../../Battle/Unit/item.js';
import { Skill } from '../../Battle/Unit/skill.js';
import type { ActionTargeting } from '../../Battle/Unit/targeting.js';
import { Unit } from '../../Battle/Unit/Unit.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { World } from '../../Battle/World/World.js';
import { createQueryTools } from './queryTools.js';

const actorId = 'caster';
const start = { x: 3, y: 3 };
const east = { x: 4, y: 3 };

function unitAt(id: string, x: number, y: number, teamId: string, hp = 10): Unit {
    const unit = new Unit({
        id, name: id,
        stats: {
            strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
            wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4,
        },
        resources: { HP: { name: '生命', current: hp, max: 20 } },
        gridPosition: new GridPosition(x, y),
    });
    unit.teamId = teamId;
    return unit;
}

function fixture(plugins: BattlePlugin[] = []) {
    const world = new World(new BattleMap(8, 8), undefined, plugins);
    const actor = unitAt(actorId, start.x, start.y, 'red');
    const skills: Record<string, ActionTargeting> = {
        circle: { mode: 'area', shape: 'circle', radius: 1 },
        ring: { mode: 'area', shape: 'ring', radius: 1 },
        line: { mode: 'area', shape: 'line', radius: 3 },
        cone: { mode: 'area', shape: 'cone', radius: 3 },
        sector: { mode: 'area', shape: 'sector', radius: 3 },
        aura: { mode: 'self', radius: 1 },
        single: { mode: 'unit' },
        self: { mode: 'self' },
    };
    for (const [id, targeting] of Object.entries(skills)) {
        actor.skills.push(new Skill({
            id, name: id, type: '主动', description: '', target: '', range: '', cost: '',
            targeting, effect: new Map(), specialRules: new Map(),
        }));
    }
    actor.items.push(
        new Item({ id: 'bomb', name: '炸弹', description: '', targeting: skills.circle }),
        new Item({ id: 'drink', name: '药水', description: '' }),
    );
    world.units.push(
        actor,
        unitAt('ally', 4, 3, 'red'),
        unitAt('east', 5, 3, 'blue'),
        unitAt('diagonal', 4, 2, 'blue'),
        unitAt('off-axis', 5, 2, 'blue'),
        unitAt('west', 2, 3, 'blue'),
        unitAt('down', 5, 4, 'blue', 0),
    );
    const tool = createQueryTools(world).find(candidate => candidate.name === 'query_area_targets');
    assert.ok(tool);
    const query = async (options: ToolCall['arguments']) => {
        const call: ToolCall = { type: 'toolCall', id: 'test', name: tool.name, arguments: { actorId, ...options } };
        const result = await tool.execute(call.id, validateToolArguments(tool, call));
        assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.details) }]);
        return result.details;
    };
    return { world, actor, tool, query };
}

function hitIds(result: { coveredUnits: { id: string }[] }) {
    return result.coveredUnits.map(unit => unit.id);
}

test('按 skillId 查询五种范围形状，过滤倒下单位并保持棋盘距离排序', async () => {
    const { query } = fixture();
    const expected = {
        circle: ['ally', 'caster', 'diagonal', 'east', 'off-axis'],
        ring: ['caster', 'diagonal', 'east', 'off-axis'],
        line: ['ally', 'east'],
        cone: ['ally', 'east', 'off-axis'],
        sector: ['ally', 'diagonal', 'east', 'off-axis'],
    };
    for (const [skillId, ids] of Object.entries(expected)) {
        const result = await query({ skillId, targets: [east] });
        assert.equal(result.targeting.shape, skillId);
        assert.deepEqual(hitIds(result.results[0]), ids, skillId);
    }
});

test('按 itemId 批量查询四个候选，使用物品 targeting 并返回紧凑结果', async () => {
    const { query } = fixture();
    const result = await query({
        itemId: 'bomb',
        targeting: { mode: 'area', radius: 0 },
        targets: [east, { x: 2, y: 3 }, { x: 0, y: 0 }, { x: 7, y: 7 }],
    });
    assert.deepEqual(result, {
        actorId,
        origin: { ...start, height: 0 },
        targeting: { mode: 'area', shape: 'circle', radius: 1 },
        results: [
            {
                target: { ...east, height: 0 }, distance3D: 1, enemyCount: 3, allyCount: 1,
                coveredUnits: [
                    {
                        id: 'ally', name: 'ally', teamId: 'red', relation: 'ally',
                        position: { ...east, height: 0 }, hp: { current: 10, max: 20 }, distance3D: 0,
                    },
                    {
                        id: actorId, name: actorId, teamId: 'red', relation: 'self',
                        position: { ...start, height: 0 }, hp: { current: 10, max: 20 }, distance3D: 1,
                    },
                    ...[['diagonal', 4, 2], ['east', 5, 3], ['off-axis', 5, 2]].map(([id, x, y]) => ({
                        id, name: id, teamId: 'blue', relation: 'enemy',
                        position: { x, y, height: 0 }, hp: { current: 10, max: 20 }, distance3D: 1,
                    })),
                ],
            },
            {
                target: { x: 2, y: 3, height: 0 }, distance3D: 1, enemyCount: 1, allyCount: 0,
                coveredUnits: [
                    {
                        id: 'west', name: 'west', teamId: 'blue', relation: 'enemy',
                        position: { x: 2, y: 3, height: 0 }, hp: { current: 10, max: 20 }, distance3D: 0,
                    },
                    {
                        id: actorId, name: actorId, teamId: 'red', relation: 'self',
                        position: { ...start, height: 0 }, hp: { current: 10, max: 20 }, distance3D: 1,
                    },
                ],
            },
            { target: { x: 0, y: 0, height: 0 }, distance3D: 4, enemyCount: 0, allyCount: 0, coveredUnits: [] },
            { target: { x: 7, y: 7, height: 0 }, distance3D: 6, enemyCount: 0, allyCount: 0, coveredUnits: [] },
        ],
    });
});

test('from 预演移动只在新位置判断施法者命中，世界状态保持不变', async () => {
    const { world, actor, query } = fixture();
    const from = { x: 6, y: 6 };
    world.battleMap.grids[from.y]![from.x]!.height = 2;
    const before = JSON.stringify(world);
    const originalPosition = actor.gridPosition;
    const result = await query({
        from, targeting: { mode: 'area', radius: 0 }, targets: [start, from],
    });
    assert.deepEqual(result.origin, { ...from, height: 2 });
    assert.deepEqual(hitIds(result.results[0]), []);
    assert.deepEqual(hitIds(result.results[1]), [actorId]);
    assert.deepEqual(result.results[1].coveredUnits[0].position, { ...from, height: 2 });
    assert.equal(actor.gridPosition, originalPosition);
    assert.equal(JSON.stringify(world), before);
});

test('self 省略 targets 时使用施法起点，圆形含自身而环形排除中心', async () => {
    const { query } = fixture();
    const from = { x: 3, y: 2 };
    const circle = await query({ skillId: 'aura', from });
    const ring = await query({ targeting: { mode: 'self', shape: 'ring', radius: 1 }, from });
    assert.deepEqual(circle.results[0].target, { ...from, height: 0 });
    assert.equal(circle.results[0].distance3D, 0);
    assert.deepEqual(hitIds(circle.results[0]), [actorId, 'ally', 'diagonal', 'west']);
    assert.deepEqual(hitIds(ring.results[0]), ['ally', 'diagonal', 'west']);
});

test('高度差影响射程与覆盖，远程直线的命中距离从落点计算', async () => {
    const { world, query } = fixture();
    world.battleMap.grids[3]![5]!.height = 2;
    world.battleMap.grids[3]![6]!.height = 1;
    world.units.push(unitAt('slope', 6, 3, 'blue'), unitAt('low', 7, 3, 'blue'));
    const target = { x: 5, y: 3 };
    const circle = await query({ targeting: { mode: 'area', radius: 2 }, targets: [start, target] });
    assert.equal(circle.results[1].distance3D, 3);
    assert.deepEqual(circle.results[1].target, { ...target, height: 2 });
    assert.ok(!hitIds(circle.results[0]).includes('east'));
    const remote = await query({ targeting: { mode: 'area', shape: 'line', radius: 2, origin: 'target' }, targets: [target] });
    assert.equal(remote.results[0].distance3D, 3);
    assert.deepEqual(hitIds(remote.results[0]), ['east', 'slope']);
    assert.deepEqual(remote.results[0].coveredUnits.map((unit: { distance3D: number }) => unit.distance3D), [0, 1]);
    assert.deepEqual(remote.results[0].coveredUnits[0].position, { ...target, height: 2 });
});

test('方向格与施法起点重合时只返回该候选的错误', async () => {
    const { query } = fixture();
    for (const skillId of ['line', 'cone', 'sector']) {
        const result = await query({ skillId, targets: [start, east] });
        assert.deepEqual(result.results[0], {
            target: { ...start, height: 0 }, distance3D: 0,
            error: '方向型范围技能不能选择施法起点所在格，请指定方向格',
        });
        assert.ok(hitIds(result.results[1]).includes('east'));
    }
});

test('拒绝非法参数、缺失 ID 和适用不到范围的技能物品', async () => {
    const { tool } = fixture();
    const area = { mode: 'area', radius: 1 };
    const valid = { actorId, targeting: area, targets: [east] };
    for (const [params, error] of [
        [{ ...valid, actorId: ' ' }, /actorId 必须是非空字符串/],
        [{ ...valid, actorId: 'missing' }, /单位 ID 不存在/],
        [{ actorId }, /请提供 skillId、itemId 或 targeting/],
        [{ ...valid, skillId: 'circle', itemId: 'bomb' }, /最多提供一个/],
        [{ ...valid, skillId: 'missing' }, /技能 ID 不存在/],
        [{ ...valid, itemId: 'missing' }, /物品 ID 不存在/],
        [{ ...valid, skillId: 'single' }, /无需调用范围查询/],
        [{ ...valid, skillId: 'self' }, /无需调用范围查询/],
        [{ ...valid, itemId: 'drink' }, /无需调用范围查询/],
        [{ actorId, targeting: area }, /必须提供 targets/],
        [{ ...valid, targets: [] }, /1～4/],
        [{ ...valid, targets: Array(5).fill(east) }, /1～4/],
        [{ ...valid, targets: [east, { x: 8, y: 3 }] }, /targets\[1\] 超出地图边界/],
        [{ ...valid, targets: [{ x: 3.5, y: 3 }] }, /必须是整数/],
        [{ ...valid, targets: [{ ...east, height: 0 }] }, /不支持的字段/],
        [{ ...valid, from: { x: -1, y: 3 } }, /from 超出地图边界/],
        [{ ...valid, targeting: { mode: 'unit', radius: 1 } }, /targeting.mode/],
        [{ ...valid, targeting: { mode: 'area' } }, /targeting.radius/],
        [{ ...valid, targeting: { ...area, radius: -1 } }, /targeting.radius/],
        [{ ...valid, targeting: { ...area, radius: Infinity } }, /targeting.radius/],
        [{ ...valid, targeting: { ...area, shape: 'square' } }, /targeting.shape/],
        [{ ...valid, targeting: { ...area, width: 0 } }, /targeting.width/],
        [{ ...valid, targeting: { ...area, innerRadius: -1 } }, /targeting.innerRadius/],
        [{ ...valid, targeting: { ...area, angleDegrees: 361 } }, /targeting.angleDegrees/],
        [{ ...valid, targeting: { ...area, origin: 'unknown' } }, /targeting.origin/],
        [{ ...valid, targeting: { ...area, range: 3 } }, /不支持的字段/],
    ] as const) {
        await assert.rejects(tool.execute('invalid', params), error);
    }
});

test('从预演位置查询圆形和直线时逐候选返回环境交集', async () => {
    const ids = [pluginId];
    const { query, world } = fixture(createBuiltinPlugins(ids, resolveModBundle({ enabledPluginIds: ids }, ids)));
    const from = { x: 3, y: 1 }, target = { x: 4, y: 1 }, next = { x: 5, y: 1 };
    loadMapSeeds(world, {
        surfaces: [{ name: '草丛', description: '可燃', visual: {}, cells: [target, next] }],
        props: [{ name: '黑火药桶', category: 'explosive', description: '被引燃时爆炸', blocksMovement: true, hp: { current: 10, max: 10 }, gridPosition: next }, { name: '拉杆', gridPosition: start }],
    });
    const surfaceTool = world.pluginHost.collectOperationTools(world).find(entry => entry.tool.name === 'set_surface_effect')!;
    const { details: oil } = await surfaceTool.tool.execute('oil', { name: '油渍', description: '遇火点燃', cells: [next, start] });
    for (const skillId of ['circle', 'line']) {
        const { results: [hit, miss] } = await query({ from, skillId, targets: [target, { x: 0, y: 0 }] });
        assert.deepEqual(hit.coveredProps, [{
            id: 'prop_1', name: '黑火药桶', category: 'explosive', position: next, hp: { current: 10, max: 10 },
            blocksMovement: true, blocksLineOfSight: false, rules: '被引燃时爆炸',
        }]);
        assert.deepEqual(hit.coveredSurfaces, [{
            id: 'surface_1', name: '草丛', overlapCells: [target, next], overlapCount: 2, rules: '可燃',
        }, {
            id: oil.id, name: '油渍', overlapCells: [next], overlapCount: 1, rules: '遇火点燃',
        }]);
        assert.ok(!('coveredTerrains' in hit));
        for (const key of ['coveredProps', 'coveredSurfaces', 'coveredTerrains']) assert.ok(!(key in miss));
    }
});
