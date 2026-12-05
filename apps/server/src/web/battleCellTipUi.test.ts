import assert from 'node:assert/strict';
import test from 'node:test';

test('选中格合并物件与地表为单一详情数据，阻挡物件格直接选格', async () => {
    const layers = await import(new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href) as {
        buildSelectedCellTerrainInfo: (cell: { x: number; y: number } | null, battle: unknown) => {
            chipLabel: string;
            hasDanger: boolean;
            entries: Array<{ kind: string; name: string; tags: string[]; rules: string }>;
        } | null;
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
                        id: 'map_water', name: '浅水', description: '潮湿，易导电、可冻结',
                        fromMap: true, passable: true, hazardLabel: '潮湿浅水',
                        visual: { color: '#4ea8de', opacity: 0.44 },
                        remainingRounds: null, cells: [{ x: 1, y: 1 }],
                    },
                    {
                        id: 'surface_1', name: '剧毒迷雾', description: '踏入结算毒素',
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
