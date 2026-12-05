import assert from 'node:assert/strict';
import test from 'node:test';

const targetingUrl = new URL('../../../battle-ui/src/targeting.js', import.meta.url).href;
const layersUrl = new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href;
const overlayUrl = new URL('../../../battle-ui/src/board/overlay.js', import.meta.url).href;
const dockUrl = new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href;

const { previewFastestPath, resolveMovePreview } = await import(targetingUrl) as {
    previewFastestPath: (
        from: { x: number; y: number },
        to: { x: number; y: number },
        unitId: string,
        battle: unknown,
    ) => {
        reachable: boolean;
        moveCost: number;
        path: Array<{ x: number; y: number }>;
        stepDetails: Array<{
            x: number;
            y: number;
            cumulativeCost: number;
            extraCost: number;
            terrainNames: string[];
            isDanger: boolean;
            opportunityAttackers: string[];
        }>;
        hazards: string[];
        opportunityAttackers: string[];
    };
    resolveMovePreview: (
        actor: unknown,
        targetCell: { x: number; y: number },
        battle: unknown,
    ) => {
        reachable: boolean;
        canConfirm: boolean;
        clipped: boolean;
        destCell: { x: number; y: number };
        moveCost: number;
        path: Array<{ x: number; y: number }>;
        stepDetails: Array<{ x: number; y: number; terrainNames: string[]; extraCost: number; isDanger: boolean }>;
        hasDanger: boolean;
    };
};

const { buildPluginOverlayShapes, hasTerrainTintData, resolvePropIconUrl } = await import(layersUrl) as {
    buildPluginOverlayShapes: (
        board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
        scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
        battle: unknown,
    ) => string[];
    hasTerrainTintData: (battle: unknown) => boolean;
    resolvePropIconUrl: (prop: unknown, battle?: unknown) => string;
};

const { buildMovePreviewShapes } = await import(overlayUrl) as {
    buildMovePreviewShapes: (
        board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
        scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
        actor: unknown,
        targetCell: { x: number; y: number },
        battle: unknown,
    ) => string[];
};

const { renderResources } = await import(dockUrl) as {
    renderResources: (unit: unknown, movePreview?: unknown) => string;
};

test('前端最速寻路与通用图层纯数据驱动识别统一地表区域、阻挡物件与纯外观图库接口', () => {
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
                propIcons: [{ id: 'barricade', file: 'barricade.png', name: '木质路障', tags: ['路障'] }],
            },
        },
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [
                    {
                        id: 'map_quicksand', name: '流沙', description: '每格额外消耗 2 MOVE',
                        fromMap: true, passable: true, extraMoveCost: 2, hazardLabel: '流沙下陷',
                        cells: [{ x: 1, y: 1 }], visual: { color: '#c2a25d', opacity: 0.55 },
                    },
                    {
                        id: 'surface_1', name: '毒瘴', description: '进入时结算抗毒检定',
                        hazardLabel: '毒瘴侵蚀', cells: [{ x: 2, y: 1 }], visual: { color: '#877399', opacity: 0.5 },
                    },
                ],
                props: [
                    { id: 'prop_1', name: '路障', gridPosition: { x: 1, y: 2 }, blocksMovement: true, visual: { iconKey: 'barricade' } },
                ],
            },
        },
    };

    assert.equal(hasTerrainTintData(battle), true);
    assert.equal(resolvePropIconUrl(battle.extensions['builtin.terrain-props'].props[0], battle), 'assets/props/barricade.png');
    assert.equal(resolvePropIconUrl({ visual: { imageUrl: 'https://example.com/barrel.png' } }, battle), 'https://example.com/barrel.png');
    assert.equal(resolvePropIconUrl({ name: '神秘箱子', visual: {} }, battle), '');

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

    // 移动预览：去除终点确认字、沿途仅特殊地形飘名 + 额外消耗 + 红色危险标、不可达直接画 X
    const actorWithMove = {
        ...battle.units[0],
        resources: {
            HP: { current: 20, max: 20 },
            MP: { current: 10, max: 10 },
            SP: { current: 10, max: 10 },
            ACTION: { current: 1, max: 1 },
            BONUS_ACTION: { current: 1, max: 1 },
            REACTION: { current: 1, max: 1 },
            MOVE: { current: 6, max: 6 },
        },
    };
    const battleWithMove = { ...battle, units: [actorWithMove, battle.units[1]] };
    const quicksandSvg = buildMovePreviewShapes(board, scene, actorWithMove, { x: 1, y: 1 }, battleWithMove).join('\n');
    assert.doesNotMatch(quicksandSvg, /再次点击确认|MOVE/);
    assert.doesNotMatch(quicksandSvg, /普通地面/);
    assert.match(quicksandSvg, /流沙/);
    assert.match(quicksandSvg, /\+2/);
    assert.match(quicksandSvg, /move-danger-badge/);

    const blockedSvg = buildMovePreviewShapes(board, scene, actorWithMove, { x: 1, y: 2 }, battleWithMove).join('\n');
    assert.match(blockedSvg, /move-unreachable-x/);
    assert.doesNotMatch(blockedSvg, /路径不可达/);

    // 超出移动力时仅截断显示至当前剩余移动力可达处
    const longActor = {
        ...actorWithMove,
        position: { x: 0, y: 0 },
        resources: { ...actorWithMove.resources, MOVE: { current: 5, max: 6 } },
    };
    const longBattle = {
        width: 12,
        height: 3,
        heights: Array.from({ length: 3 }, () => Array(12).fill(0)),
        units: [longActor],
        catalog: battle.catalog,
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [{
                    id: 'map_quicksand', name: '流沙', fromMap: true, passable: true, extraMoveCost: 2,
                    hazardLabel: '流沙下陷', cells: [{ x: 7, y: 0 }], visual: { color: '#c2a25d', opacity: 0.55 },
                }],
                props: [],
            },
        },
    };
    const clipped = resolveMovePreview(longActor, { x: 10, y: 0 }, longBattle);
    assert.equal(clipped.reachable, true);
    assert.equal(clipped.clipped, true);
    assert.equal(clipped.moveCost, 5);
    assert.deepEqual(clipped.destCell, { x: 5, y: 0 });
    assert.equal(clipped.path.length, 6);
    const longBoard = { width: 12, height: 3, tiles: Array.from({ length: 36 }, () => ({ renderLevel: 0 })) };
    const clippedSvg = buildMovePreviewShapes(longBoard, scene, longActor, { x: 10, y: 0 }, longBattle).join('\n');
    // 超出预算位置 (7,0) 的流沙标签不应被渲染
    assert.doesNotMatch(clippedSvg, /流沙/);

    // 底栏移动力预扣显示 6-2/6 与虚血条 .mv-ghost
    const twoStepPreview = resolveMovePreview(
        { ...actorWithMove, position: { x: 0, y: 0 } },
        { x: 2, y: 0 },
        longBattle,
    );
    const dockHtml = renderResources(actorWithMove, twoStepPreview);
    assert.match(dockHtml, /6<em class="mv-cost">-2<\/em><span>\/6<\/span>/);
    assert.match(dockHtml, /class="mv-ghost"/);
});
