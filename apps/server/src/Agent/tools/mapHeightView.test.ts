import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { World } from '../../Battle/World/World.js';
import { Unit } from '../../Battle/Unit/Unit.js';
import { createGetWorldStateTool } from './getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from './getWorldStateToolExpanded.js';
import { MapRegionTool } from './MapRegionTool.js';
import { buildCompactWorldState, formatHeightRegion } from './mapHeightView.js';

function createUnit(id: string, x: number, y: number): Unit {
    return new Unit({
        id,
        name: `角色_${id}`,
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 12, speedCells: 6 },
        resources: { HP: { name: '生命', current: 20, max: 20 } },
        gridPosition: new GridPosition(x, y),
    });
}

test('formatHeightRegion 输出带对齐 x/y 标尺的紧凑高度表', () => {
    const map = new BattleMap(12, 12);
    map.grids[5]![8]!.height = 2;
    map.grids[10]![9]!.height = 4;

    const region = formatHeightRegion(map, { minX: 8, maxX: 10, minY: 5, maxY: 6 });
    assert.deepEqual(region, {
        minX: 8,
        maxX: 10,
        minY: 5,
        maxY: 6,
        grid: [
            'y/x  8  9 10',
            ' 5:  2  0  0',
            ' 6:  0  0  0',
        ].join('\n'),
    });

    const doubleDigitRow = formatHeightRegion(map, { minX: 9, maxX: 10, minY: 9, maxY: 10 });
    assert.equal(doubleDigitRow.grid, [
        'y/x  9 10',
        ' 9:  0  0',
        '10:  4  0',
    ].join('\n'));
});

test('get_world_state 对大图按单位周边合并局部高度窗并附带 groundHeight，小图直接覆盖全图', async () => {
    const largeMap = new BattleMap(30, 40);
    largeMap.grids[21]![15]!.height = 1;
    largeMap.grids[20]![17]!.height = 2;
    const largeWorld = new World(largeMap);
    largeWorld.units.push(
        createUnit('unit_1', 15, 21),
        createUnit('unit_2', 13, 20),
        createUnit('unit_3', 17, 20),
        createUnit('unit_4', 15, 24),
    );

    for (const createTool of [createGetWorldStateTool, createGetWorldStateToolExpanded]) {
        const result = await createTool(largeWorld).execute('large-test', {});
        const block = result.content[0];
        assert.equal(block?.type, 'text');
        if (block?.type !== 'text') throw new Error('工具未返回文本');
        const parsed = JSON.parse(block.text);

        assert.equal('grids' in parsed.battleMap, false);
        assert.equal(parsed.battleMap.width, 30);
        assert.equal(parsed.battleMap.height, 40);
        assert.equal(parsed.battleMap.coversFullMap, false);
        assert.equal(parsed.battleMap.heightRegions.length, 1);
        assert.equal(parsed.battleMap.heightRegions[0].minX, 7);
        assert.equal(parsed.battleMap.heightRegions[0].maxX, 23);
        assert.equal(parsed.battleMap.heightRegions[0].minY, 14);
        assert.equal(parsed.battleMap.heightRegions[0].maxY, 30);
        assert.equal(parsed.units[0].groundHeight, 1);
        assert.equal(parsed.units[2].groundHeight, 2);
        assert.equal(parsed.units[3].groundHeight, 0);
    }

    const smallWorld = new World(new BattleMap(9, 15));
    smallWorld.units.push(createUnit('unit_1', 2, 2));
    const smallCompact = buildCompactWorldState(smallWorld);
    assert.equal(smallCompact.battleMap.coversFullMap, true);
    assert.equal(smallCompact.battleMap.heightRegions.length, 1);
    assert.equal(smallCompact.battleMap.heightRegions[0]?.minX, 0);
    assert.equal(smallCompact.battleMap.heightRegions[0]?.maxX, 8);
    assert.equal(smallCompact.battleMap.heightRegions[0]?.minY, 0);
    assert.equal(smallCompact.battleMap.heightRegions[0]?.maxY, 14);
});

test('相距较远的两组单位保持独立局部高度窗，避免退化成整张大图', () => {
    const world = new World(new BattleMap(30, 40));
    world.units.push(
        createUnit('unit_1', 2, 2),
        createUnit('unit_2', 27, 37),
    );
    const compact = buildCompactWorldState(world);
    assert.equal(compact.battleMap.coversFullMap, false);
    assert.equal(compact.battleMap.heightRegions.length, 2);
    assert.deepEqual(
        compact.battleMap.heightRegions.map(({ minX, maxX, minY, maxY }) => ({ minX, maxX, minY, maxY })),
        [
            { minX: 0, maxX: 8, minY: 0, maxY: 8 },
            { minX: 21, maxX: 29, minY: 31, maxY: 39 },
        ],
    );
});

test('get_map_region 支持中心半径与矩形两种模式，自动裁剪边界并拒绝非法参数或过大区域', async () => {
    const map = new BattleMap(30, 40);
    map.grids[3]![4]!.height = 3;
    map.grids[18]![22]!.height = 5;
    const world = new World(map);
    const tool = new MapRegionTool(world);

    const byCenter = await tool.execute('center-test', { centerX: 1, centerY: 1, radius: 3 });
    const centerData = byCenter.details as { mapWidth: number; mapHeight: number; region: { minX: number; maxX: number; minY: number; maxY: number; grid: string } };
    assert.equal(centerData.mapWidth, 30);
    assert.equal(centerData.mapHeight, 40);
    assert.equal(centerData.region.minX, 0);
    assert.equal(centerData.region.maxX, 4);
    assert.equal(centerData.region.minY, 0);
    assert.equal(centerData.region.maxY, 4);
    assert.match(centerData.region.grid, /3:\s+0\s+0\s+0\s+0\s+3/);

    const byRect = await tool.execute('rect-test', { minX: 20, maxX: 22, minY: 17, maxY: 19 });
    const rectData = byRect.details as { region: { minX: number; maxX: number; minY: number; maxY: number; grid: string } };
    assert.equal(rectData.region.minX, 20);
    assert.equal(rectData.region.maxX, 22);
    assert.match(rectData.region.grid, /18:\s+0\s+0\s+5/);

    await assert.rejects(tool.execute('err-empty', {}), /中心坐标/);
    await assert.rejects(tool.execute('err-mixed', { centerX: 5, centerY: 5, minX: 0, maxX: 2, minY: 0, maxY: 2 }), /不能混用/);
    await assert.rejects(tool.execute('err-incomplete', { centerX: 5 }), /centerX 和 centerY/);
    await assert.rejects(tool.execute('err-radius', { centerX: 5, centerY: 5, radius: 11 }), /radius/);
    await assert.rejects(tool.execute('err-order', { minX: 5, maxX: 2, minY: 0, maxY: 2 }), /minX <= maxX/);
    await assert.rejects(tool.execute('err-oob', { minX: 50, maxX: 55, minY: 50, maxY: 55 }), /超出地图范围/);
    await assert.rejects(tool.execute('err-oversize', { minX: 0, maxX: 29, minY: 0, maxY: 39 }), /查询区域过大/);
});
