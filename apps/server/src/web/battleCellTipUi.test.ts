import assert from 'node:assert/strict';
import test from 'node:test';

test('选中格地形与地表合并为单一提示数据，普通地面不弹提示且切换选格时自动收起', async () => {
    const layers = await import(new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href) as {
        buildSelectedCellTerrainInfo: (cell: { x: number; y: number } | null, battle: unknown) => {
            chipLabel: string;
            hasDanger: boolean;
            entries: Array<{ kind: string; name: string; tags: string[]; rules: string }>;
        } | null;
    };
    const sel = await import(new URL('../../../battle-ui/src/selection.js', import.meta.url).href) as {
        handleEmptyOrUnitCellClick: (cell: { x: number; y: number }, hitUnit?: unknown, state?: any) => unknown;
        clearMapIntents: (state?: any) => void;
    };

    const battle = {
        width: 5,
        height: 5,
        heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
        units: [],
        catalog: {
            'builtin.terrain-props': {
                terrains: {
                    normal: { id: 'normal', name: '普通地面', rules: '正常通行', passable: true },
                    shallow_water: {
                        id: 'shallow_water', name: '浅水', rules: '潮湿，易导电、可冻结', passable: true,
                        hazardLabel: '潮湿浅水', visual: { color: '#4ea8de' },
                    },
                },
                surfaceEffects: {
                    electric: {
                        id: 'electric', name: '感电', rules: '进入时结算电击',
                        hazardLabel: '感电水面', visual: { color: '#e5d65c', iconKey: 'electric' },
                    },
                },
                propPresets: {},
            },
        },
        extensions: {
            'builtin.terrain-props': {
                terrains: [{ x: 1, y: 1, terrainId: 'shallow_water' }],
                surfaceEffects: [{
                    id: 'surface_1', type: 'electric', name: '感电', description: '踏入结算电击伤害',
                    remainingRounds: 2, cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
                }],
                props: [],
            },
        },
    };

    // 普通地面无地表 -> null
    assert.equal(layers.buildSelectedCellTerrainInfo({ x: 0, y: 0 }, battle), null);

    // 既有地形又有地表 -> 合并为 1 组提示（2 条分项）
    const combined = layers.buildSelectedCellTerrainInfo({ x: 1, y: 1 }, battle);
    assert.ok(combined);
    assert.equal(combined.chipLabel, '浅水 · 感电');
    assert.equal(combined.hasDanger, true);
    assert.equal(combined.entries.length, 2);
    assert.equal(combined.entries[0]?.kind, 'terrain');
    assert.equal(combined.entries[1]?.kind, 'surface');
    assert.ok(combined.entries[1]?.tags.includes('剩余 2 轮'));

    // 仅动态地表 -> 1 条分项
    const surfaceOnly = layers.buildSelectedCellTerrainInfo({ x: 2, y: 1 }, battle);
    assert.ok(surfaceOnly);
    assert.equal(surfaceOnly.chipLabel, '感电');
    assert.equal(surfaceOnly.entries.length, 1);

    // 展开状态在切换选格或清除选格时自动复位收起
    const state = {
        battle,
        loading: false,
        playing: false,
        selectedUnitId: null,
        dockOpen: false,
        dockInspectId: null,
        selectedMapCell: { x: 1, y: 1 },
        pendingMoveCell: null,
        pendingMovePath: null,
        cellTipExpanded: true,
    };
    sel.handleEmptyOrUnitCellClick({ x: 2, y: 1 }, null, state);
    assert.equal(state.cellTipExpanded, false);
    state.cellTipExpanded = true;
    sel.clearMapIntents(state);
    assert.equal(state.cellTipExpanded, false);
});
