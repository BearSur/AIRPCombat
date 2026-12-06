import assert from 'node:assert/strict';
import test from 'node:test';

const stateModule: any = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href);
const decisionAiModule: any = await import(new URL('../../../battle-ui/src/hud/decisionAi.js', import.meta.url).href);

const { hooks, ui } = stateModule;
const {
    MAX_VISIBLE_BUBBLES,
    clearDecisionAiTransient,
    computeBubbleAvoidance,
    decisionAiDockControlsHtml,
    dismissSpeechBubble,
    enqueueSpeechBubble,
    handleDecisionAiStreamEvent,
    pauseSpeechBubble,
    renderDecisionAiOverlays,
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

test('高频流式推理事件去重、覆盖层 DOM 原地复用且气泡淡出期间不与思考微标叠层', () => {
    ui.battle = makeSampleBattle();
    clearDecisionAiTransient(ui.battle);

    const prevRenderTokens = hooks.renderTokens;
    let renderTokensCalls = 0;
    hooks.renderTokens = () => { renderTokensCalls += 1; };

    const createMockEl = (tag: string) => {
        const classes = new Set<string>();
        const props = new Map<string, string>();
        const labelSpan = { textContent: '' };
        const el: any = {
            tagName: tag.toUpperCase(),
            dataset: {} as Record<string, string>,
            children: [] as any[],
            style: {
                left: '',
                top: '',
                setProperty: (k: string, v: string) => props.set(k, v),
                getPropertyValue: (k: string) => props.get(k) ?? '',
            },
            classList: {
                toggle: (name: string, force?: boolean) => {
                    if (force === undefined) {
                        if (classes.has(name)) classes.delete(name);
                        else classes.add(name);
                    } else if (force) {
                        classes.add(name);
                    } else {
                        classes.delete(name);
                    }
                },
                contains: (name: string) => classes.has(name),
            },
            set className(v: string) {
                classes.clear();
                for (const token of String(v).split(/\s+/).filter(Boolean)) classes.add(token);
            },
            get className() {
                return Array.from(classes).join(' ');
            },
            innerHTML: '',
            appendChild(child: any) {
                child.parentNode = this;
                this.children.push(child);
                return child;
            },
            remove() {
                if (!this.parentNode) return;
                const idx = this.parentNode.children.indexOf(this);
                if (idx >= 0) this.parentNode.children.splice(idx, 1);
                this.parentNode = null;
            },
            replaceChildren(...nodes: any[]) {
                for (const c of this.children) c.parentNode = null;
                this.children = [];
                for (const n of nodes) this.appendChild(n);
            },
            querySelector(sel: string) {
                if (sel === '.mb-label') return labelSpan;
                return null;
            },
        };
        return el;
    };

    const overlayLayer = createMockEl('div');
    const prevDocument = (globalThis as any).document;
    (globalThis as any).document = {
        querySelector: (sel: string) => (sel === '#token-overlays' ? overlayLayer : null),
        createElement: (tag: string) => createMockEl(tag),
    };
    const project = (unitId: string) => (unitId === 'u_boss' ? { faceX: 320, faceY: 180 } : null);

    try {
        // 1. 连续多条相同状态的 thinking_delta 只触发一次 renderTokens
        handleDecisionAiStreamEvent({ type: 'thinking_delta', scope: 'decision_ai', agentId: 'da_1', actorId: 'u_boss', delta: '第1字' });
        handleDecisionAiStreamEvent({ type: 'thinking_delta', scope: 'decision_ai', agentId: 'da_1', actorId: 'u_boss', delta: '第2字' });
        handleDecisionAiStreamEvent({ type: 'thinking_delta', scope: 'decision_ai', agentId: 'da_1', actorId: 'u_boss', delta: '第3字' });
        assert.equal(renderTokensCalls, 1);

        // 2. 渲染微标后，切换为「⚖ 结算中」并反复重绘时复用同一个 DOM 节点
        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children.length, 1);
        const badgeEl = overlayLayer.children[0];
        assert.equal(badgeEl.dataset.daiRole, 'micro-badge');
        assert.equal(badgeEl.querySelector('.mb-label').textContent, '统筹行动');

        ui.decisionAi.activeThinking = { ...ui.decisionAi.activeThinking, settling: true, label: '⚖ 结算中' };
        renderDecisionAiOverlays(project);
        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children.length, 1);
        assert.equal(overlayLayer.children[0], badgeEl);
        assert.equal(badgeEl.querySelector('.mb-label').textContent, '⚖ 结算中');

        // 3. 发言气泡弹出时微标让位，且多次重绘复用同一个气泡 DOM
        const b = enqueueSpeechBubble({ id: 'sp_reuse', unitId: 'u_boss', text: '受死吧！' });
        assert.ok(b);
        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children.length, 1);
        const bubbleEl = overlayLayer.children[0];
        assert.equal(bubbleEl.dataset.bubbleId, 'sp_reuse');

        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children[0], bubbleEl);

        // 4. 气泡进入 leaving 淡出期间，思考微标不得抢位叠层，且仍复用同一个气泡 DOM
        b.leaving = true;
        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children.length, 1);
        assert.equal(overlayLayer.children[0], bubbleEl);
        assert.equal(bubbleEl.classList.contains('leaving'), true);

        // 5. 气泡彻底移除后，微标再恢复显示
        dismissSpeechBubble('sp_reuse', true);
        renderDecisionAiOverlays(project);
        assert.equal(overlayLayer.children.length, 1);
        assert.equal(overlayLayer.children[0].dataset.daiRole, 'micro-badge');
    } finally {
        clearDecisionAiTransient(ui.battle);
        hooks.renderTokens = prevRenderTokens;
        if (prevDocument === undefined) delete (globalThis as any).document;
        else (globalThis as any).document = prevDocument;
    }
});
