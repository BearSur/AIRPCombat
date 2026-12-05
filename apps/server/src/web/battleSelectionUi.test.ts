import assert from 'node:assert/strict';
import test from 'node:test';

function makeUnit(id: string, x: number, y: number, move = 4) {
    return {
        id,
        name: id,
        position: { x, y },
        skills: [{ id: 'slash', name: '挥砍', targeting: { mode: 'unit' } }],
        items: [],
        equipments: [],
        buffs: [],
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
        resources: {
            HP: { current: 10, max: 10 },
            ACTION: { current: 1, max: 1 },
            BONUS_ACTION: { current: 1, max: 1 },
            MOVE: { current: move, max: 4 },
        },
    };
}

test('选角展开/再点收起底栏、两步确认移动、未选角两步居中与退级取消均符合定稿规则', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const sel = await import(new URL('../../../battle-ui/src/selection.js', import.meta.url).href) as {
        toggleUnitSelection: (id: string, opts?: Record<string, unknown>, state?: any) => { action: string };
        syncSelectionOnTurnChange: (battle: any, opts: { isNewBattle?: boolean; changedTurn?: boolean }, state?: any) => void;
        handleEmptyOrUnitCellClick: (cell: { x: number; y: number }, hitUnit?: any, state?: any) => any;
        stepCancelSelection: (state?: any) => string;
        canControlSelectedUnit: (state?: any) => boolean;
    };

    const player = makeUnit('hero', 2, 2);
    const enemy = makeUnit('goblin', 5, 2);
    const battle = {
        battleId: 'b1',
        width: 10,
        height: 10,
        heights: Array.from({ length: 10 }, () => Array(10).fill(0)),
        units: [player, enemy],
        playerUnitIds: [player.id],
        turnOrder: [player.id, enemy.id],
        currentUnitId: player.id,
        needsPlayerInput: true,
        busy: false,
    };

    const state = {
        ...structuredClone({
            tab: 'skills',
            prevPlayerTab: 'skills',
            page: 0,
            selectedAction: null,
            multiTargets: [],
            hoveredCell: null,
            dockInspectId: null,
            selectedUnitId: null,
            dockOpen: false,
            selectedMapCell: null,
            pendingMoveCell: null,
            pendingMovePath: null,
        }),
        battle,
        loading: false,
        playing: false,
    };

    // 1. 轮到玩家角色时自动选中并展开底栏
    sel.syncSelectionOnTurnChange(battle, { isNewBattle: true, changedTurn: true }, state);
    assert.equal(state.selectedUnitId, 'hero');
    assert.equal(state.dockOpen, true);
    assert.equal(sel.canControlSelectedUnit(state), true);

    // 2. 选中行动角色时点击空地：第 1 下选中落点提示确认，点另一格切换落点，第 2 下同格确认移动
    const firstTap = sel.handleEmptyOrUnitCellClick({ x: 4, y: 2 }, null, state);
    assert.equal(firstTap.type, 'previewMove');
    assert.deepEqual(state.pendingMoveCell, { x: 4, y: 2 });
    assert.equal(state.pendingMovePath, null);

    const switchTap = sel.handleEmptyOrUnitCellClick({ x: 3, y: 3 }, null, state);
    assert.equal(switchTap.type, 'previewMove');
    assert.deepEqual(state.pendingMoveCell, { x: 3, y: 3 });

    const confirmTap = sel.handleEmptyOrUnitCellClick({ x: 3, y: 3 }, null, state);
    assert.equal(confirmTap.type, 'confirmMove');
    assert.deepEqual(confirmTap.cell, { x: 3, y: 3 });
    assert.equal(state.pendingMoveCell, null);

    // 2.5 点击超出当前 MOVE 预算的远点：预览截断到预算末格，再点原远点或截断落点均按截断格确认移动
    const farTap = sel.handleEmptyOrUnitCellClick({ x: 9, y: 2 }, null, state);
    assert.equal(farTap.type, 'previewMove');
    const confirmFarClipped = sel.handleEmptyOrUnitCellClick({ x: 9, y: 2 }, null, state);
    assert.equal(confirmFarClipped.type, 'confirmMove');
    // 起点 (2,2)，右侧 (5,2) 有哥布林占格，MOVE=4 绕行后截断格应在预算内且不是远点 (9,2)
    assert.notDeepEqual(confirmFarClipped.cell, { x: 9, y: 2 });
    assert.equal(state.pendingMoveCell, null);

    // 3. 再次点击当前已选中角色：取消选中并收起底栏
    const deselect = sel.toggleUnitSelection('hero', {}, state);
    assert.equal(deselect.action, 'deselected');
    assert.equal(state.selectedUnitId, null);
    assert.equal(state.dockOpen, false);

    // 4. 底栏收起（未选角）时点击空地：第 1 下选格，第 2 下同格触发居中
    const pick1 = sel.handleEmptyOrUnitCellClick({ x: 7, y: 6 }, null, state);
    assert.equal(pick1.type, 'selectCell');
    assert.deepEqual(state.selectedMapCell, { x: 7, y: 6 });

    const pick2 = sel.handleEmptyOrUnitCellClick({ x: 7, y: 6 }, null, state);
    assert.equal(pick2.type, 'centerCell');
    assert.deepEqual(pick2.cell, { x: 7, y: 6 });

    // 5. 选中敌人查看时：点击空地依然走选格→居中，不会误触发玩家移动
    const inspectEnemy = sel.handleEmptyOrUnitCellClick({ x: 5, y: 2 }, enemy, state);
    assert.equal(inspectEnemy.type, 'selectUnit');
    assert.equal(state.selectedUnitId, 'goblin');
    assert.equal(state.dockInspectId, 'goblin');
    assert.equal(state.dockOpen, true);
    assert.equal(sel.canControlSelectedUnit(state), false);

    const enemyEmptyTap = sel.handleEmptyOrUnitCellClick({ x: 6, y: 6 }, null, state);
    assert.equal(enemyEmptyTap.type, 'selectCell');

    // 6. 右键/ESC 逐级取消：预选格 → 取消选中角色并收起底栏
    assert.equal(sel.stepCancelSelection(state), 'clearedSelectedCell');
    assert.equal(state.selectedMapCell, null);
    assert.equal(sel.stepCancelSelection(state), 'deselectedUnit');
    assert.equal(state.selectedUnitId, null);
    assert.equal(state.dockOpen, false);
    assert.equal(sel.stepCancelSelection(state), 'none');

    // 确认未污染全局 ui
    assert.notEqual(stateMod.ui, state);
});
