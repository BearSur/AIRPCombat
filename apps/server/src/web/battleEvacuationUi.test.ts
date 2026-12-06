import assert from 'node:assert/strict';
import test from 'node:test';

test('撤离点绘制绿色逃生区，角色站上撤离点且双动作充足时撤离技能高亮可用', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const targeting = await import(new URL('../../../battle-ui/src/targeting.js', import.meta.url).href) as {
        isEvacuationProp: (prop: unknown) => boolean;
        isUnitOnEvacuationPoint: (unit: unknown, battle: unknown) => boolean;
        actionUnavailableReason: (unit: unknown, kind: string, entry: unknown, battle?: unknown) => string;
    };
    const layers = await import(new URL('../../../battle-ui/src/board/pluginLayers.js', import.meta.url).href) as {
        EVACUATION_SIGN_SVG: string;
        buildPluginOverlayShapes: (
            board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
            scene: { heightScale: number; project: (x: number, y: number, z: number) => [number, number, number] },
            battle: unknown,
        ) => string[];
        buildSelectedCellTerrainInfo: (cell: { x: number; y: number } | null, battle: unknown) => {
            entries: Array<{ kind: string; name: string; iconUrl: string; isEvacSign?: boolean }>;
        } | null;
        propIconMarkup: (prop: unknown, iconUrl: string) => string;
    };
    const dock = await import(new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href) as {
        slotHTML: (entry: unknown, index: number, unit: unknown, isInspecting?: boolean) => string;
    };

    const evacSkill = { id: 'evac_1', kind: 'evacuate', name: '撤离', iconKey: 'exit', targeting: { mode: 'self' } };
    const evacProp = {
        id: 'prop_exit', name: '撤离点', category: 'evacuation', gridPosition: { x: 4, y: 1 },
        blocksMovement: false, visual: { iconKey: 'exit', color: '#3ec97d' },
    };
    const unit = {
        id: 'u1', name: '旅人', teamId: 'ally', position: { x: 2, y: 1 },
        resources: { HP: { current: 20, max: 20 }, ACTION: { current: 1, max: 1 }, BONUS_ACTION: { current: 1, max: 1 } },
        skills: [evacSkill], items: [], equipments: [], buffs: [], stats: {},
    };
    const battle = {
        width: 6, height: 3, heights: Array.from({ length: 3 }, () => Array(6).fill(0)),
        units: [unit], playerUnitIds: ['u1'], currentUnitId: 'u1', needsPlayerInput: true, busy: false,
        catalog: { 'builtin.terrain-props': { propIcons: [] } },
        extensions: { 'builtin.terrain-props': { surfaceEffects: [], props: [evacProp] } },
    };

    assert.equal(targeting.isEvacuationProp(evacProp), true);
    assert.equal(targeting.isUnitOnEvacuationPoint(unit, battle), false);
    assert.equal(targeting.actionUnavailableReason(unit, 'skill', evacSkill, battle), '需先移动至绿色撤离点上');

    // 移动至撤离点上后可用；缺少附赠动作或动作时不可用
    unit.position = { x: 4, y: 1 };
    assert.equal(targeting.isUnitOnEvacuationPoint(unit, battle), true);
    assert.equal(targeting.actionUnavailableReason(unit, 'skill', evacSkill, battle), '');

    unit.resources.BONUS_ACTION.current = 0;
    assert.equal(targeting.actionUnavailableReason(unit, 'skill', evacSkill, battle), '本回合没有可用的附赠动作');
    unit.resources.BONUS_ACTION.current = 1;
    unit.resources.ACTION.current = 0;
    assert.equal(targeting.actionUnavailableReason(unit, 'skill', evacSkill, battle), '本回合没有可用的动作');
    unit.resources.ACTION.current = 1;

    // 站上撤离点且资源充足时 slotHTML 添加 evacuate-ready 高亮类
    const prevBattle = stateMod.ui.battle;
    const prevTab = stateMod.ui.tab;
    const prevLoading = stateMod.ui.loading;
    const prevPlaying = stateMod.ui.playing;
    try {
        stateMod.ui.battle = battle;
        stateMod.ui.tab = 'skills';
        stateMod.ui.loading = false;
        stateMod.ui.playing = false;
        const readyHtml = dock.slotHTML(evacSkill, 0, unit, false);
        assert.ok(readyHtml.includes('evacuate-ready'));

        unit.position = { x: 2, y: 1 };
        const offHtml = dock.slotHTML(evacSkill, 0, unit, false);
        assert.ok(!offHtml.includes('evacuate-ready'));
    } finally {
        stateMod.ui.battle = prevBattle;
        stateMod.ui.tab = prevTab;
        stateMod.ui.loading = prevLoading;
        stateMod.ui.playing = prevPlaying;
    }

    // 棋盘覆盖层为撤离点绘制绿色逃生区多边形
    const board = { width: 6, height: 3, tiles: Array.from({ length: 18 }, () => ({ renderLevel: 0 })) };
    const scene = { heightScale: 0.5, project: (x: number, y: number): [number, number, number] => [x * 50, y * 50, 50] };
    const shapes = layers.buildPluginOverlayShapes(board, scene, battle);
    assert.ok(shapes.some(shape => shape.includes('evac-zone-poly')));

    // 默认撤离点（无自定义贴图）渲染逃生通道 SVG 标志而非单字回退；指定了自定义贴图的撤离点保留贴图
    const exitMarkup = layers.propIconMarkup(evacProp, '');
    assert.equal(exitMarkup, layers.EVACUATION_SIGN_SVG);
    assert.ok(exitMarkup.includes('evac-sign-svg'));
    assert.ok(!exitMarkup.includes('board-prop-fallback'));

    const portalEvacProp = { ...evacProp, id: 'prop_portal', name: '术阵', visual: { iconKey: 'portal', color: '#3ec97d' } };
    const portalMarkup = layers.propIconMarkup(portalEvacProp, 'assets/props/portal.png');
    assert.ok(portalMarkup.includes('assets/props/portal.png'));
    assert.ok(!portalMarkup.includes('evac-sign-svg'));

    const cellInfo = layers.buildSelectedCellTerrainInfo({ x: 4, y: 1 }, battle);
    assert.equal(cellInfo?.entries[0]?.isEvacSign, true);
});
