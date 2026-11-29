import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function createUnit(id: string, hp: number) {
    return {
        id, name: id, skills: [], items: [], equipments: [], buffs: [],
        resources: {
            HP: { current: hp, max: 10 },
            ACTION: { current: 1, max: 1 },
            BONUS_ACTION: { current: 1, max: 1 },
            MOVE: { current: 4, max: 4 },
        },
    };
}

test('棋盘只在可延迟的玩家回合启用按钮，并提交 delayTurn 动作', () => {
    const source = readFileSync(new URL('../../../battle-ui/app.js', import.meta.url), 'utf8');
    const boot = source.lastIndexOf('\nui.cam.scale = coverScale();');
    assert.ok(boot > 0);
    const player = createUnit('player', 10);
    const fallen = createUnit('fallen', 0);
    const enemy = createUnit('enemy', 10);
    const battle = {
        units: [player, fallen, enemy],
        playerUnitIds: [player.id],
        turnOrder: [player.id, fallen.id, enemy.id],
        currentUnitId: player.id,
        delayedUnitIds: [] as string[],
        needsPlayerInput: true,
        busy: false,
    };
    const actions: string[] = [];
    const delayButton = { onclick: undefined as (() => void) | undefined };
    const element = { addEventListener() {} };
    const dock = {
        innerHTML: '',
        querySelectorAll: () => [],
        querySelector(selector: string) {
            if (selector === '.grid') return element;
            if (selector === '[data-delay-turn]' && this.innerHTML.includes('data-delay-turn')) return delayButton;
            return null;
        },
    };
    const board = runInNewContext(source.slice(0, boot) + `
        ui.battle = battle;
        ui.loading = false;
        sendAction = captureAction;
        ({ ui, canDelayTurn, renderDock })
    `, {
        battle, captureAction: (action: { kind: string }) => actions.push(action.kind),
        ICONS: { whirl: '', hourglass: '', helm: '' },
        document: { querySelector: (selector: string) => selector === '#dock' ? dock : element, documentElement: element },
        addEventListener() {},
    }) as {
        ui: { dockInspectId: string | null };
        canDelayTurn: () => boolean;
        renderDock: () => void;
    };

    function assertButton(enabled: boolean, title: string) {
        assert.equal(board.canDelayTurn(), enabled);
        board.renderDock();
        const button = dock.innerHTML.match(/<button [^>]*data-delay-turn[^>]*>/)?.[0];
        assert.ok(button);
        assert.equal(button.includes(' disabled'), !enabled);
        assert.ok(button.includes(`title="${title}"`));
    }

    assertButton(true, '移至本轮末尾');
    assert.ok(delayButton.onclick);
    delayButton.onclick();
    assert.deepEqual(actions, ['delayTurn']);
    battle.delayedUnitIds.push(player.id);
    assertButton(false, '当前角色本轮已经延迟过行动');
    delayButton.onclick();
    assert.deepEqual(actions, ['delayTurn']);
    battle.delayedUnitIds.length = 0;

    for (const key of ['ACTION', 'BONUS_ACTION', 'MOVE'] as const) {
        player.resources[key].current -= 1;
        assertButton(false, '本回合已执行过行动或移动，无法延迟行动');
        player.resources[key].current += 1;
    }
    enemy.resources.HP.current = 0;
    assertButton(false, '当前角色已是本轮最后一位可行动单位，无法继续延迟');
    enemy.resources.HP.current = 10;
    battle.busy = true;
    assertButton(false, '当前无法操作');
    battle.busy = false;
    board.ui.dockInspectId = enemy.id;
    board.renderDock();
    assert.doesNotMatch(dock.innerHTML, /data-delay-turn/);
    assert.match(dock.innerHTML, /data-exit-inspect/);
});
