import assert from 'node:assert/strict';
import test from 'node:test';

const stateModule: any = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href);
const bearModule: any = await import(new URL('../../../battle-ui/src/hud/assistantBear.js', import.meta.url).href);
const tipsModule: any = await import(new URL('../../../battle-ui/assets/assistant/bear-tips.js', import.meta.url).href);

const { ui } = stateModule;
const {
    BEAR_DESKTOP_SIZE,
    BEAR_MOBILE_SIZE,
    BEAR_SLEEP_IDLE_MS,
    clampBearPos,
    computeFloatPanelGeometry,
    drawNextRandomTip,
    getBearSize,
    handleAssistantStreamEvent,
    resetAssistantTransient,
    resolveBearMood,
} = bearModule;
const { BEAR_TIPS } = tipsModule;

function makeSampleBattle(overrides: Record<string, unknown> = {}) {
    return {
        battleId: 'b_bear_ui',
        title: '林道遭遇',
        round: 2,
        phase: 'acting',
        currentUnitId: 'u_erin',
        playerUnitIds: ['u_erin'],
        assistantEnabled: true,
        assistantBusy: false,
        assistantMessages: [],
        pendingQuestion: null,
        units: [
            {
                id: 'u_erin',
                name: '艾琳',
                teamId: 'player',
                position: { x: 2, y: 3 },
                resources: { HP: { current: 40, max: 48 } },
                buffs: [],
            },
        ],
        ...overrides,
    };
}

test('小熊 8 组表情严格遵守优先级：act > think > notice > sorry > happy > tip > sleep > idle', () => {
    const now = 1_000_000;
    const baseBattle = makeSampleBattle();
    const baseAssistant = {
        open: false,
        streaming: false,
        sending: false,
        activeWriteTool: false,
        lastError: '',
        moodOverride: null,
        moodOverrideUntil: 0,
        activeTip: '',
        tipsMuted: false,
        lastInteractAt: now,
    };

    assert.equal(resolveBearMood(baseAssistant, baseBattle, now), 'idle');
    assert.equal(resolveBearMood({ ...baseAssistant, tipsMuted: true }, baseBattle, now), 'sleep');
    assert.equal(resolveBearMood({ ...baseAssistant, lastInteractAt: now - BEAR_SLEEP_IDLE_MS }, baseBattle, now), 'sleep');
    assert.equal(resolveBearMood({ ...baseAssistant, activeTip: '按 H 查看高度图', tipsMuted: true }, baseBattle, now), 'tip');
    assert.equal(resolveBearMood({ ...baseAssistant, moodOverride: 'happy', moodOverrideUntil: now + 2000, activeTip: '提示' }, baseBattle, now), 'happy');
    assert.equal(resolveBearMood({ ...baseAssistant, lastError: '请求失败', moodOverride: 'happy', moodOverrideUntil: now + 2000 }, baseBattle, now), 'sorry');
    assert.equal(resolveBearMood({ ...baseAssistant, lastError: '请求失败' }, makeSampleBattle({ pendingQuestion: { questionId: 'q1' } }), now), 'notice');
    assert.equal(resolveBearMood({ ...baseAssistant, streaming: true }, makeSampleBattle({ pendingQuestion: { questionId: 'q1' } }), now), 'think');
    assert.equal(resolveBearMood({ ...baseAssistant, streaming: true, activeWriteTool: true }, makeSampleBattle({ pendingQuestion: { questionId: 'q1' } }), now), 'act');
});

test('小熊事件流独立消费 scope=assistant，区分只读思考与写指令执行状态', () => {
    ui.battle = makeSampleBattle();
    resetAssistantTransient(true);

    // 非 assistant 事件不消费
    assert.equal(handleAssistantStreamEvent({ type: 'activity_start', scope: 'battle', label: '裁判结算' }), false);

    assert.equal(handleAssistantStreamEvent({ type: 'activity_start', scope: 'assistant', label: '小熊分析中…' }), true);
    assert.equal(ui.assistant.streaming, true);
    assert.equal(ui.assistant.activeWriteTool, false);

    assert.equal(handleAssistantStreamEvent({
        type: 'tool_start',
        scope: 'assistant',
        toolCallId: 't_read',
        toolName: 'preview_move_path',
        label: '预览路径',
    }), true);
    assert.equal(ui.assistant.activeWriteTool, false);
    assert.equal(resolveBearMood(ui.assistant, ui.battle), 'think');

    assert.equal(handleAssistantStreamEvent({
        type: 'tool_start',
        scope: 'assistant',
        toolCallId: 't_write',
        toolName: 'issue_player_command',
        label: '下达战术指令',
    }), true);
    assert.equal(ui.assistant.activeWriteTool, true);
    assert.equal(resolveBearMood(ui.assistant, ui.battle), 'act');

    assert.equal(handleAssistantStreamEvent({
        type: 'tool_end',
        scope: 'assistant',
        toolCallId: 't_write',
        toolName: 'issue_player_command',
        isError: false,
    }), true);
    assert.equal(ui.assistant.activeWriteTool, false);

    assert.equal(handleAssistantStreamEvent({ type: 'text_delta', scope: 'assistant', delta: '已经帮你执行完毕啦～' }), true);
    assert.equal(ui.assistant.streamText, '已经帮你执行完毕啦～');

    assert.equal(handleAssistantStreamEvent({ type: 'activity_end', scope: 'assistant' }), true);
    assert.equal(ui.assistant.streaming, false);
    assert.equal(ui.assistant.streamText, '');
    resetAssistantTransient(true);
});

test('洗牌随机 Tips 词库一轮不重复，且桌面 148px / 手机 88px 与防出界翻转计算正确', () => {
    assert.ok(Array.isArray(BEAR_TIPS) && BEAR_TIPS.length >= 4);
    const localState = { tipBag: [] as string[] };
    const seen = new Set<string>();
    for (let i = 0; i < BEAR_TIPS.length; i += 1) {
        const tip: string = drawNextRandomTip(localState, BEAR_TIPS);
        assert.ok(tip.length > 0);
        seen.add(tip);
    }
    assert.equal(seen.size, BEAR_TIPS.length);

    // 桌面 vs 手机尺寸
    assert.equal(getBearSize(1280), BEAR_DESKTOP_SIZE);
    assert.equal(getBearSize(680), BEAR_MOBILE_SIZE);
    assert.equal(getBearSize(390), BEAR_MOBILE_SIZE);

    // 边界钳制
    const clamped = clampBearPos(9999, -50, 1280, 800);
    assert.equal(clamped.x, 1280 - BEAR_DESKTOP_SIZE - 8);
    assert.equal(clamped.y, 8);

    // 小熊在底部时浮窗优先展开在正上方；拖到顶部时自动翻到正下方
    const bottomGeom = computeFloatPanelGeometry({ x: 16, y: 636 }, 1280, 800);
    assert.equal(bottomGeom.flippedBelow, false);
    assert.equal(bottomGeom.width, 340);

    const topGeom = computeFloatPanelGeometry({ x: 16, y: 20 }, 1280, 800);
    assert.equal(topGeom.flippedBelow, true);
    assert.ok(topGeom.top >= 20 + BEAR_DESKTOP_SIZE + 8);

    // 手机窄屏自适应宽高
    const mobileGeom = computeFloatPanelGeometry({ x: 10, y: 700 }, 360, 800);
    assert.equal(mobileGeom.width, 336);
    assert.equal(mobileGeom.height, 340);
});
