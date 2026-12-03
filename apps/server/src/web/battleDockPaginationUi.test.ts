import assert from 'node:assert/strict';
import test from 'node:test';

test('底栏按视口宽度动态计算列数与分页，窄屏优先保留角色数值并自动分页', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const dock = await import(new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href) as {
        computeDockCols: (viewportWidth?: number) => number;
        deckSlots: (unit: unknown, extraResources: unknown[], cols?: number) => unknown[];
    };

    // 桌面宽屏保持 9 列（18 格），中等屏收缩列数，手机竖屏自动缩至 4~6 列
    assert.equal(dock.computeDockCols(1280), 9);
    assert.equal(dock.computeDockCols(1060), 9);
    const midCols = dock.computeDockCols(720);
    assert.ok(midCols >= 5 && midCols < 9, `中等屏列数应小于 9，实际 ${midCols}`);
    const phoneCols = dock.computeDockCols(375);
    assert.ok(phoneCols >= 4 && phoneCols <= 6, `手机竖屏列数应在 4~6，实际 ${phoneCols}`);
    const smallPhoneCols = dock.computeDockCols(320);
    assert.ok(smallPhoneCols >= 3 && smallPhoneCols <= phoneCols, `极窄屏列数应不大于手机屏，实际 ${smallPhoneCols}`);

    const unit = {
        skills: Array.from({ length: 13 }, (_, index) => ({ id: `s_${index}`, name: `技能${index + 1}` })),
        items: [],
        equipments: [],
        buffs: [],
        stats: {},
    };
    const prevTab = stateMod.ui.tab;
    const prevPage = stateMod.ui.page;
    try {
        stateMod.ui.tab = 'skills';
        stateMod.ui.page = 0;
        // 13 个技能在桌面 9×2=18 格下仅 1 页
        const desktopPage = dock.deckSlots(unit, [], 9);
        assert.equal(desktopPage.length, 18);
        assert.equal(stateMod.ui.pages, 1);

        // 同一批 13 个技能在手机 5×2=10 格下自动分成 2 页，第 2 页有 3 个技能 + 7 个空槽
        const phonePage1 = dock.deckSlots(unit, [], 5);
        assert.equal(phonePage1.length, 10);
        assert.equal(stateMod.ui.pages, 2);
        stateMod.ui.page = 1;
        const phonePage2 = dock.deckSlots(unit, [], 5);
        assert.equal(phonePage2.length, 10);
        assert.equal(phonePage2.filter(Boolean).length, 3);
    } finally {
        stateMod.ui.tab = prevTab;
        stateMod.ui.page = prevPage;
    }
});
