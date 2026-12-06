import assert from 'node:assert/strict';
import test from 'node:test';

test('选中格合并物件与地表为单一详情数据，关地表图层隐藏全部地表并支持 2 字角标', async () => {
    const layers = await import(new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href) as {
        buildSelectedCellTerrainInfo: (cell: { x: number; y: number } | null, battle: unknown) => {
            chipLabel: string;
            hasDanger: boolean;
            entries: Array<{ kind: string; name: string; tags: string[]; rules: string }>;
        } | null;
        buildPluginOverlayShapes: (
            board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
            scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
            battle: unknown,
        ) => string[];
        isTerrainLayerEnabled: () => boolean;
        toggleTerrainLayer: () => void;
    };
    const sel = await import(new URL('../../../battle-ui/src/selection.js', import.meta.url).href) as {
        handleEmptyOrUnitCellClick: (cell: { x: number; y: number }, hitUnit?: unknown, state?: any) => { type: string };
        clearMapIntents: (state?: any) => void;
    };

    const battle = {
        width: 5,
        height: 5,
        heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
        units: [
            {
                id: 'u1', name: '战士', teamId: 'ally', position: { x: 0, y: 0 },
                resources: { HP: { current: 20, max: 20 }, MOVE: { current: 6, max: 6 } },
                buffs: [],
            },
        ],
        playerUnitIds: ['u1'],
        currentUnitId: 'u1',
        needsPlayerInput: true,
        busy: false,
        catalog: { 'builtin.terrain-props': { propIcons: [] } },
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [
                    {
                        id: 'map_water', name: '浅水', badge: '浅水', description: '潮湿，易导电、可冻结',
                        fromMap: true, passable: true, hazardLabel: '潮湿浅水',
                        visual: { color: '#4ea8de', opacity: 0.44 },
                        remainingRounds: null, cells: [{ x: 1, y: 1 }],
                    },
                    {
                        id: 'surface_1', name: '剧毒迷雾', badge: '毒雾', description: '踏入结算毒素',
                        hazardLabel: '剧毒迷雾', visual: { color: '#895cac', opacity: 0.5 },
                        remainingRounds: 2, cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
                    },
                ],
                props: [
                    {
                        id: 'prop_1', name: '黑火药桶', description: '被引燃时爆炸',
                        gridPosition: { x: 1, y: 1 }, blocksMovement: true, pushable: true,
                        hp: { current: 10, max: 10 }, visual: { iconKey: 'barrel-bomb', color: '#d9534f' },
                    },
                ],
            },
        },
    };

    // 普通空白地面 -> null
    assert.equal(layers.buildSelectedCellTerrainInfo({ x: 0, y: 0 }, battle), null);

    // 既有物件又有地表 -> 合并为同一详情数据（物件在前，地表在后）
    const combined = layers.buildSelectedCellTerrainInfo({ x: 1, y: 1 }, battle);
    assert.ok(combined);
    assert.equal(combined.hasDanger, true);
    assert.equal(combined.entries.length, 3);
    assert.equal(combined.entries[0]?.kind, 'prop');
    assert.equal(combined.entries[0]?.name, '黑火药桶');
    assert.ok(combined.entries[0]?.tags.includes('耐久 10/10'));
    assert.equal(combined.entries[1]?.kind, 'terrain');
    assert.equal(combined.entries[2]?.kind, 'surface');
    assert.ok(combined.entries[2]?.tags.includes('剩余 2 轮'));

    // 仅动态地表 -> 1 条分项
    const surfaceOnly = layers.buildSelectedCellTerrainInfo({ x: 2, y: 1 }, battle);
    assert.ok(surfaceOnly);
    assert.equal(surfaceOnly.chipLabel, '剧毒迷雾');
    assert.equal(surfaceOnly.entries.length, 1);

    // 阻挡视线的不可达地表展示「不可步行」与「阻挡视线」标签
    const wallBattle = {
        ...battle,
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [{
                    id: 'map_wall', name: '实心岩壁', badge: '岩壁', description: '天然洞壁',
                    fromMap: true, passable: false, blocksLineOfSight: true,
                    visual: { color: '#2b303a', opacity: 0.2 }, remainingRounds: null, cells: [{ x: 3, y: 3 }],
                }],
                props: [],
            },
        },
    };
    const wallInfo = layers.buildSelectedCellTerrainInfo({ x: 3, y: 3 }, wallBattle);
    assert.ok(wallInfo);
    assert.ok(wallInfo.entries[0]?.tags.includes('不可步行'));
    assert.ok(wallInfo.entries[0]?.tags.includes('阻挡视线'));

    // 2 字角标渲染，且关闭地表图层时所有地表与角标一并隐藏
    const board = { width: 5, height: 5, tiles: Array.from({ length: 25 }, () => ({ renderLevel: 0 })) };
    const scene = { heightScale: 1, project: (x: number, y: number): [number, number, number] => [x * 60, y * 60, 60] };
    const shapesOn = layers.buildPluginOverlayShapes(board, scene, battle).join('\n');
    assert.match(shapesOn, />浅水</);
    assert.match(shapesOn, />毒雾</);
    layers.toggleTerrainLayer();
    try {
        assert.equal(layers.isTerrainLayerEnabled(), false);
        const shapesOff = layers.buildPluginOverlayShapes(board, scene, battle);
        assert.equal(shapesOff.length, 0);
    } finally {
        layers.toggleTerrainLayer();
    }

    // 点中阻挡物件格时直接选格展示详情卡，不进入不可达移动预览
    const state = {
        battle,
        loading: false,
        playing: false,
        selectedUnitId: 'u1',
        dockOpen: true,
        dockInspectId: null,
        selectedMapCell: null,
        pendingMoveCell: null,
        pendingMovePath: null,
        cellTipExpanded: false,
    };
    assert.equal(sel.handleEmptyOrUnitCellClick({ x: 1, y: 1 }, null, state).type, 'selectCell');
    assert.deepEqual(state.selectedMapCell, { x: 1, y: 1 });
    assert.equal(state.pendingMoveCell, null);
    sel.clearMapIntents(state);
    assert.equal(state.selectedMapCell, null);
});

test('连续地表按 4 邻接分块仅在中心显示 1 个标签，点击时仅给该连通块绘外轮廓暗示（斜向不连）', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const layers = await import(new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href) as {
        splitSurfaceComponents: (cells: Array<{ x: number; y: number }>) => Array<{ cells: Array<{ x: number; y: number }> }>;
        buildPluginOverlayShapes: (
            board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
            scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
            battle: unknown,
        ) => string[];
    };

    // 2×2 连续块 + 斜向相邻的孤立格 (3,3) -> 应拆为 2 个连通块
    const cells = [
        { x: 1, y: 1 }, { x: 2, y: 1 },
        { x: 1, y: 2 }, { x: 2, y: 2 },
        { x: 3, y: 3 },
    ];
    const comps = layers.splitSurfaceComponents(cells);
    assert.equal(comps.length, 2);
    assert.deepEqual(comps.map(c => c.cells.length).sort((a, b) => b - a), [4, 1]);

    const battle = {
        width: 5,
        height: 5,
        heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
        units: [],
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [{
                    id: 'water_1', name: '浅水', badge: '浅水', fromMap: true,
                    visual: { color: '#4ea8de', opacity: 0.44 }, cells,
                }],
                props: [],
            },
        },
    };
    const board = { width: 5, height: 5, tiles: Array.from({ length: 25 }, () => ({ renderLevel: 0 })) };
    const scene = { heightScale: 1, project: (x: number, y: number): [number, number, number] => [x * 60, y * 60, 60] };

    const prevCell = stateMod.ui.selectedMapCell;
    const prevMove = stateMod.ui.pendingMoveCell;
    const prevAction = stateMod.ui.selectedAction;
    try {
        stateMod.ui.selectedAction = null;
        stateMod.ui.pendingMoveCell = null;
        stateMod.ui.selectedMapCell = { x: 1, y: 1 };

        const shapes = layers.buildPluginOverlayShapes(board, scene, battle);
        const badges = shapes.filter(s => s.includes('surface-badge'));
        const washes = shapes.filter(s => s.includes('surface-region-wash'));
        const edges = shapes.filter(s => s.includes('surface-region-edge'));

        // 5 格分成 2 个连通块 -> 只绘制 2 个中心标签（而非 5 个）
        assert.equal(badges.length, 2);
        // 选中 (1,1) 只框选 2×2 连通块的 4 格，不含斜向的 (3,3)；2×2 外轮廓共 8 条外边
        assert.equal(washes.length, 4);
        assert.equal(edges.length, 8);
    } finally {
        stateMod.ui.selectedMapCell = prevCell;
        stateMod.ui.pendingMoveCell = prevMove;
        stateMod.ui.selectedAction = prevAction;
    }
});
