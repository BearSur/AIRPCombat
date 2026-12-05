import assert from 'node:assert/strict';
import test from 'node:test';

test('反应页签展示通用借机攻击与角色反应技能，技能页签不重复显示反应技能，点击循环切换策略', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const dock = await import(new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href) as {
        unitActiveSkills: (unit: unknown) => any[];
        unitReactionSlots: (unit: unknown) => any[];
        deckSlots: (unit: unknown, extraResources: unknown[], cols?: number) => any[];
        slotHTML: (entry: unknown, index: number, unit: unknown, isInspecting?: boolean) => string;
    };

    const unit = {
        id: 'unit_1',
        name: '白露',
        skills: [
            { id: 'skill_1', name: '黑闪铁拳', kind: 'custom', cost: '1 ACTION' },
            { id: 'skill_react', name: '星辉护盾', kind: 'custom', cost: '1 REACTION' },
        ],
        reactions: [
            { id: '__opportunity_attack__', name: '借机攻击', isGeneric: true, policy: 'auto', iconKey: 'sword' },
            { id: 'skill_react', skillId: 'skill_react', name: '星辉护盾', policy: 'ask', iconKey: 'shield' },
        ],
        items: [],
        equipments: [],
        buffs: [],
        stats: {},
    };

    const prevBattle = stateMod.ui.battle;
    const prevTab = stateMod.ui.tab;
    const prevLoading = stateMod.ui.loading;
    const prevPlaying = stateMod.ui.playing;
    try {
        stateMod.ui.loading = false;
        stateMod.ui.playing = false;
        stateMod.ui.battle = { playerUnitIds: ['unit_1'], units: [unit], busy: false, phase: 'acting' };
        assert.deepEqual(dock.unitActiveSkills(unit).map(s => s.id), ['skill_1']);
        assert.deepEqual(dock.unitReactionSlots(unit).map(r => r.id), ['__opportunity_attack__', 'skill_react']);

        stateMod.ui.tab = 'reactions';
        const slots = dock.deckSlots(unit, [], 9);
        assert.equal(slots[0]?.id, '__opportunity_attack__');
        assert.equal(slots[1]?.id, 'skill_react');

        const autoHtml = dock.slotHTML(slots[0], 0, unit, false);
        assert.match(autoHtml, /react-slot p-auto/);
        assert.match(autoHtml, /data-reaction-id="__opportunity_attack__"/);
        assert.doesNotMatch(autoHtml, / disabled>/);
        assert.match(autoHtml, /<span class="rp-badge">自动<\/span>/);

        const askHtml = dock.slotHTML(slots[1], 1, unit, false);
        assert.match(askHtml, /react-slot p-ask/);
        assert.match(askHtml, /<span class="rp-badge">询问<\/span>/);

        // 结算期间禁用点击切换
        stateMod.ui.battle = { playerUnitIds: ['unit_1'], units: [unit], busy: true, phase: 'acting' };
        const lockedHtml = dock.slotHTML(slots[0], 0, unit, false);
        assert.match(lockedHtml, /locked/);
        assert.match(lockedHtml, / disabled>/);

        // 非玩家单位在反应页签下渲染为只读
        stateMod.ui.battle = { playerUnitIds: [], units: [unit], busy: false, phase: 'acting' };
        const readonlyHtml = dock.slotHTML(slots[0], 0, unit, true);
        assert.match(readonlyHtml, /readonly/);
        assert.doesNotMatch(readonlyHtml, /data-reaction-id=/);
    } finally {
        stateMod.ui.battle = prevBattle;
        stateMod.ui.tab = prevTab;
        stateMod.ui.loading = prevLoading;
        stateMod.ui.playing = prevPlaying;
    }
});

test('Ask Player 浮层在动画播放期间隐藏，结束后展示单选与淡灰自定义槽位', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
        runtime: Record<string, any>;
    };
    const askMod = await import(new URL('../../../battle-ui/src/hud/askPlayer.js', import.meta.url).href) as {
        renderAskPlayer: (container: any, options?: { force?: boolean }) => void;
        resetAskState: () => void;
    };

    const makeFakeContainer = () => ({
        hidden: true,
        className: '',
        innerHTML: '',
        querySelector: () => null,
        querySelectorAll: () => [],
    });

    const prevBattle = stateMod.ui.battle;
    const prevPlaying = stateMod.ui.playing;
    const prevQueue = stateMod.runtime.playbackQueue;
    try {
        const container = makeFakeContainer();
        stateMod.ui.battle = {
            battleId: 'b1',
            pendingQuestion: {
                questionId: 'q1',
                question: '是否发动借机攻击？',
                options: ['发动借机攻击', '保留反应'],
                multiSelect: false,
                minSelect: 1,
                maxSelect: 1,
                allowCustom: true,
            },
        };
        // 动画播放期间暂不弹出
        stateMod.ui.playing = true;
        stateMod.runtime.playbackQueue = [];
        askMod.renderAskPlayer(container);
        assert.equal(container.hidden, true);

        // 动画结束后弹出，包含 2 个编号选项 + 第 3 项淡灰「其他想法…」
        stateMod.ui.playing = false;
        askMod.renderAskPlayer(container);
        assert.equal(container.hidden, false);
        assert.match(container.innerHTML, /是否发动借机攻击？/);
        assert.match(container.innerHTML, /data-opt-idx="0"/);
        assert.match(container.innerHTML, /data-opt-idx="1"/);
        assert.match(container.innerHTML, /<span class="ask-idx">3<\/span>/);
        assert.match(container.innerHTML, /placeholder="其他想法…"/);
    } finally {
        askMod.resetAskState();
        stateMod.ui.battle = prevBattle;
        stateMod.ui.playing = prevPlaying;
        stateMod.runtime.playbackQueue = prevQueue;
    }
});
