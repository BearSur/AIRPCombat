import assert from 'node:assert/strict';
import test from 'node:test';

const targetingUrl = new URL('../../../battle-ui/src/targeting.js', import.meta.url).href;
const layersUrl = new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href;

const { previewFastestPath } = await import(targetingUrl) as {
    previewFastestPath: (
        from: { x: number; y: number },
        to: { x: number; y: number },
        unitId: string,
        battle: unknown,
    ) => {
        reachable: boolean;
        moveCost: number;
        path: Array<{ x: number; y: number }>;
        hazards: string[];
        opportunityAttackers: string[];
    };
};

const { buildPluginOverlayShapes } = await import(layersUrl) as {
    buildPluginOverlayShapes: (
        board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
        scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
        battle: unknown,
    ) => string[];
};

test('前端最速寻路与通用图层纯图鉴驱动识别 L2 流沙 MOD 与阻挡物件', () => {
    const battle = {
        width: 4,
        height: 3,
        heights: [
            [0, 0, 0, 0],
            [0, 0, 0, 0],
            [0, 0, 0, 0],
        ],
        units: [
            { id: 'unit_1', name: '旅人', teamId: 'ally', position: { x: 0, y: 1 }, resources: { HP: { current: 20, max: 20 } }, buffs: [] },
            { id: 'unit_2', name: '守卫', teamId: 'enemy', position: { x: 0, y: 0 }, resources: { HP: { current: 18, max: 18 } }, buffs: [] },
        ],
        catalog: {
            'builtin.terrain-props': {
                terrains: {
                    normal: { id: 'normal', name: '普通地面', passable: true, extraMoveCost: 0 },
                    'swamp:quicksand': {
                        id: 'swamp:quicksand', name: '流沙', passable: true, extraMoveCost: 2, hazardLabel: '流沙下陷',
                        visual: { color: '#c2a25d', opacity: 0.55 },
                    },
                },
                surfaceEffects: {
                    'swamp:miasma': { id: 'swamp:miasma', name: '毒瘴', hazardLabel: '毒瘴侵蚀', visual: { color: '#877399', opacity: 0.5 } },
                },
                propPresets: {},
            },
        },
        extensions: {
            'builtin.terrain-props': {
                terrains: [{ x: 1, y: 1, terrainId: 'swamp:quicksand' }],
                surfaceEffects: [{ id: 'surface_1', type: 'swamp:miasma', name: '毒瘴', cells: [{ x: 2, y: 1 }], visual: { color: '#877399', opacity: 0.5 } }],
                props: [{ id: 'prop_1', name: '路障', gridPosition: { x: 1, y: 2 }, blocksMovement: true }],
            },
        },
    };

    const preview = previewFastestPath({ x: 0, y: 1 }, { x: 2, y: 1 }, 'unit_1', battle);
    assert.equal(preview.reachable, true);
    // 直走 (1,1) 流沙耗 1+2=3 再到 (2,1) 耗 1 共 4；绕上路 (1,0)->(2,1) 仅 1+2=3 更省，但测试直达流沙格 (1,1) 精确计费 3 MOVE
    const intoQuicksand = previewFastestPath({ x: 0, y: 1 }, { x: 1, y: 1 }, 'unit_1', battle);
    assert.equal(intoQuicksand.reachable, true);
    assert.equal(intoQuicksand.moveCost, 3);
    assert.ok(intoQuicksand.hazards.includes('流沙下陷'));

    const blockedProp = previewFastestPath({ x: 0, y: 1 }, { x: 1, y: 2 }, 'unit_1', battle);
    assert.equal(blockedProp.reachable, false);

    // 离开敌方 (0,0) 相邻格 (0,1)->(2,1) 时采集到借机者「守卫」
    assert.ok(preview.opportunityAttackers.includes('守卫'));

    // 通用图层读取流沙颜色 #c2a25d 与毒瘴颜色 #877399，零硬编码
    const board = { width: 4, height: 3, tiles: Array.from({ length: 12 }, () => ({ renderLevel: 0 })) };
    const scene = { heightScale: 1, project: (x: number, y: number) => [x * 60, y * 60, 60] as [number, number, number] };
    const shapes = buildPluginOverlayShapes(board, scene, battle).join('\n');
    assert.match(shapes, /#c2a25d/);
    assert.match(shapes, /#877399/);
});
