import assert from 'node:assert/strict';
import test from 'node:test';

const stateModule: any = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href);
const decisionAiModule: any = await import(new URL('../../../battle-ui/src/hud/decisionAi.js', import.meta.url).href);

const { ui } = stateModule;
const {
    MAX_VISIBLE_BUBBLES,
    clearDecisionAiTransient,
    computeBubbleAvoidance,
    decisionAiDockControlsHtml,
    dismissSpeechBubble,
    enqueueSpeechBubble,
    handleDecisionAiStreamEvent,
    pauseSpeechBubble,
    resumeSpeechBubble,
} = decisionAiModule;

function makeSampleBattle() {
    return {
        battleId: 'b_dai_ui',
        title: '林道截杀',
        round: 1,
        phase: 'acting',
        currentUnitId: 'u_boss',
        playerUnitIds: ['u_hero'],
        decisionAiEnabled: true,
        decisionAiUnitIds: ['u_boss', 'u_guard'],
        decisionAgents: [{
            id: 'da_1',
            name: '赤牙',
            unitIds: ['u_boss', 'u_guard'],
            profile: {
                persona: '冷酷多疑的山寨头领',
                battleGoal: '活捉目标',
                relationships: ['与主角有旧怨'],
                catchphrases: ['别让我失望'],
            },
        }],
        speeches: [],
        units: [
            { id: 'u_hero', name: '主角', teamId: 'player', position: { x: 2, y: 2 }, resources: { HP: { current: 20, max: 20 } }, buffs: [] },
            { id: 'u_boss', name: '赤牙', teamId: 'enemy', position: { x: 5, y: 2 }, resources: { HP: { current: 30, max: 30 } }, buffs: [] },
            { id: 'u_guard', name: '护卫', teamId: 'enemy', position: { x: 6, y: 2 }, resources: { HP: { current: 18, max: 18 } }, buffs: [] },
            { id: 'u_mob', name: '杂兵', teamId: 'enemy', position: { x: 7, y: 2 }, resources: { HP: { current: 10, max: 10 } }, buffs: [] },
        ],
    };
}

test('方案 B 气泡队列：同屏上限 2 个、悬停保活、相邻左右避让与点击立即收起', () => {
    ui.battle = makeSampleBattle();
    clearDecisionAiTransient(ui.battle);

    const b1 = enqueueSpeechBubble({ id: 'sp1', unitId: 'u_boss', text: '站住！' });
    const b2 = enqueueSpeechBubble({ id: 'sp2', unitId: 'u_guard', text: '遵命！' });
    assert.ok(b1 && b2);
    assert.equal(ui.decisionAi.bubbles.filter((b: { leaving: boolean }) => !b.leaving).length, MAX_VISIBLE_BUBBLES);

    // 悬停保活与移开恢复
    pauseSpeechBubble(b2.id);
    assert.equal(b2.paused, true);
    resumeSpeechBubble(b2.id);
    assert.equal(b2.paused, false);

    // 相邻左右避让
    const shifts = computeBubbleAvoidance([
        { id: 'sp1', x: 300, y: 200 },
        { id: 'sp2', x: 350, y: 205 },
    ]);
    assert.ok((shifts.get('sp1') ?? 0) < 0);
    assert.ok((shifts.get('sp2') ?? 0) > 0);

    // 第 3 个弹出时最早那条进入淡出
    const b3 = enqueueSpeechBubble({ id: 'sp3', unitId: 'u_mob', text: '上啊！' });
    assert.ok(b3);
    assert.equal(b1.leaving, true);
    assert.equal(ui.decisionAi.bubbles.filter((b: { leaving: boolean }) => !b.leaving).length, 2);

    // 立即收起
    dismissSpeechBubble(b3.id, true);
    assert.equal(ui.decisionAi.bubbles.some((b: { id: string }) => b.id === b3.id), false);

    clearDecisionAiTransient(ui.battle);
});

test('方案 B 思考微标状态流转与 #dock 零占地开关归属过滤', () => {
    ui.battle = makeSampleBattle();
    clearDecisionAiTransient(ui.battle);

    // 同组多单位统筹时微标文案为「统筹行动」且记录 squadUnitIds
    handleDecisionAiStreamEvent({
        type: 'thinking_delta',
        scope: 'decision_ai',
        agentId: 'da_1',
        agentName: '赤牙',
        actorId: 'u_boss',
        delta: '先试探对手',
    });
    assert.equal(ui.decisionAi.activeThinking.active, true);
    assert.equal(ui.decisionAi.activeThinking.label, '统筹行动');
    assert.deepEqual(ui.decisionAi.activeThinking.squadUnitIds, ['u_guard']);

    // 嵌套裁判开始结算时微标切换为「⚖ 结算中」
    handleDecisionAiStreamEvent({
        type: 'tool_start',
        scope: 'battle',
        toolCallId: 'c1',
        toolName: 'roll_dice',
        label: '掷骰',
    });
    assert.equal(ui.decisionAi.activeThinking.label, '⚖ 结算中');

    // 外层战斗活动结束清理思考微标
    handleDecisionAiStreamEvent({ type: 'activity_end', scope: 'battle' });
    assert.equal(ui.decisionAi.activeThinking.active, false);

    // #dock 开关只出现在非玩家存活单位，且有档案的单位带「档案」按钮
    const heroHtml = decisionAiDockControlsHtml(ui.battle.units[0]);
    const bossHtml = decisionAiDockControlsHtml(ui.battle.units[1]);
    const mobHtml = decisionAiDockControlsHtml(ui.battle.units[3]);
    assert.equal(heroHtml, '');
    assert.match(bossHtml, /独立 AI/);
    assert.match(bossHtml, /data-dai-dossier="da_1"/);
    assert.match(mobHtml, /裁判托管/);
    assert.doesNotMatch(mobHtml, /data-dai-dossier/);

    clearDecisionAiTransient(ui.battle);
});
