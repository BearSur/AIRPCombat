import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattleResources } from '../Unit/Resource.js';
import { Unit } from '../Unit/Unit.js';
import { BattleMap } from './BattleMap.js';
import { GridPosition } from './GridPosition.js';
import { findUnitsInRadius, gridDistance121, gridDistance3D121 } from './radiusHelper.js';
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
