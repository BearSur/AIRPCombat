import assert from 'node:assert/strict';
import test from 'node:test';

function makeBattle(overrides: Record<string, unknown> = {}) {
    return {
        battleId: 'battle-sl-1',
        title: '荒谷伏击战',
        round: 2,
        phase: 'acting',
        busy: false,
        error: '',
        rollbackSeq: 0,
        currentUnitId: 'erin',
        playerUnitIds: ['erin'],
        turnOrder: ['erin', 'goblin'],
        units: [
            {
                id: 'erin',
                name: '艾琳',
                teamId: 'party',
                resources: { HP: { current: 14, max: 24 } },
            },
            {
                id: 'goblin',
                name: '哥布林',
                teamId: 'enemy',
                resources: { HP: { current: 8, max: 12 } },
            },
        ],
        narrations: [{ round: 2, actorId: 'erin', text: '艾琳施放「火球术」造成 8 点火焰伤害。', tone: 'normal' }],
        checkpoints: [
            {
                id: '0',
                seq: 0,
                round: 1,
                actorId: 'erin',
                actorName: '艾琳',
                title: '战斗开始',
                actionLabel: '艾琳 · 战斗开始',
                narration: '遭遇战开始。',
                isAnchor: true,
                pinned: false,
                hasHazardSurface: false,
                units: [
                    { id: 'erin', name: '艾琳', teamId: 'party', hp: 24, maxHp: 24 },
                    { id: 'goblin', name: '哥布林', teamId: 'enemy', hp: 12, maxHp: 12 },
                ],
            },
            {
                id: '1',
                seq: 1,
                round: 1,
                actorId: 'erin',
                actorName: '艾琳',
                title: '移至 (3, 4)',
                actionLabel: '艾琳 · 移至 (3, 4)',
                narration: '艾琳前进至掩体旁。',
                isAnchor: false,
                pinned: true,
                hasHazardSurface: false,
                units: [
                    { id: 'erin', name: '艾琳', teamId: 'party', hp: 24, maxHp: 24 },
                    { id: 'goblin', name: '哥布林', teamId: 'enemy', hp: 12, maxHp: 12 },
                ],
            },
            {
                id: '2',
                seq: 2,
                round: 2,
                actorId: 'erin',
                actorName: '艾琳',
                title: '施放「火球术」',
                actionLabel: '艾琳 · 施放「火球术」',
                narration: '火焰灼烧战场。',
                isAnchor: false,
                pinned: false,
                hasHazardSurface: true,
                units: [
                    { id: 'erin', name: '艾琳', teamId: 'party', hp: 18, maxHp: 24 },
                    { id: 'goblin', name: '哥布林', teamId: 'enemy', hp: 12, maxHp: 12 },
                ],
            },
        ],
        ...overrides,
    };
}

function makeState(battle: ReturnType<typeof makeBattle> | null) {
    return {
        battle,
        playing: false,
        settleOpen: false,
        timeline: {
            open: false,
            selectedId: null as string | null,
            filterPinned: false,
            shattering: false,
            committing: false,
            lastRolledBackId: null as string | null,
        },
    };
}

test('时间轴开关、节点点击选中/取消、钉住筛选与键盘导航符合方案 A 规范', async () => {
    const timeline = await import(new URL('../../../battle-ui/src/hud/timeline.js', import.meta.url).href) as {
        CURRENT_NODE_ID: string;
        buildTimelineEntries: (battle: any, opts?: { filterPinned?: boolean }) => any[];
        openTimeline: (state?: any) => boolean;
        closeTimeline: (state?: any) => boolean;
        toggleTimeline: (nextOpen?: boolean, state?: any) => boolean;
        selectTimelineNode: (id: string, state?: any) => string | null;
        setTimelineFilterPinned: (filterPinned: boolean, state?: any) => void;
        handleTimelineKeydown: (event: any, state?: any) => boolean;
    };

    // 无检查点时不可打开
    const emptyState = makeState(makeBattle({ checkpoints: [] }));
    assert.equal(timeline.openTimeline(emptyState), false);
    assert.equal(emptyState.timeline.open, false);

    // 首次打开默认不展开详情（selectedId === null）
    const state = makeState(makeBattle());
    assert.equal(timeline.openTimeline(state), true);
    assert.equal(state.timeline.open, true);
    assert.equal(state.timeline.selectedId, null);

    // 列表包含全部检查点 + 末尾虚拟「此刻」节点
    const allEntries = timeline.buildTimelineEntries(state.battle, { filterPinned: false });
    assert.deepEqual(allEntries.map(e => e.id), ['0', '1', '2', timeline.CURRENT_NODE_ID]);
    assert.equal(allEntries.at(-1)?.isCurrent, true);

    // 点击节点选中，再点同一节点取消选中
    assert.equal(timeline.selectTimelineNode('2', state), '2');
    assert.equal(state.timeline.selectedId, '2');
    assert.equal(timeline.selectTimelineNode('2', state), null);
    assert.equal(state.timeline.selectedId, null);

    // 选中未钉住节点后切到「仅看钉住」，应仅保留锚点、已钉住节点和「此刻」，并自动清除被滤掉的选中态
    timeline.selectTimelineNode('2', state);
    timeline.setTimelineFilterPinned(true, state);
    assert.equal(state.timeline.filterPinned, true);
    assert.equal(state.timeline.selectedId, null);
    const pinnedEntries = timeline.buildTimelineEntries(state.battle, { filterPinned: true });
    assert.deepEqual(pinnedEntries.map(e => e.id), ['0', '1', timeline.CURRENT_NODE_ID]);

    // 键盘左右切换与 Esc 关闭
    let prevented = 0;
    const mkEvent = (key: string) => ({ key, preventDefault: () => { prevented += 1; } });
    assert.equal(timeline.handleTimelineKeydown(mkEvent('ArrowLeft'), state), true);
    assert.equal(state.timeline.selectedId, '1');
    assert.equal(timeline.handleTimelineKeydown(mkEvent('ArrowLeft'), state), true);
    assert.equal(state.timeline.selectedId, '0');
    assert.equal(timeline.handleTimelineKeydown(mkEvent('ArrowRight'), state), true);
    assert.equal(state.timeline.selectedId, '1');
    assert.equal(timeline.handleTimelineKeydown(mkEvent('Escape'), state), true);
    assert.equal(state.timeline.open, false);
    assert.equal(state.timeline.selectedId, null);
    assert.equal(prevented, 4);

    // toggleTimeline 往返开关
    assert.equal(timeline.toggleTimeline(true, state), true);
    assert.equal(state.timeline.open, true);
    assert.equal(timeline.closeTimeline(state), true);
    assert.equal(state.timeline.open, false);
});

test('快捷撤回目标解析覆盖开局、救场与连续撤回，且同局 rollbackSeq 变更清空播放队列与瞬态', async () => {
    const timeline = await import(new URL('../../../battle-ui/src/hud/timeline.js', import.meta.url).href) as {
        resolveQuickUndoTarget: (battle: any, lastRolledBackId?: string | null) => any;
        isSameBattleRollback: (prev: any, next: any) => boolean;
        resetTransientPlaybackState: (rt: any, state: any, hooks?: Record<string, () => void>) => void;
    };

    const battle = makeBattle();
    // 多步操作后，快捷撤回命中最新检查点（上一步操作前）
    assert.equal(timeline.resolveQuickUndoTarget(battle, null)?.id, '2');
    // 刚回档到 '2' 后再次点快捷撤回，自动退到更前一个节点 '1'
    assert.equal(timeline.resolveQuickUndoTarget(battle, '2')?.id, '1');

    // 仅有 #0 锚点且处于正常可操作态时，无须撤回
    const freshBattle = makeBattle({ checkpoints: [battle.checkpoints[0]] });
    assert.equal(timeline.resolveQuickUndoTarget(freshBattle, null), null);
    // 若仅有 #0 但正处于 AI 结算中 / 报错 / 已结束，仍允许快捷撤回救场
    assert.equal(timeline.resolveQuickUndoTarget(makeBattle({ checkpoints: [battle.checkpoints[0]], busy: true }), null)?.id, '0');
    assert.equal(timeline.resolveQuickUndoTarget(makeBattle({ checkpoints: [battle.checkpoints[0]], phase: 'finished' }), null)?.id, '0');
    assert.equal(timeline.resolveQuickUndoTarget(makeBattle({ checkpoints: [battle.checkpoints[0]], error: '超时' }), null)?.id, '0');
    // 已经回档到 #0 本身时不再重复撤回
    assert.equal(timeline.resolveQuickUndoTarget(freshBattle, '0'), null);

    // 同局 rollbackSeq 变更识别
    const nextSameSeq = makeBattle({ rollbackSeq: 0 });
    const nextRollback = makeBattle({ rollbackSeq: 1 });
    const otherBattle = makeBattle({ battleId: 'battle-sl-2', rollbackSeq: 1 });
    assert.equal(timeline.isSameBattleRollback(battle, nextSameSeq), false);
    assert.equal(timeline.isSameBattleRollback(battle, nextRollback), true);
    assert.equal(timeline.isSameBattleRollback(battle, otherBattle), false);

    // 同局回档清空播放队列、令牌递增、清零临时提问/移动轨迹/AI 胶囊
    const rt = {
        playbackToken: 3,
        playbackQueue: [{ type: 'operation_committed' }],
        pendingFinalBattle: nextSameSeq,
        pendingQuestion: { questionId: 'q1' },
        animatingUnitIds: new Set(['erin']),
        animatedPoses: new Map([['erin', { x: 1, y: 1 }]]),
    };
    const state = makeState(battle);
    state.playing = true;
    state.settleOpen = true;
    const called: string[] = [];
    timeline.resetTransientPlaybackState(rt, state, {
        clearTrail: () => called.push('trail'),
        resetAsk: () => called.push('ask'),
        dismissPill: () => called.push('pill'),
    });

    assert.equal(rt.playbackToken, 4);
    assert.deepEqual(rt.playbackQueue, []);
    assert.equal(rt.pendingFinalBattle, null);
    assert.equal(rt.pendingQuestion, null);
    assert.equal(rt.animatingUnitIds.size, 0);
    assert.equal(rt.animatedPoses.size, 0);
    assert.equal(state.playing, false);
    assert.equal(state.settleOpen, false);
    assert.deepEqual(called, ['trail', 'ask', 'pill']);
});
