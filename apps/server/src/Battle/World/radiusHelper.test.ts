import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createBattleResources } from '../Unit/Resource.js';
import type { ActionTargeting } from '../Unit/targeting.js';
import { Unit } from '../Unit/Unit.js';
import { BattleMap } from './BattleMap.js';
import { GridPosition } from './GridPosition.js';
import { evaluateJump, findUnitsInArea, findUnitsInRadius, getAreaCoveredCells, gridDistance121, gridDistance3D121 } from './radiusHelper.js';
import type { GridCoord2D } from './radiusHelper.js';
import { World } from './World.js';

function createTestUnit(id: string, x: number, y: number, hp: number): Unit {
    return new Unit({
        id,
        name: id,
        gridPosition: new GridPosition(x, y),
        resources: createBattleResources(4, { max: Math.max(hp, 1), current: hp }),
        stats: {
            strength: 10, dexterity: 10, constitution: 10,
            intelligence: 10, wisdom: 10, charisma: 10,
            armorClass: 12, speedCells: 4,
        },
        skills: [],
    });
}

test('gridDistance121 计算 1-2-1 平面近似圆', () => {
    assert.equal(gridDistance121(0, 0), 0);
    assert.equal(gridDistance121(1, 0), 1);
    assert.equal(gridDistance121(1, 1), 1); // 半径 1 覆盖 3x3 九宫格
    assert.equal(gridDistance121(2, 0), 2);
    assert.equal(gridDistance121(2, 1), 2); // 切角圆边缘
    assert.equal(gridDistance121(2, 2), 3); // 半径 2 裁掉最远斜角
});

test('gridDistance3D121 结合高度差进行 3D 球体裁切', () => {
    const center = { x: 5, y: 5, height: 0 };
    // 同高与 1 格小坡
    assert.equal(gridDistance3D121(center, { x: 6, y: 6, height: 1 }), 1);
    assert.equal(gridDistance3D121(center, { x: 7, y: 5, height: 1 }), 2);
    // 2 格高台：正上方/邻格命中，远角被裁切
    assert.equal(gridDistance3D121(center, { x: 5, y: 5, height: 2 }), 2);
    assert.equal(gridDistance3D121(center, { x: 6, y: 5, height: 2 }), 2);
    assert.equal(gridDistance3D121(center, { x: 7, y: 5, height: 2 }), 3);
    // 3 格悬崖：崖底炸不到崖顶
    assert.equal(gridDistance3D121(center, { x: 5, y: 5, height: 3 }), 3);
});

test('findUnitsInRadius 按 3D 1-2-1 过滤存活单位并按距离排序', () => {
    const map = new BattleMap(10, 10);
    map.grids[5]![6]!.height = 1; // 邻格小坡
    map.grids[5]![7]!.height = 2; // 远角 2 格高台（d3D = 3）
    map.grids[4]![5]!.height = 3; // 3 格悬崖（d3D = 3）
    const world = new World(map);
    world.units.push(
        createTestUnit('center', 5, 5, 20),
        createTestUnit('slope', 6, 5, 20),
        createTestUnit('diagonal', 6, 6, 20),
        createTestUnit('far-high', 7, 5, 20),
        createTestUnit('cliff', 5, 4, 20),
        createTestUnit('dead-near', 4, 5, 0),
    );

    const hits = findUnitsInRadius(world, { x: 5, y: 5 }, 2);
    assert.deepEqual(hits.map(item => item.unit.id), ['center', 'diagonal', 'slope']);
    assert.equal(hits.find(item => item.unit.id === 'slope')?.height, 1);

    const withoutCenter = findUnitsInRadius(world, { x: 5, y: 5 }, 2, { excludeUnitId: 'center' });
    assert.deepEqual(withoutCenter.map(item => item.unit.id), ['diagonal', 'slope']);
});

type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;
const center = { x: 3, y: 3 };
const east = { x: 4, y: 3 };

function cellPairs(cells: GridCoord2D[]): number[][] {
    return Array.from(cells, ({ x, y }) => [x, y]);
}

test('圆形默认以点击格为中心，自身圆形沿用旧式半径', () => {
    const map = new BattleMap(7, 7);
    const square = [[2, 2], [3, 2], [4, 2], [2, 3], [3, 3], [4, 3], [2, 4], [3, 4], [4, 4]];
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, east, center, { mode: 'area', radius: 1 })), square);
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, east, center, {
        mode: 'area', shape: 'circle', radius: 1, origin: 'self',
    })), square);
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, center, east, { mode: 'self', radius: 1 })), square);
    assert.deepEqual(getAreaCoveredCells(map, center, east, { mode: 'self' }), []);
});

test('环形排除中心，内外半径边界均计入覆盖', () => {
    const map = new BattleMap(7, 7);
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, east, center, { mode: 'area', shape: 'ring', radius: 1 })), [
        [2, 2], [3, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4], [4, 4],
    ]);
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, center, east, {
        mode: 'self', shape: 'ring', radius: 2, innerRadius: 2,
    })), [
        [2, 1], [3, 1], [4, 1], [1, 2], [5, 2], [1, 3], [5, 3],
        [1, 4], [5, 4], [2, 5], [3, 5], [4, 5],
    ]);
});

test('直线支持正交和斜向、自身出发与目标点延伸，并按宽度和地图边界裁切', () => {
    const map = new BattleMap(7, 7);
    const cells = (target: GridCoord2D, fields: Partial<Extract<ActionTargeting, { mode: 'area' }>> = {}) =>
        cellPairs(getAreaCoveredCells(map, center, target, { mode: 'area', shape: 'line', radius: 3, ...fields }));
    assert.deepEqual(cells(east), [[4, 3], [5, 3], [6, 3]]);
    assert.deepEqual(cells({ x: 4, y: 4 }, { width: 1, origin: 'self' }), [[4, 4], [5, 5]]);
    assert.deepEqual(cells(east, { radius: 2, width: 3 }), [[4, 2], [5, 2], [4, 3], [5, 3], [4, 4], [5, 4]]);
    assert.deepEqual(cells({ x: 5, y: 3 }, { origin: 'target' }), [[5, 3], [6, 3]]);
    assert.deepEqual(cells({ x: 5, y: 3 }, { width: 3, origin: 'target' }), [
        [5, 2], [6, 2], [5, 3], [6, 3], [5, 4], [6, 4],
    ]);
});

test('锥形默认 60°，扇形默认 90°且包含半角边界，远程展开包含起点', () => {
    const map = new BattleMap(7, 7);
    const cone = [[5, 2], [6, 2], [4, 3], [5, 3], [6, 3], [5, 4], [6, 4]] as const;
    const sector = [[5, 1], [4, 2], [5, 2], [6, 2], [4, 3], [5, 3], [6, 3], [4, 4], [5, 4], [6, 4], [5, 5]] as const;
    for (const [shape, expected] of [['cone', cone], ['sector', sector]] as const) {
        const targeting = { mode: 'area', shape, radius: 3 } as const;
        assert.deepEqual(cellPairs(getAreaCoveredCells(map, center, east, targeting)), expected);
        const startIndex = expected.findIndex(([, y]) => y >= center.y);
        assert.deepEqual(cellPairs(getAreaCoveredCells(map, { x: 1, y: 3 }, center, {
            ...targeting, origin: 'target',
        })), [...expected.slice(0, startIndex), [3, 3], ...expected.slice(startIndex)]);
    }
    assert.equal(getAreaCoveredCells(map, center, east, {
        mode: 'area', shape: 'cone', radius: 1, angleDegrees: 360,
    }).length, 8);
});

test('五种形状均按起点高度裁切，方向型同格起点与方向返回空集合', () => {
    const map = new BattleMap(4, 3);
    const actor = { x: 0, y: 1 };
    const target = { x: 1, y: 1 };
    const high = { x: 3, y: 1 };
    for (const shape of ['circle', 'ring', 'line', 'cone', 'sector'] as const) {
        map.grids[1]![3]!.height = -1;
        map.grids[1]![1]!.height = -2;
        const targeting = { mode: 'area', shape, radius: 2, origin: 'target' } as const;
        assert.ok(getAreaCoveredCells(map, actor, target, targeting).some(cell => cell.x === high.x && cell.y === high.y));
        map.grids[1]![3]!.height = 0;
        assert.ok(getAreaCoveredCells(map, actor, target, targeting).every(cell => cell.x !== high.x || cell.y !== high.y));
        if (shape === 'line' || shape === 'cone' || shape === 'sector') {
            assert.deepEqual(getAreaCoveredCells(map, actor, actor, targeting), []);
            assert.deepEqual(getAreaCoveredCells(map, actor, actor, { ...targeting, origin: 'self' }), []);
        }
    }
    assert.deepEqual(cellPairs(getAreaCoveredCells(map, actor, { x: 3, y: 2 }, { mode: 'area', radius: 1 })), [
        [2, 1], [3, 1], [2, 2], [3, 2],
    ]);
});

test('findUnitsInArea 过滤覆盖区外和倒下的单位，以远程起点计算距离并按距离与 ID 排序', () => {
    const map = new BattleMap(7, 7);
    map.grids[3]![4]!.height = 1;
    const world = new World(map);
    world.units.push(
        createTestUnit('far', 5, 3, 20),
        createTestUnit('z', 4, 4, 20),
        createTestUnit('a', 4, 3, 20),
        createTestUnit('start', 3, 3, 20),
        createTestUnit('behind', 2, 3, 20),
        createTestUnit('dead', 3, 4, 0),
    );
    const targeting = { mode: 'area', shape: 'line', radius: 2, width: 3, origin: 'target' } as const;
    const actor = { x: 1, y: 3 };
    const hits = findUnitsInArea(world, actor, center, targeting);
    assert.deepEqual(hits.map(({ unit, distance, height }) => [unit.id, distance, height]), [
        ['start', 0, 0], ['a', 1, 1], ['z', 1, 0], ['far', 2, 0],
    ]);
    assert.deepEqual(findUnitsInArea(world, actor, center, targeting, { excludeUnitId: 'a' }).map(hit => hit.unit.id),
        ['start', 'z', 'far']);
});

test('棋盘 cellsInArea 与后端逐格一致，涵盖地形、两种起点和方向边界', () => {
    const source = readFileSync(new URL('../../../../battle-ui/app.js', import.meta.url), 'utf8');
    const boot = source.lastIndexOf('\nui.cam.scale = coverScale();');
    assert.ok(boot > 0);
    const element = { addEventListener() {} };
    const board = runInNewContext(source.slice(0, boot) + '\n({ ui, cellsInArea })', {
        document: { querySelector: () => element, documentElement: element },
        addEventListener() {},
    }) as {
        ui: { battle: unknown };
        cellsInArea: (actor: GridCoord2D, target: GridCoord2D, targeting: AreaTargeting) => GridCoord2D[];
    };
    const map = new BattleMap(7, 6);
    for (const [y, row] of map.grids.entries()) {
        for (const [x, grid] of row.entries()) grid.height = ((x + y * 3) % 5) - 2;
    }
    board.ui.battle = { width: map.width, height: map.height, heights: map.grids.map(row => row.map(grid => grid.height)) };
    const targetings: AreaTargeting[] = [
        { mode: 'area', radius: 2 }, { mode: 'area', shape: 'circle', radius: 2 },
        { mode: 'area', shape: 'ring', radius: 3 }, { mode: 'area', shape: 'ring', radius: 3, innerRadius: 2 },
        { mode: 'self' }, { mode: 'self', radius: 2 }, { mode: 'self', radius: 3, shape: 'ring', innerRadius: 2 },
    ];
    for (const origin of ['self', 'target'] as const) {
        targetings.push(
            { mode: 'area', shape: 'line', radius: 3, origin },
            { mode: 'area', shape: 'line', radius: 3, width: 3, origin },
            { mode: 'area', shape: 'cone', radius: 3, origin },
            { mode: 'area', shape: 'cone', radius: 3, angleDegrees: 123.5, origin },
            { mode: 'area', shape: 'sector', radius: 3, origin },
        );
    }
    for (const actor of [{ x: 0, y: 0 }, center, { x: 6, y: 5 }]) {
        for (let y = 0; y < map.height; y++) {
            for (let x = 0; x < map.width; x++) {
                const target = { x, y };
                for (const targeting of targetings) {
                    assert.deepEqual(cellPairs(board.cellsInArea(actor, target, targeting)),
                        cellPairs(getAreaCoveredCells(map, actor, target, targeting)),
                        JSON.stringify({ actor, target, targeting }));
                }
            }
        }
    }
});

test('evaluateJump 计算平面加爬升消耗、跨谷/高墙阻挡与主动跳落 1d3 骰数', () => {
    const map = new BattleMap(7, 7);
    map.grids[1]![2]!.height = 2;
    map.grids[1]![3]!.height = 3;
    map.grids[3]![1]!.height = 5;
    map.grids[3]![2]!.height = 0;
    map.grids[3]![3]!.height = 3;
    map.grids[3]![4]!.height = 1;

    // 从 (1,1,h=0) 跳上邻格 (2,1,h=2)：平面 1 + 爬升 2 = 3 MOVE
    assert.deepEqual(evaluateJump(map, { x: 1, y: 1 }, { x: 2, y: 1 }), {
        fromHeight: 0, toHeight: 2, planarDistance: 1, climbCost: 2, moveCost: 3,
        dropHeight: 0, fallDamageDice: 0, blockedByHeight: false,
    });
    // 从 (1,1,h=0) 跨过 (2,1,h=2) 跳到 (3,1,h=3)：中间高度 2 <= max(0,3)，不阻挡，消耗 2 + 3 = 5
    assert.deepEqual(evaluateJump(map, { x: 1, y: 1 }, { x: 3, y: 1 }), {
        fromHeight: 0, toHeight: 3, planarDistance: 2, climbCost: 3, moveCost: 5,
        dropHeight: 0, fallDamageDice: 0, blockedByHeight: false,
    });
    // 从 (1,1,h=0) 越过 (3,1,h=3) 跳到 (4,1,h=0)：中间高度 3 > max(0,0)，阻挡
    assert.equal(evaluateJump(map, { x: 1, y: 1 }, { x: 4, y: 1 }).blockedByHeight, true);
    // 从 (1,3,h=5) 跨低谷 (2,3,h=0) 跳到 (3,3,h=3)：高差 2 安全落地，无坠落伤
    assert.deepEqual(evaluateJump(map, { x: 1, y: 3 }, { x: 3, y: 3 }), {
        fromHeight: 5, toHeight: 3, planarDistance: 2, climbCost: 0, moveCost: 2,
        dropHeight: 2, fallDamageDice: 0, blockedByHeight: false,
    });
    // 从 (1,3,h=5) 跳落至 (4,3,h=1)：落差 4，超出 2 级部分为 2d3
    assert.deepEqual(evaluateJump(map, { x: 1, y: 3 }, { x: 4, y: 3 }), {
        fromHeight: 5, toHeight: 1, planarDistance: 3, climbCost: 0, moveCost: 3,
        dropHeight: 4, fallDamageDice: 2, blockedByHeight: false,
    });
});
