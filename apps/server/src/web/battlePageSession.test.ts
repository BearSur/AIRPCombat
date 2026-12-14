import { BattleSession } from '../Agent/BattleSession.js';
import type { BattleStreamEvent } from './battleActivity.js';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { compile } from '@earendil-works/pi-schema';
import assert from 'node:assert/strict';
import test from 'node:test';
import { MoveUnitTool } from '../Agent/tools/MoveUnitTool.js';
import { ExecuteOperationsTool } from '../Agent/tools/ExecuteOperationsTool.js';
import { appendDepartureRecord, createDynamicEntityOperationTools } from '../Battle/dynamicEntities/index.js';
import { createTerrainOperationTools, loadMapSeeds } from '../Battle/terrain/index.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter, customEncounterSchema } from '../Battle/encounters/createCustomEncounter.js';
import { getMaxTargets } from '../Battle/Unit/targeting.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import { WorldSnapshot } from '../Battle/World/WorldSnapshot.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from './battlePageSession.js';
import type { ActionTarget } from './battlePageSession.js';

type UnitInput = Parameters<typeof createCustomEncounter>[0]['units'][number];
type ExtraUnit = Pick<UnitInput, 'name' | 'position'> & Partial<Pick<UnitInput, 'hp' | 'teamId'>>;

function encounterInput(unitOverrides: Partial<UnitInput> = {}, extraUnits: ExtraUnit[] = []): Parameters<typeof createCustomEncounter>[0] {
    const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
        wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
    return {
        title: '战术动作测试', mapId: 'camp', units: [
            { name: '旅人', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 },
                stats, hp: { max: 10 }, skills: [], ...unitOverrides },
            { name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, stats, hp: { max: 10 }, skills: [] },
            ...extraUnits.map((unit): UnitInput => ({
                teamId: '守卫', controller: 'agent', stats, hp: { max: 10 }, skills: [], ...unit,
            })),
        ],
    };
}

function createEncounter(unitOverrides: Partial<UnitInput> = {}) {
    return createCustomEncounter(encounterInput(unitOverrides));
}

function createActionFixture(unitOverrides: Partial<UnitInput> = {}, extraUnits: ExtraUnit[] = []) {
    const encounter = createCustomEncounter(encounterInput(unitOverrides, extraUnits));
    const [player, enemy] = encounter.world.units;
    assert.ok(player && enemy);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential',
            async prompt(input) { prompts.push(input); },
            abort() {},
        },
    });
    const act = (
        kind: 'dash' | 'defend' | 'disengage' | 'help' | 'jump' | 'shove',
        target: ActionTarget = { kind: 'self' },
    ) => {
        const skill = player.skills.find(skill => skill.kind === kind);
        assert.ok(skill);
        return session.act(session.view.revision, { kind: 'skill', skillId: skill.id, target });
    };
    return { act, player, enemy, prompts, session, world: encounter.world };
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(complete => { resolve = complete; });
    return { promise, resolve };
}

function badRequest(message: string) {
    return (error: unknown) => error instanceof WebBattleError && error.status === 400 && error.message === message;
}

function createRoundEndFixture() {
    const encounter = createEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    flow.advancePhase('acting');
    flow.advancePhase('turn_end');
    return { encounter, flow };
}

test('已提交操作的日志记录开始轮次，跨轮时快照同时反映最新轮次', async () => {
    const { encounter } = createRoundEndFixture();
    const tool = new ExecuteOperationsTool(encounter.world);
    let emit: (event: AgentEvent) => void;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential',
            subscribe(listener) { emit = listener; return () => {}; },
            async prompt() {
                const toolCallId = 'advance-round';
                const toolName = tool.name;
                const args = {
                    operations: [
                        {
                            name: '结束本轮', narration: '守卫结束行动。',
                            calls: [{ tool: 'advance_phase', arguments: { toPhase: 'turn_start' } }],
                        },
                        {
                            name: '准备行动', narration: '旅人准备行动。',
                            calls: [{ tool: 'advance_phase', arguments: { toPhase: 'acting' } }],
                        },
                    ],
                };
                const result = await tool.execute(toolCallId, args, undefined, partialResult => {
                    emit({ type: 'tool_execution_update', toolCallId, toolName, args, partialResult });
                });
                emit({ type: 'tool_execution_end', toolCallId, toolName, result, isError: result.isError ?? false });
            },
            abort() {},
        },
    });
    const committedRounds: { narration: number | undefined; snapshotNarration: number | undefined; snapshot: number }[] = [];
    session.subscribe(event => {
        if (event.type === 'operation_committed') {
            committedRounds.push({
                narration: event.narration?.round,
                snapshotNarration: event.snapshot.narrations.at(-1)?.round,
                snapshot: event.snapshot.round,
            });
        }
    });

    await session.start();

    assert.equal(session.view.error, undefined);
    assert.deepEqual(committedRounds, [
        { narration: 1, snapshotNarration: 1, snapshot: 2 },
        { narration: 2, snapshotNarration: 2, snapshot: 2 },
    ]);
    assert.deepEqual(session.view.narrations.map(({ text, round }) => ({ text, round })), [
        { text: '守卫结束行动。', round: 1 },
        { text: '旅人准备行动。', round: 2 },
    ]);
});

test('没有已提交操作日志时，最终回复记录结算后的轮次', async () => {
    const { encounter, flow } = createRoundEndFixture();
    let emit: (event: AgentEvent) => void;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential',
            subscribe(listener) { emit = listener; return () => {}; },
            async prompt() {
                flow.advancePhase('turn_start');
                flow.advancePhase('acting');
                emit({
                    type: 'message_end',
                    message: {
                        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                        stopReason: 'stop', content: [{ type: 'text', text: '旅人可以行动了。' }],
                        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    },
                });
            },
            abort() {},
        },
    });

    await session.start();

    assert.equal(session.view.error, undefined);
    assert.deepEqual(session.view.narrations, [
        { text: '旅人可以行动了。', actorId: encounter.playerUnitIds[0], tone: 'normal', round: 2 },
    ]);
});

test('提前结算的日志记录当前轮次', async () => {
    const { session, world } = createActionFixture();
    world.battleState.round = 3;

    await session.act(session.view.revision, { kind: 'settle', reason: '双方停手' });

    assert.equal(session.view.phase, 'finished');
    assert.deepEqual(session.view.narrations, [
        { text: '战斗提前结算：双方停手', tone: 'normal', round: 3 },
    ]);
});

test('前端提前结算弹窗提交的动作可被服务端 parseBattleAction 识别并完成结算', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: {
            battle: unknown;
            loading: boolean;
            playing: boolean;
            settleOpen: boolean;
            settleReason: string;
        };
        hooks: { sendAction: (action: unknown) => void };
    };
    const panelsMod = await import(new URL('../../../battle-ui/src/hud/panels.js', import.meta.url).href) as {
        confirmEarlySettle: () => void;
    };

    const actions: unknown[] = [];
    const prevSendAction = stateMod.hooks.sendAction;
    const prevBattle = stateMod.ui.battle;
    stateMod.hooks.sendAction = action => actions.push(action);
    stateMod.ui.loading = false;
    stateMod.ui.playing = false;

    try {
        stateMod.ui.battle = { phase: 'acting', busy: false };
        stateMod.ui.settleOpen = true;
        stateMod.ui.settleReason = '  双方停手谈判  ';
        panelsMod.confirmEarlySettle();

        stateMod.ui.settleOpen = true;
        stateMod.ui.settleReason = '   ';
        panelsMod.confirmEarlySettle();

        assert.deepEqual(actions, [
            { kind: 'settle', reason: '双方停手谈判' },
            { kind: 'settle' },
        ]);

        const { session } = createActionFixture();
        await session.act(session.view.revision, parseBattleAction(actions[0]));
        assert.equal(session.view.phase, 'finished');
        assert.equal(session.view.endReason, '双方停手谈判');
        assert.deepEqual(parseBattleAction(actions[1]), { kind: 'settle' });
    } finally {
        stateMod.hooks.sendAction = prevSendAction;
        stateMod.ui.battle = prevBattle;
        stateMod.ui.settleOpen = false;
        stateMod.ui.settleReason = '';
    }
});

test('网页解析延迟行动并生成仅调用 delay_turn 的玩家指令，状态返回独立列表', async () => {
    const { session, prompts, player, enemy, world } = createActionFixture();
    const action = parseBattleAction({ kind: 'delayTurn' });
    assert.deepEqual(action, { kind: 'delayTurn' });
    assert.deepEqual(session.view.delayedUnitIds, []);
    await session.act(session.view.revision, action);
    assert.equal(prompts.length, 1);
    const instruction = `${player.name}（${player.id}）选择延迟行动。仅通过 execute_operations 调用 delay_turn 将本角色移至本轮末尾，随后按规则继续自动结算，直到下一个需要玩家输入的回合或战斗结束。`;
    assert.ok(prompts[0]?.includes(instruction));

    new BattleFlow(world).delayCurrentTurn();
    const view = session.view;
    assert.deepEqual(view.turnOrder, [enemy.id, player.id]);
    assert.deepEqual(view.delayedUnitIds, [player.id]);
    view.delayedUnitIds.length = 0;
    assert.deepEqual(session.view.delayedUnitIds, [player.id]);
});

test('网页以 400 拒绝不符合延迟条件的请求，且不会请求 Agent', async () => {
    const { session, prompts, player, enemy, world } = createActionFixture();
    const delay = () => session.act(session.view.revision, { kind: 'delayTurn' });
    for (const key of ['ACTION', 'BONUS_ACTION', 'MOVE']) {
        const resource = player.resources[key]!;
        resource.current -= 1;
        await assert.rejects(delay(), badRequest('本回合已执行过行动或移动，无法延迟行动'));
        resource.current += 1;
    }
    enemy.resources.HP!.current = 0;
    await assert.rejects(delay(), badRequest('当前角色已是本轮最后一位可行动单位，无法继续延迟'));
    world.battleState.delayedUnitIds = [player.id];
    await assert.rejects(delay(), badRequest('当前角色本轮已经延迟过行动'));
    player.resources.HP!.current = 0;
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    player.resources.HP!.current = 1;
    world.battleState.phase = 'turn_start';
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    world.battleState.phase = 'acting';
    world.battleState.turnIndex = 1;
    enemy.resources.HP!.current = 1;
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    assert.deepEqual(prompts, []);
});

test('网页解析托管动作并校验单位 ID 和布尔值', () => {
    const action = { kind: 'setAutoControl', unitId: 'unit_1', enabled: false };
    assert.deepEqual(parseBattleAction(action), action);
    for (const fields of [{ unitId: ' ' }, { unitId: 1 }, { enabled: 'false' }, { enabled: undefined }]) {
        assert.throws(() => parseBattleAction({ ...action, ...fields }), badRequest('战斗操作类型或参数无效'));
    }
});

test('网页独立切换角色托管，忙碌时用旧版本取消并立即同步', async () => {
    const encounter = createTestEncounter();
    const [warriorId, mageId] = encounter.playerUnitIds;
    assert.ok(warriorId && mageId);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const prompts: string[] = [];
    let resumePrompt!: () => void;
    const promptGate = new Promise<void>(resolve => { resumePrompt = resolve; });
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential',
            async prompt(input) {
                prompts.push(input);
                await promptGate;
            },
            abort() {},
        },
    });
    const syncs: (typeof session.view)[] = [];
    session.subscribe(event => {
        if (event.type === 'battle_sync') syncs.push(event.battle);
    });
    const { revision } = session.view;
    const toggle = (unitId: string, enabled: boolean) => session.act(revision, { kind: 'setAutoControl', unitId, enabled });

    await assert.rejects(toggle('unit_3', true), badRequest('角色不属于本场玩家可控角色：unit_3'));
    await toggle(mageId, true);
    assert.equal(prompts.length, 0);
    assert.equal(session.view.needsPlayerInput, true);
    assert.deepEqual(session.view.aiControlledPlayerUnitIds, [mageId]);
    assert.deepEqual(session.view.playerUnitIds, [warriorId, mageId]);
    await toggle(mageId, true);
    assert.equal(syncs.length, 1);
    assert.equal(session.view.revision, revision + 1);

    const automaticRun = toggle(warriorId, true);
    try {
        assert.equal(prompts.length, 1);
        assert.doesNotMatch(prompts[0]!, /玩家消息/);
        assert.deepEqual(session.view.aiControlledPlayerUnitIds, [mageId, warriorId]);
        assert.equal(session.view.needsPlayerInput, false);
        assert.equal(session.view.busy, true);

        await toggle(warriorId, false);
        const cancellation = syncs.at(-1);
        assert.deepEqual(cancellation, session.view);
        assert.deepEqual(cancellation?.aiControlledPlayerUnitIds, [mageId]);
        assert.equal(cancellation?.revision, revision + 3);
        assert.equal(cancellation?.busy, true);
        assert.equal(cancellation?.needsPlayerInput, true);
    } finally {
        resumePrompt();
        await automaticRun;
    }
    assert.equal(session.view.error, undefined);
    assert.equal(session.view.busy, false);
    assert.equal(session.view.needsPlayerInput, true);
    assert.equal(prompts.length, 1);
});

test('开局拒绝重复资源键、标准资源冲突和超过上限的当前值', () => {
    const ammo = { key: 'ammo', name: '弹药', current: 1, max: 3 };
    assert.throws(() => createEncounter({ customResources: [ammo, ammo] }), /ammo.*重复/);
    for (const key of ['HP', 'MP', 'SP', 'MOVE', 'ACTION', 'BONUS_ACTION', 'REACTION']) {
        assert.throws(() => createEncounter({ customResources: [{ ...ammo, key }] }), /与系统资源冲突/);
    }
    assert.throws(() => createEncounter({ customResources: [{ ...ammo, current: 4 }] }), /不能超过 max/);
});

test('开局拒绝叠层超过上限的自定义状态', () => {
    const invalidStacks = { remainingRounds: 1, stacks: 3, maxStacks: 2 };
    assert.throws(() => createEncounter({
        initialBuffs: [{ kind: 'custom', name: '灼烧', description: '燃烧', effect: '扣血', ...invalidStacks }],
    }), /stacks 不能超过 maxStacks/);
});

for (const [kind, name] of [['dash', '疾跑'], ['defend', '防御'], ['disengage', '脱离']] as const) {
    test(`${name}拒绝其他单位和格子目标，接受两种自身目标`, async () => {
        const { act, player, enemy, prompts, session } = createActionFixture();
        const invalidTarget = badRequest(`${name}只能对自身使用`);
        await assert.rejects(act(kind, { kind: 'unit', unitId: enemy.id }), invalidTarget);
        await assert.rejects(act(kind, { kind: 'cell', x: 1, y: 1 }), invalidTarget);
        assert.equal(prompts.length, 0);

        await act(kind);
        await act(kind, { kind: 'unit', unitId: player.id });
        assert.equal(prompts.length, 2);
        assert.equal(prompts[0], prompts[1]);
        assert.match(prompts[0] ?? '', new RegExp(`${player.id}.*${name}.*kind=${kind}`));
        assert.equal(session.view.error, undefined);
        assert.equal(session.view.currentUnitId, player.id);
        assert.equal(session.view.phase, 'acting');
    });
}

test('疾跑、防御与脱离校验 ACTION，并将各自的扣费和结算规则交给 Agent', async () => {
    const { act, player, prompts } = createActionFixture();
    delete player.resources.BONUS_ACTION;
    const action = player.resources.ACTION!;
    action.current = 0;
    const noAction = badRequest('本回合没有可用的动作');
    await assert.rejects(act('dash'), noAction);
    await assert.rejects(act('defend'), noAction);
    await assert.rejects(act('disengage'), noAction);
    assert.equal(prompts.length, 0);

    action.current = 1;
    await act('dash');
    await act('defend');
    await act('disengage');
    assert.match(prompts[0] ?? '', /execute_operations 调用 dash，保持当前回合/);
    assert.match(prompts[1] ?? '', /扣除 1 ACTION.*add_buff.*防御姿态.*category: 'buff'.*remainingRounds: 1.*劣势.*不含反击.*保持当前回合/);
    assert.match(prompts[2] ?? '', /扣除 1 ACTION.*add_buff.*脱离.*category: 'buff'.*remainingRounds: 1.*不触发敌方借机攻击.*保持当前回合/);
});

test('协助校验 ACTION、友军阵营与相邻距离，并在指令中写明白名单与黑名单', async () => {
    const { act, player, enemy, prompts, world } = createActionFixture(
        {},
        [
            { name: '近友', teamId: '旅人', position: { x: 1, y: 2 } },
            { name: '远友', teamId: '旅人', position: { x: 4, y: 1 } },
        ],
    );
    const nearAlly = world.units.find(unit => unit.name === '近友')!;
    const farAlly = world.units.find(unit => unit.name === '远友')!;

    await assert.rejects(act('help', { kind: 'cell', x: 1, y: 2 }), badRequest('协助必须指定一名存活角色'));

    player.resources.ACTION!.current = 0;
    await assert.rejects(act('help', { kind: 'unit', unitId: nearAlly.id }), badRequest('本回合没有可用的动作'));
    assert.equal(prompts.length, 0);

    player.resources.ACTION!.current = 1;
    await act('help', { kind: 'unit', unitId: nearAlly.id });
    assert.match(prompts[0] ?? '', new RegExp(`相邻友军${nearAlly.name}（${nearAlly.id}）.*kind=help.*扣除 1 ACTION.*唤醒睡眠.*不可解除石化.*保持当前回合`));

    await act('help', { kind: 'unit', unitId: farAlly.id });
    assert.match(prompts[1] ?? '', new RegExp(`相距 3 格的友军.*${farAlly.id}.*kind=help`));

    await act('help', { kind: 'unit', unitId: enemy.id });
    assert.match(prompts[2] ?? '', new RegExp(`非友方角色.*${enemy.id}.*kind=help`));

    await act('help', { kind: 'unit', unitId: player.id });
    assert.match(prompts[3] ?? '', /对自身使用.*kind=help.*自救.*扣除 1 ACTION.*保持当前回合/);
});

test('跳跃校验附赠动作、平面加爬升移动力、地形阻挡，并计算主动跳落 1d3 伤害', async () => {
    const { act, player, enemy, prompts, world } = createActionFixture();
    for (const row of world.battleMap.grids) {
        for (const grid of row) grid.height = 0;
    }
    // 玩家在 (1, 1) 高度 0；(1, 2) 高度 2（跳上需 1+2=3 MOVE）；(2, 1) 被敌方占据；
    // (3, 1) 高度 0 但中间 (2, 1) 设为高度 3 阻挡直线路径；(1, 3) 高度 3；
    world.battleMap.grids[2]![1]!.height = 2;
    world.battleMap.grids[1]![2]!.height = 3;
    world.battleMap.grids[3]![1]!.height = 3;

    await assert.rejects(act('jump', { kind: 'unit', unitId: enemy.id }), badRequest('跳跃必须指定一个空地落点'));
    await assert.rejects(act('jump', { kind: 'cell', x: 1, y: 1 }), badRequest('跳跃目标格不能是当前所在格'));
    await assert.rejects(act('jump', { kind: 'cell', x: 2, y: 1 }), badRequest('目标格已有存活单位'));

    player.resources.BONUS_ACTION!.current = 0;
    await assert.rejects(act('jump', { kind: 'cell', x: 1, y: 2 }), badRequest('本回合没有可用的附赠动作'));

    player.resources.BONUS_ACTION!.current = 1;
    player.resources.MOVE!.current = 2;
    await assert.rejects(
        act('jump', { kind: 'cell', x: 1, y: 2 }),
        badRequest('跳跃至 (1, 2) 需要 3 MOVE（平面 1 + 爬升 2），当前仅剩 2 MOVE'),
    );
    assert.equal(prompts.length, 0);

    player.resources.MOVE!.current = 4;
    await act('jump', { kind: 'cell', x: 1, y: 2 });
    assert.match(prompts[0] ?? '', /kind=jump.*高度 0.*\(1, 2\).*高度 2.*扣除 1 BONUS_ACTION 与 3 MOVE.*style: 'jump'.*借机攻击.*安全落地无坠落伤害/);

    await act('jump', { kind: 'cell', x: 3, y: 1 });
    assert.match(prompts[1] ?? '', /路径\/落点阻挡事实：跳跃直线路径被更高地形阻挡/);

    // 模拟在高台高度 5 跳落至高度 1（落差 4，超出 2 级部分为 2 级）
    world.battleMap.grids[1]![1]!.height = 5;
    world.battleMap.grids[2]![1]!.height = 1;
    await act('jump', { kind: 'cell', x: 1, y: 2 });
    assert.match(prompts[2] ?? '', /扣除 1 BONUS_ACTION 与 1 MOVE.*主动跳落高差 4 级.*超出 2 级.*相对刻度结算坠落伤害/);
    assert.doesNotMatch(prompts[2] ?? '', /2d3/);
});

test('跳跃将不可站立地形、冰墙与落点陷阱作为事实附注给裁判裁定', async () => {
    const { act, world, prompts } = createActionFixture();
    const to = { kind: 'cell', x: 1, y: 3 } as const;
    for (const row of world.battleMap.grids) for (const cell of row) cell.height = 0;
    loadMapSeeds(world, { surfaces: [{ cells: [to], name: '深水', description: '', passable: false, visual: {} }] });
    await act('jump', to);
    assert.match(prompts[0]!, /路径\/落点阻挡事实：目标格深水无法立足/);
    const erase = createTerrainOperationTools(world).find(tool => tool.name === 'remove_surface_effect')!;
    await erase.execute('erase', { cells: [{ x: to.x, y: to.y }] });
    loadMapSeeds(world, { props: [
        { name: '捕兽夹', description: '踩踏触发', hazardLabel: '陷阱', gridPosition: to },
    ] });
    await act('jump', to);
    assert.match(prompts[1]!, /落点事实.*捕兽夹.*踩踏/);
    loadMapSeeds(world, { props: [{ name: '冰墙', blocksLineOfSight: true, gridPosition: { x: 1, y: 2 } }] });
    await act('jump', to);
    assert.match(prompts[2]!, /路径\/落点阻挡事实：跳跃直线路径被冰墙阻挡/);
});

test('撤离点按地图提供技能并记录安全离场', async () => {
    const { session, player, world, prompts } = createActionFixture();
    world.terrain.props.length = 0;
    const skill = () => session.view.units[0]?.skills.find(skill => skill.kind === 'evacuate');
    assert.equal(skill(), undefined);
    loadMapSeeds(world, { props: [{ name: '撤离点', category: 'evacuation', gridPosition: { x: 1, y: 2 } }] });
    const skillId = skill()!.id;
    const act = () => session.act(session.view.revision, { kind: 'skill', skillId, target: { kind: 'self' } });
    await assert.rejects(act(), badRequest('撤离需要站在撤离点格上'));
    player.gridPosition.y = 2;
    player.resources.ACTION!.current = 0;
    await assert.rejects(act(), badRequest('本回合没有可用的动作'));
    player.resources.ACTION!.current = 1;
    player.resources.BONUS_ACTION!.current = 0;
    await assert.rejects(act(), badRequest('「撤离」需要 1 BONUS_ACTION，当前仅剩 0'));
    player.resources.BONUS_ACTION!.current = 1;
    await act();
    assert.match(prompts[0]!, /1 ACTION 与 1 BONUS_ACTION.*remove_unit.*evacuated.*finish_battle.*撤离成功/);
    const remove = createDynamicEntityOperationTools(world).find(tool => tool.name === 'remove_unit')!;
    await remove.execute('test', { unitId: player.id, reasonKind: 'evacuated', reason: '穿过出口' });
    assert.ok(!world.units.includes(player));
    const appendixLines: string[] = [];
    appendDepartureRecord(world.dynamicEntities, { unitNames: new Map(), appendixLines });
    assert.match(appendixLines.join(' '), /旅人 成功撤离/);
});

test('推挤校验附赠动作与相邻距离，按算法二计算击退格数并区分友军免检定与敌方对抗', async () => {
    const { act, player, enemy, prompts, world } = createActionFixture(
        { stats: { strength: 18, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 } },
        [
            { name: '近友', teamId: '旅人', position: { x: 1, y: 2 } },
            { name: '远敌', position: { x: 4, y: 1 } },
        ],
    );
    const nearAlly = world.units.find(unit => unit.name === '近友')!;
    const farEnemy = world.units.find(unit => unit.name === '远敌')!;

    await assert.rejects(act('shove', { kind: 'cell', x: 2, y: 1 }), badRequest('推挤必须指定一名存活角色'));
    await assert.rejects(act('shove', { kind: 'unit', unitId: player.id }), badRequest('推挤不能以自身为目标'));

    player.resources.BONUS_ACTION!.current = 0;
    await assert.rejects(act('shove', { kind: 'unit', unitId: enemy.id }), badRequest('本回合没有可用的附赠动作'));
    assert.equal(prompts.length, 0);

    // 力量 18 -> 调整值 +4 -> 推挤格数 1 + floor(4 / 2) = 3 格
    player.resources.BONUS_ACTION!.current = 1;
    await act('shove', { kind: 'unit', unitId: enemy.id });
    assert.match(prompts[0] ?? '', new RegExp(`${enemy.id}.*kind=shove.*扣除 1 BONUS_ACTION.*推挤对抗.*非石化的强控.*强制位移 3 格.*style: 'forced'.*不触发借机攻击.*规则刻度结算碰撞与坠落`));
    assert.doesNotMatch(prompts[0] ?? '', /等级差 >= 4|1d4|1d6/);

    await act('shove', { kind: 'unit', unitId: nearAlly.id });
    assert.match(prompts[1] ?? '', new RegExp(`${nearAlly.id}.*kind=shove.*扣除 1 BONUS_ACTION.*友军免检定必成功.*强制位移至多 3 格.*style: 'forced'.*不触发借机攻击`));

    await act('shove', { kind: 'unit', unitId: farEnemy.id });
    assert.match(prompts[2] ?? '', new RegExp(`相距 3 格的目标.*${farEnemy.id}.*kind=shove`));
});

test('技能视图透出结构化消耗，并拒绝动作、MP 或 SP 不足的施放', async () => {
    const baseSkill = targetedSkill({ mode: 'unit' });
    const costSpec = {
        action: 'ACTION' as const,
        resources: [{ resource: 'MP', amount: 3 }, { resource: 'SP', amount: 2 }],
    };
    const { player, enemy, prompts, session } = createActionFixture({
        mp: { max: 3, current: 2 },
        sp: { max: 2 },
        skills: [{ ...baseSkill, name: '火焰术', costSpec }, baseSkill],
    });
    const [fire, legacy] = session.view.units[0]!.skills;
    assert.deepEqual(fire?.costSpec, costSpec);
    assert.ok(legacy);
    assert.equal(Object.hasOwn(legacy, 'costSpec'), false);
    const cast = () => session.act(session.view.revision, {
        kind: 'skill', skillId: fire!.id, target: { kind: 'unit', unitId: enemy.id },
    });
    player.resources.ACTION!.current = 0;
    await assert.rejects(cast(), badRequest('本回合没有可用的动作'));
    player.resources.ACTION!.current = 1;
    await assert.rejects(cast(), badRequest('「火焰术」需要 3 MP，当前仅剩 2'));
    player.resources.MP!.current = 3;
    delete player.resources.SP;
    await assert.rejects(cast(), badRequest('「火焰术」需要 2 SP，当前仅剩 0'));
    assert.equal(prompts.length, 0);
    player.resources.SP = { name: '体力', max: 2, current: 2 };
    await cast();
    assert.match(prompts[0] ?? '', /使用「火焰术」/);
});

test('结构化消耗校验附赠动作和反应，并将条件消耗交给 Agent', async () => {
    const baseSkill = targetedSkill({ mode: 'self' });
    const { player, prompts, session } = createActionFixture({
        skills: [
            { ...baseSkill, name: '迅捷施法', costSpec: { action: 'BONUS_ACTION' } },
            { ...baseSkill, name: '应急防护', costSpec: { action: 'REACTION' } },
            { ...baseSkill, name: '条件施法', costSpec: {
                action: 'BONUS_ACTION', resources: [{ resource: 'MP', amount: 3 }], conditional: true,
            } },
            { ...baseSkill, name: '自由施法', costSpec: { action: 'NONE' } },
        ],
    });
    const cast = (index: number) => session.act(session.view.revision, {
        kind: 'skill', skillId: player.skills[index]!.id, target: { kind: 'self' },
    });
    player.resources.BONUS_ACTION!.current = 0;
    player.resources.REACTION!.current = 0;
    await assert.rejects(cast(0), badRequest('本回合没有可用的附赠动作'));
    await assert.rejects(cast(1), badRequest('本回合没有可用的反应'));
    assert.equal(player.resources.MP?.current, 0);
    assert.equal(prompts.length, 0);
    await cast(2);
    await cast(3);
    assert.match(prompts[0] ?? '', /使用「条件施法」/);
    assert.match(prompts[1] ?? '', /使用「自由施法」/);
});

test('多动角色每回合恢复到自定义动作上限，并校验多动作消耗 skill.costSpec.actionAmount', async () => {
    const baseSkill = targetedSkill({ mode: 'unit' });
    const { player, enemy, prompts, session } = createActionFixture({
        stats: {
            strength: 12, dexterity: 14, constitution: 12, intelligence: 10,
            wisdom: 10, charisma: 10, armorClass: 14, speedCells: 5,
            actionsPerTurn: 5, bonusActionsPerTurn: 2, reactionsPerRound: 3,
        },
        skills: [
            { ...baseSkill, name: '三动大招', cost: '3 ACTION', costSpec: { action: 'ACTION', actionAmount: 3 } },
        ],
    });
    assert.equal(player.resources.ACTION?.current, 5);
    assert.equal(player.resources.ACTION?.max, 5);
    assert.equal(player.resources.BONUS_ACTION?.current, 2);
    assert.equal(player.resources.REACTION?.current, 3);

    const cast = () => session.act(session.view.revision, {
        kind: 'skill', skillId: player.skills[0]!.id, target: { kind: 'unit', unitId: enemy.id },
    });
    player.resources.ACTION!.current = 2;
    await assert.rejects(cast(), badRequest('「三动大招」需要 3 动作，当前仅剩 2'));
    assert.equal(prompts.length, 0);

    player.resources.ACTION!.current = 3;
    await cast();
    assert.match(prompts[0] ?? '', /使用「三动大招」/);
});

test('技能视图透出冷却和次数，冷却中与次数耗尽时拒绝施放', async () => {
    const { player, enemy, prompts, session } = createActionFixture({
        skills: [{
            name: '火焰术', type: '主动', description: '施放火焰', target: '敌人', range: '3 格', cost: '1 ACTION',
            effect: '造成火焰伤害', cooldownRounds: 3, remainingCooldown: 3, maxUses: 2, remainingUses: 1,
        }],
    });
    const skill = player.skills[0]!;
    const view = session.view.units[0]!.skills[0]!;
    const { cooldownRounds, remainingCooldown, maxUses, remainingUses } = view;
    assert.deepEqual({ cooldownRounds, remainingCooldown, maxUses, remainingUses }, {
        cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
    });
    const cast = () => session.act(session.view.revision, {
        kind: 'skill', skillId: skill.id, target: { kind: 'unit', unitId: enemy.id },
    });
    await assert.rejects(cast(), badRequest('「火焰术」仍在冷却中（剩余 2 回合）'));
    skill.remainingCooldown = 0;
    skill.remainingUses = 0;
    await assert.rejects(cast(), badRequest('「火焰术」本场使用次数已耗尽'));
    assert.equal(prompts.length, 0);

    skill.remainingUses = 1;
    await cast();
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /使用「火焰术」.*保持当前回合。施放后请在同一 operation 中使用 update_skill_state 写入冷却并扣减剩余次数。/);
});

test('基础战术动作的指令支持只有剩余次数的技能，并保留普通技能指令', async () => {
    const { act, player, prompts } = createActionFixture();
    const defend = player.skills.find(skill => skill.kind === 'defend')!;
    defend.remainingUses = 1;
    await act('defend');
    assert.match(prompts[0]!, /扣除 1 ACTION.*add_buff.*update_skill_state 扣减剩余次数。/);
    await act('disengage');
    assert.doesNotMatch(prompts[1]!, /update_skill_state/);
});

type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;

function targetedSkill(targeting: ActionTargeting): UnitInput['skills'][number] {
    return {
        name: '范围法术', type: '主动', description: '影响覆盖区内的角色',
        target: '范围内角色', range: '格子', cost: '1 ACTION', effect: '造成伤害', targeting,
    };
}

const areaUnits = [
    { name: '前方', position: { x: 3, y: 1 } },
    { name: '斜前方', position: { x: 2, y: 2 } },
    { name: '侧方', position: { x: 1, y: 2 } },
    { name: '倒下', position: { x: 3, y: 2 }, hp: { max: 10, current: 0 } },
];

function createAreaFixture(targeting: AreaTargeting) {
    const fixture = createActionFixture({ skills: [targetedSkill(targeting)] }, areaUnits);
    for (const row of fixture.world.battleMap.grids) {
        for (const grid of row) grid.height = 0;
    }
    const { player, session } = fixture;
    const skill = player.skills[0]!;
    assert.deepEqual(session.view.units[0]!.skills[0]!.targeting, targeting);
    return {
        ...fixture,
        cast: (target: ActionTarget) => session.act(session.view.revision, { kind: 'skill', skillId: skill.id, target }),
    };
}

function coveredNames(prompt: string): string[] {
    const coverage = prompt.match(/范围内的存活单位：([^。]+)。/)?.[1];
    assert.ok(coverage, prompt);
    if (coverage === '无') return [];
    return coverage.split('、').map(unit => unit.split('（')[0]!);
}

for (const { shape, origin, label, start, covered } of [
    { shape: 'line', origin: undefined, label: '直线', start: '自身出发', covered: ['守卫', '前方'] },
    { shape: 'cone', origin: 'target', label: '锥形', start: '目标点延伸', covered: ['守卫', '前方'] },
    { shape: 'sector', origin: 'self', label: '扇形', start: '自身出发', covered: ['守卫', '斜前方', '前方'] },
] as const) {
    test(`${label}拒绝自身格并将方向、起点与准确的覆盖单位交给 Agent`, async () => {
        const { cast, player, prompts } = createAreaFixture({ mode: 'area', shape, radius: 2, origin });
        const invalid = badRequest('方向型范围技能不能选择自身所在格，请指定目标方向格');
        await assert.rejects(cast({ kind: 'cell', x: 1, y: 1 }), invalid);
        await assert.rejects(cast({ kind: 'self' }), invalid);
        await assert.rejects(cast({ kind: 'unit', unitId: player.id }), invalid);
        assert.equal(prompts.length, 0);

        await cast({ kind: 'cell', x: 2, y: 1 });
        assert.equal(prompts.length, 1);
        assert.match(prompts[0]!, /以位置 \(2, 1\) 为方向格/);
        const startX = origin === 'target' ? 2 : 1;
        assert.match(prompts[0]!, new RegExp(`起点为${start}：位置 \\(${startX}, 1\\).*${label}`));
        assert.deepEqual(coveredNames(prompts[0]!), covered);
    });
}

test('自身环形只覆盖周围一圈存活单位，排除施放者', async () => {
    const { cast, prompts } = createAreaFixture({ mode: 'self', shape: 'ring', radius: 1 });
    await cast({ kind: 'self' });
    assert.match(prompts[0]!, /对自身使用.*中心位置 \(1, 1\).*内半径 1 格、外半径 1 格的环形/);
    assert.deepEqual(coveredNames(prompts[0]!), ['守卫', '斜前方', '侧方']);
});

test('点选范围中心的旧式圆形保持原有说明，环形移除圆心单位', async () => {
    const circle = createAreaFixture({ mode: 'area', radius: 1 });
    const target = { kind: 'cell', x: 2, y: 1 } as const;
    await circle.cast(target);
    assert.match(circle.prompts[0]!, /以位置 \(2, 1\) 为中心.*中心位置 \(2, 1\).*3D 1-2-1 半径 1 格范围/);
    assert.deepEqual(coveredNames(circle.prompts[0]!), ['守卫', '旅人', '前方', '斜前方', '侧方']);
    const ring = createAreaFixture({ mode: 'area', shape: 'ring', radius: 1 });
    await ring.cast(target);
    assert.match(ring.prompts[0]!, /以位置 \(2, 1\) 为中心.*内半径 1 格、外半径 1 格的环形/);
    assert.deepEqual(coveredNames(ring.prompts[0]!), ['旅人', '前方', '斜前方', '侧方']);
});

test('开局 Schema 接受所有范围配置并拒绝不合法的字段值', () => {
    const { check } = compile(customEncounterSchema);
    const accepts = (targeting: AreaTargeting) => check(encounterInput({ skills: [targetedSkill(targeting)] }));
    assert.equal(accepts({ mode: 'area', radius: 1 }), true);
    assert.equal(accepts({ mode: 'self', shape: 'ring', radius: 2, innerRadius: 1 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'line', radius: 3, width: 3, origin: 'target' }), true);
    assert.equal(accepts({ mode: 'area', shape: 'cone', radius: 2, angleDegrees: 60.5 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 360 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 0 }), false);
    assert.equal(accepts({ mode: 'area', shape: 'line', radius: 2, width: 2.5 }), false);
});

test('开局拒绝非法技能和物品范围，并说明出错字段', () => {
    for (const [targeting, message] of [
        [{ mode: 'area', shape: 'ring', radius: 2, innerRadius: 3 }, /技能「范围法术」.*innerRadius 不能超过 radius/],
        [{ mode: 'area', shape: 'ring', radius: 2, innerRadius: 0 }, /innerRadius 必须是正整数/],
        [{ mode: 'area', shape: 'line', radius: 2, width: 0 }, /width 必须是正整数/],
        [{ mode: 'area', shape: 'circle', radius: 1.5 }, /radius 必须是正整数/],
        [{ mode: 'area', shape: 'cone', radius: 2, angleDegrees: 0 }, /angleDegrees 必须大于 0/],
        [{ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 361 }, /angleDegrees.*不超过 360 度/],
    ] as const) {
        assert.throws(() => createEncounter({ skills: [targetedSkill(targeting)] }), message);
    }
    assert.throws(() => createEncounter({
        items: [{
            kind: 'custom', name: '环形道具', description: '影响周围单位',
            targeting: { mode: 'self', shape: 'ring', radius: 1, innerRadius: 2 },
        }],
    }), /物品「环形道具」.*innerRadius 不能超过 radius/);
});

test('WorldSnapshot 恢复技能和物品的范围配置，且运行时配置独立于开局输入', () => {
    const targeting = { mode: 'area', shape: 'line', radius: 2, width: 3, origin: 'target' } as const;
    const input = { ...targeting, radius: 2 };
    const { world } = createEncounter({
        skills: [targetedSkill(input)],
        items: [{ kind: 'custom', name: '范围道具', description: '影响覆盖区', targeting: input }],
    });
    const { skills: [skill], items: [item] } = world.units[0]!;
    assert.ok(skill && item);
    const snapshot = new WorldSnapshot(world);
    assert.ok(Object.isFrozen(skill.targeting) && Object.isFrozen(item.targeting));
    input.radius = 3;
    assert.deepEqual(skill.targeting, targeting);
    assert.deepEqual(item.targeting, targeting);
    skill.targeting = { mode: 'unit' };
    delete item.targeting;
    snapshot.restore();
    assert.deepEqual(skill.targeting, targeting);
    assert.deepEqual(item.targeting, targeting);
});

test('开局校验离散选靶字段，并透传技能和物品的配置', () => {
    const unit = { mode: 'unit', maxTargets: 3, allowDuplicate: true } as const;
    const cell = { mode: 'cell', maxTargets: 2, allowDuplicate: false } as const;
    const item = { kind: 'custom', name: '落点道具', description: '可指定两格', targeting: cell } as const;
    const input = encounterInput({ skills: [targetedSkill(unit)], items: [item] });
    const { check } = compile(customEncounterSchema);
    assert.ok(check(input));
    const [actor] = createCustomEncounter(input).world.units;
    assert.deepEqual(actor?.skills[0]?.targeting, unit);
    assert.deepEqual(actor?.items[0]?.targeting, cell);
    assert.equal(getMaxTargets(unit), 3);
    assert.equal(getMaxTargets({ mode: 'unit' }), 1);
    assert.equal(getMaxTargets({ mode: 'area', radius: 2 }), 1);

    const skill = input.units[0]!.skills[0]!;
    skill.targeting = { mode: 'unit', allowDuplicate: true };
    assert.ok(check(input));
    assert.equal(getMaxTargets(skill.targeting), 1);

    for (const maxTargets of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        skill.targeting = { ...unit, maxTargets };
        assert.equal(check(input), false);
        assert.throws(() => createCustomEncounter(input), /maxTargets 必须是正整数/);
    }
    skill.targeting = unit;
    for (const targeting of [
        { ...cell, maxTargets: 0 },
        { ...cell, allowDuplicate: 'true' as unknown as boolean },
    ]) {
        input.units[0]!.items = [{ ...item, targeting }];
        assert.equal(check(input), false);
        assert.throws(() => createCustomEncounter(input), /物品「落点道具」.*(?:maxTargets|allowDuplicate)/);
    }
});

test('网页解析多目标列表，拒绝空列表、空 ID 和非法坐标', () => {
    const parse = (target: unknown) => parseBattleAction({ kind: 'skill', skillId: 'skill_1', target });
    for (const target of [
        { kind: 'units', unitIds: ['unit_2', 'unit_2', 'unit_3'] },
        { kind: 'cells', cells: [{ x: 1, y: 2 }, { x: 1, y: 2 }] },
    ]) {
        assert.deepEqual(parse(target), { kind: 'skill', skillId: 'skill_1', target });
    }
    for (const target of [
        { kind: 'units', unitIds: [] },
        { kind: 'units', unitIds: [' '] },
        { kind: 'cells', cells: [] },
        { kind: 'cells', cells: [{ x: 1.5, y: 0 }] },
        { kind: 'cells', cells: [{ x: 1, y: '2' }] },
    ]) {
        assert.throws(() => parse(target), badRequest('目标参数 target 类型或字段无效'));
    }
});

test('单位多选按数量和存活状态校验，并将重复次数交给 Agent', async () => {
    const base = targetedSkill({ mode: 'unit' });
    const { player, enemy, world, session, prompts } = createActionFixture({ skills: [
        { ...base, name: '魔法飞弹', targeting: { mode: 'unit', maxTargets: 3, allowDuplicate: true } },
        { ...base, name: '双目标法术', targeting: { mode: 'unit', maxTargets: 2 } },
        { ...base, name: '单目标法术', targeting: { mode: 'unit' } },
    ] }, areaUnits);
    const second = world.units[2]!;
    const dead = world.units.find(unit => unit.name === '倒下')!;
    const cast = (skillIndex: number, target: ActionTarget) => session.act(session.view.revision,
        parseBattleAction({ kind: 'skill', skillId: player.skills[skillIndex]!.id, target }));
    const units = (...unitIds: string[]): ActionTarget => ({ kind: 'units', unitIds });
    await assert.rejects(cast(0, units(enemy.id, enemy.id, enemy.id, second.id)), badRequest('该技能或物品必须选择 1 至 3 个目标'));
    await assert.rejects(cast(1, units(enemy.id, enemy.id)), badRequest('该技能不能重复选择同一目标'));
    await assert.rejects(cast(0, units(enemy.id, dead.id)), badRequest('目标单位不存在或已倒下'));
    await assert.rejects(cast(0, units(enemy.id, '不存在')), badRequest('目标单位不存在或已倒下'));
    await assert.rejects(cast(2, units(enemy.id, second.id)), badRequest('该技能或物品必须选择 1 至 1 个目标'));
    assert.equal(prompts.length, 0);

    await cast(0, units(enemy.id, second.id, enemy.id));
    await cast(1, units(second.id, enemy.id));
    await cast(0, units(enemy.id));
    await cast(2, { kind: 'unit', unitId: enemy.id });
    assert.ok(prompts[0]?.includes(`对 守卫（${enemy.id}）×2、前方（${second.id}）×1使用「魔法飞弹」`));
    assert.ok(prompts[1]?.includes(`对 前方（${second.id}）、守卫（${enemy.id}）使用「双目标法术」`));
    assert.ok(prompts[2]?.includes(`对 守卫（${enemy.id}）使用「魔法飞弹」`));
    assert.ok(prompts[3]?.includes(`对守卫（${enemy.id}）使用「单目标法术」`));
});

test('空地多选校验地图边界、占位和重复坐标，倒下单位所在格仍可选择', async () => {
    const item = { kind: 'custom', name: '投掷物', description: '指定空地' } as const;
    const { player, session, prompts } = createActionFixture({ items: [
        { ...item, targeting: { mode: 'cell', maxTargets: 3, allowDuplicate: true } },
        { ...item, targeting: { mode: 'cell', maxTargets: 2 } },
    ] }, areaUnits);
    const use = (index: number, target: ActionTarget) => session.act(session.view.revision,
        parseBattleAction({ kind: 'item', itemId: player.items[index]!.id, target }));
    const cells = (...positions: Array<[number, number]>): ActionTarget => ({
        kind: 'cells', cells: positions.map(([x, y]) => ({ x, y })),
    });
    await assert.rejects(use(1, cells([0, 0], [0, 1], [0, 2])), badRequest('该技能或物品必须选择 1 至 2 个目标'));
    await assert.rejects(use(1, cells([0, 0], [0, 0])), badRequest('该技能不能重复选择同一目标'));
    await assert.rejects(use(0, cells([0, 0], [-1, 0])), badRequest('目标坐标超出地图范围'));
    await assert.rejects(use(0, cells([0, 0], [2, 1])), badRequest('目标格已有存活单位'));
    assert.deepEqual(prompts, []);

    await use(0, cells([0, 0], [0, 0], [3, 2]));
    await use(1, cells([0, 0], [3, 2]));
    await use(1, { kind: 'cell', x: 0, y: 0 });
    assert.match(prompts[0] ?? '', /向空地位置 \(0, 0\)（高度 [^)]+?）×2、\(3, 2\)（高度 [^)]+?）×1使用物品/);
    assert.match(prompts[1] ?? '', /向空地位置 \(0, 0\)（高度 [^)]+?）、\(3, 2\)（高度 [^)]+?）使用物品/);
    assert.match(prompts[2] ?? '', /向空地位置 \(0, 0\)（高度 [^)]+?）使用物品/);
});

test('同回合斜步在快照中累计，超出剩余 MOVE 的移动在调用 Agent 前拒绝', async () => {
    const { world, player, session, prompts } = createActionFixture();
    for (const row of world.battleMap.grids) for (const cell of row) cell.height = 0;
    const move = new MoveUnitTool(world);
    await move.execute('first', { unitId: player.id, x: 2, y: 2 });
    const first = session.view.turnDiagonalSteps;
    assert.equal(first[player.id], 1);
    player.resources.MOVE!.current = 1;
    const next = { kind: 'move', x: 3, y: 3 } as const;
    await assert.rejects(session.act(session.view.revision, next), badRequest('移动需要 2 MOVE，当前仅剩 1 MOVE'));
    assert.deepEqual(prompts, []);
    player.resources.MOVE!.current = 2;
    await session.act(session.view.revision, next);
    assert.match(prompts[0]!, /消耗 2 MOVE/);
    await move.execute('second', { unitId: player.id, x: 3, y: 3 });
    assert.equal(session.view.turnDiagonalSteps[player.id], 2);
    assert.equal(first[player.id], 1);
});

test('BattlePageSession 支持 ask_player 挂起问答、单选/多选/自定义校验、提前结算中止与反应策略实时切换', async () => {
    const encounter = createEncounter({
        skills: [
            {
                name: '星辉护盾',
                type: '反应',
                description: '受击时展开护盾。',
                target: '自身',
                range: '自身',
                cost: '1 REACTION',
                costSpec: { action: 'REACTION' },
                targeting: { mode: 'self' },
                effect: '获得 10 点护盾。',
            },
        ],
    });
    const [player] = encounter.world.units;
    assert.ok(player);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');

    const answers: string[] = [];
    const events: string[] = [];
    let aborted = false;
    let promptCall = 0;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: { tools: [] },
            toolExecution: 'sequential',
            async prompt() {
                promptCall += 1;
                const askTool = this.state.tools?.find(tool => tool.name === 'ask_player');
                assert.ok(askTool);
                if (promptCall === 2) {
                    const res = await askTool.execute('ask-multi', {
                        question: '请选择 1 至 2 项强化效果',
                        options: ['延伸射程', '附加目盲', '星光伤害'],
                        multiSelect: true,
                        minSelect: 1,
                        maxSelect: 2,
                        allowCustom: true,
                    });
                    answers.push(String((res.details as { answer?: string }).answer ?? ''));
                    return;
                }
                if (promptCall === 3) {
                    await askTool.execute('ask-abort', {
                        question: '是否触发反应？',
                        options: ['触发', '放弃'],
                    });
                    return;
                }
                const res = await askTool.execute('ask-single', {
                    question: '敌方脱离近战范围，是否发动借机攻击？',
                    options: ['发动借机攻击', '保留反应'],
                });
                answers.push(String((res.details as { answer?: string }).answer ?? ''));
            },
            abort() { aborted = true; },
        },
    });
    session.subscribe(event => { events.push(event.type); });

    // 快照中自动包含通用借机攻击与角色反应技能，默认均为 auto
    const initialReactions = session.view.units[0]?.reactions ?? [];
    assert.equal(initialReactions.length, 2);
    assert.equal(initialReactions[0]?.id, '__opportunity_attack__');
    assert.equal(initialReactions[0]?.policy, 'auto');
    assert.equal(initialReactions[1]?.name, '星辉护盾');
    assert.equal(initialReactions[1]?.policy, 'auto');

    // 切换反应策略并验证快照立刻同步
    await session.startAction(session.view.revision, {
        kind: 'setReactionPolicy',
        unitId: player.id,
        reactionId: '__opportunity_attack__',
        policy: 'ask',
    });
    assert.equal(session.view.units[0]?.reactions[0]?.policy, 'ask');

    // 1. 异步启动操作 -> 触发单选提问 -> 期间还能切换反应策略 -> 提交自定义回复继续完成
    const { accepted } = await session.startAction(session.view.revision, { kind: 'endTurn' });
    assert.equal(accepted, true);
    await new Promise(resolve => setTimeout(resolve, 10));
    const q1 = session.view.pendingQuestion;
    assert.ok(q1);
    assert.equal(session.view.busy, true);
    assert.equal(q1.multiSelect, false);
    assert.equal(q1.allowCustom, true);

    // 结算挂起期间禁止切反应策略，返回 409
    await assert.rejects(
        session.startAction(0, {
            kind: 'setReactionPolicy',
            unitId: player.id,
            reactionId: initialReactions[1]!.id,
            policy: 'off',
        }),
        error => error instanceof WebBattleError && error.status === 409,
    );
    assert.equal(session.view.units[0]?.reactions[1]?.policy, 'auto');

    // 错误 questionId 拒绝
    await assert.rejects(
        session.startAction(session.view.revision, { kind: 'answerQuestion', questionId: 'wrong-id', selectedOptions: ['发动借机攻击'] }),
        error => error instanceof WebBattleError && error.status === 409,
    );
    // 提交「其他想法…」自定义文本
    await session.startAction(session.view.revision, {
        kind: 'answerQuestion',
        questionId: q1.questionId,
        customText: '改用推挤将其逼回角落',
    });
    while (session.view.busy) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(answers[0], '改用推挤将其逼回角落');
    assert.equal(session.view.pendingQuestion, null);
    assert.ok(events.includes('question_asked'));
    assert.ok(events.includes('question_answered'));

    // 2. 多选提问校验与提交
    const readPendingQuestion = () => session.view.pendingQuestion;
    await session.startAction(session.view.revision, {
        kind: 'skill',
        skillId: player.skills.find(s => s.kind === 'dash')!.id,
        target: { kind: 'self' },
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    const q2 = readPendingQuestion();
    assert.ok(q2);
    assert.equal(q2.multiSelect, true);
    // 超过 maxSelect=2 应返回 400
    await assert.rejects(
        session.startAction(session.view.revision, {
            kind: 'answerQuestion',
            questionId: q2.questionId,
            selectedOptions: ['延伸射程', '附加目盲'],
            customText: '再来一条',
        }),
        badRequest('本次提问需要选择 1 至 2 项'),
    );
    await session.startAction(session.view.revision, {
        kind: 'answerQuestion',
        questionId: q2.questionId,
        selectedOptions: ['延伸射程'],
        customText: '附带击退 1 格',
    });
    while (session.view.busy) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(answers[1], '延伸射程；附带击退 1 格');

    // 3. 提问挂起期间提前结算应干净取消问题并结束战斗
    await session.startAction(session.view.revision, {
        kind: 'skill',
        skillId: player.skills.find(s => s.kind === 'defend')!.id,
        target: { kind: 'self' },
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(readPendingQuestion());
    await session.startAction(session.view.revision, { kind: 'settle', reason: '玩家中途撤退' });
    assert.equal(aborted, true);
    assert.equal(session.view.phase, 'finished');
    assert.equal(readPendingQuestion(), null);
});

test('检查点钉住、日志、会话历史和扩展数据随回溯走出新分支', async () => {
    const encounter = createEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const [actor] = encounter.world.units;
    assert.ok(actor);
    const hp = actor.resources.HP!;
    const logs: string[] = [];
    const messages: string[] = [];
    let extras = { decisions: ['开局'] };
    const notifications: string[] = [];
    let closed = 0;
    let finish = false;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: { messages }, toolExecution: 'sequential', abort() {},
            async prompt() {
                hp.current--;
                logs.push('结算');
                messages.push('模型回复');
                extras.decisions.push('行动');
                if (finish) flow.finishBattle('胜利');
            },
        },
        captureLogCursor: () => logs.length,
        restoreLogCursor(cursor) { logs.length = Math.min(logs.length, cursor); },
        async close() { closed++; },
    }, {
        captureExtras: () => extras,
        restoreExtras(saved) { extras = saved as typeof extras; },
        onRollback(target) { notifications.push(target.id); },
    });
    await session.start();
    const [anchor] = session.view.checkpoints;
    assert.ok(anchor);
    assert.deepEqual(anchor, {
        id: anchor.id, seq: 0, round: 1, actorId: null, actorName: '', title: '战斗开始',
        actionLabel: '战斗开始', narration: '', isAnchor: true, pinned: false, hasHazardSurface: true,
        units: encounter.world.units.map(unit => ({
            id: unit.id, name: unit.name, teamId: unit.teamId, hp: 10, maxHp: 10,
        })),
    });
    assert.equal(session.view.rollbackSeq, 0);
    const endTurn = () => session.act(session.view.revision, { kind: 'endTurn' });
    await endTurn();
    await endTurn();
    const kept = session.view.checkpoints[1]!;
    const target = session.view.checkpoints[2]!;
    assert.equal(target.actionLabel, '旅人 · 结束回合');
    assert.equal(target.units[0]?.hp, 9);
    assert.equal(target.actorId, actor.id);
    await session.startAction(0, parseBattleAction({ kind: 'toggleCheckpointPin', checkpointId: kept.id }));
    assert.equal(session.view.checkpoints[1]?.pinned, true);

    await session.act(session.view.revision, { kind: 'settle' });
    assert.equal(session.view.phase, 'finished');
    const discarded = session.view.checkpoints.at(-1)!;
    await session.startAction(0, parseBattleAction({ kind: 'rollback', checkpointId: target.id }));
    // 回溯到普通节点时连同该步一并裁掉，避免 SL 重试重复堆叠同名节点；之前的钉住状态仍保留。
    assert.equal(session.view.checkpoints.length, 2);
    assert.equal(session.view.checkpoints.at(-1)?.id, kept.id);
    assert.equal(session.view.checkpoints.at(-1)?.pinned, true);
    assert.equal(session.view.endReason, null);
    assert.equal(session.view.narrations.length, 0);
    assert.equal(hp.current, 9);
    assert.deepEqual(messages, ['模型回复']);
    assert.deepEqual(logs, ['结算']);
    assert.deepEqual(extras.decisions, ['开局', '行动']);
    finish = true;
    await endTurn();
    assert.equal(session.view.phase, 'finished');
    assert.equal(session.view.checkpoints.length, 3);
    const retryTarget = session.view.checkpoints.at(-1)!;
    assert.notEqual(retryTarget.id, target.id);
    assert.notEqual(retryTarget.id, discarded.id);
    await assert.rejects(session.startAction(0, { kind: 'rollback', checkpointId: target.id }), /检查点不存在/);
    await assert.rejects(session.startAction(0, { kind: 'rollback', checkpointId: discarded.id }), /检查点不存在/);
    await session.startAction(0, parseBattleAction({ kind: 'rollback', checkpointId: retryTarget.id }));
    assert.equal(session.view.checkpoints.length, 2);
    assert.equal(session.view.rollbackSeq, 2);
    assert.deepEqual(notifications, [target.id, retryTarget.id]);
    assert.deepEqual(extras.decisions, ['开局', '行动']);
    finish = false;
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(session.view.checkpoints.length, 3);
    assert.equal(closed, 0);
    await session.close();
    assert.equal(closed, 1);
    assert.deepEqual(session.view.checkpoints, []);
});

test('连续 SL 回溯并重放同一操作不会堆叠重复检查点', async () => {
    const { session } = createActionFixture();
    await session.start();
    await session.act(session.view.revision, { kind: 'move', x: 1, y: 0 });
    for (let attempt = 0; attempt < 3; attempt++) {
        await session.act(session.view.revision, { kind: 'endTurn' });
        assert.deepEqual(
            session.view.checkpoints.map(cp => cp.title),
            ['战斗开始', '移至 (1, 0)', '结束回合'],
        );
        const last = session.view.checkpoints.at(-1)!;
        await session.startAction(0, { kind: 'rollback', checkpointId: last.id });
        assert.deepEqual(
            session.view.checkpoints.map(cp => cp.title),
            ['战斗开始', '移至 (1, 0)'],
        );
    }
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.deepEqual(
        session.view.checkpoints.map(cp => cp.title),
        ['战斗开始', '移至 (1, 0)', '结束回合'],
    );
});

test('超过三十步仍可回到锚点', async () => {
    const { session } = createActionFixture();
    await session.start();
    for (let index = 0; index < 35; index++) await session.act(session.view.revision, { kind: 'endTurn' });
    const checkpoints = session.view.checkpoints;
    assert.equal(checkpoints.length, 36);
    await session.startAction(0, { kind: 'rollback', checkpointId: checkpoints[0]!.id });
    assert.deepEqual(session.view.checkpoints, [checkpoints[0]]);
});

test('提问中回溯等待旧请求的清理写入，且旧结算不会推进敌方回合或广播', { timeout: 3000 }, async () => {
    const encounter = createEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const idle = deferred();
    const unwind = deferred();
    const asked = deferred();
    let prompts = 0;
    let aborted = false;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: { tools: [] }, toolExecution: 'sequential',
            async prompt() {
                prompts++;
                assert.equal(prompts, 1);
                try {
                    await this.state.tools!.find(tool => tool.name === 'ask_player')!.execute('question', {
                        question: '触发反应？', options: ['是', '否'],
                    });
                } finally {
                    await unwind.promise;
                    flow.advancePhase('turn_end');
                }
            },
            abort() { aborted = true; },
            waitForIdle() { return idle.promise; },
        },
    });
    await session.start();
    const events: string[] = [];
    session.subscribe(event => {
        events.push(event.type);
        if (event.type === 'question_asked') asked.resolve();
    });
    await session.startAction(session.view.revision, { kind: 'endTurn' });
    await asked.promise;
    const target = session.view.checkpoints[0]!;
    await session.startAction(0, { kind: 'toggleCheckpointPin', checkpointId: target.id });
    assert.equal(session.view.checkpoints[0]?.pinned, true);
    assert.ok(session.view.pendingQuestion);
    const revision = session.view.revision;
    events.length = 0;
    const restored = session.startAction(0, { kind: 'rollback', checkpointId: target.id });
    assert.ok(aborted);
    idle.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(session.view.rollbackSeq, 0);
    unwind.resolve();
    await restored;
    assert.deepEqual(events, ['battle_sync']);
    assert.equal(session.view.revision, revision + 1);
    assert.equal(session.view.rollbackSeq, 1);
    assert.equal(session.view.busy, false);
    assert.equal(session.view.pendingQuestion, null);
    assert.equal(session.view.error, undefined);
    assert.equal(session.view.phase, 'acting');
    assert.equal(prompts, 1);
});

test('开局自动推进报错后可回到准备就绪的锚点重试', async () => {
    const encounter = createEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    let attempts = 0;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential', abort() {},
            async prompt() {
                if (++attempts === 1) throw new Error('开局推进失败');
                flow.advancePhase('acting');
            },
        },
    });
    await session.start();
    assert.equal(session.view.error, '开局推进失败');
    const anchor = session.view.checkpoints[0]!;
    await session.startAction(undefined, { kind: 'rollback', checkpointId: anchor.id });
    assert.equal(session.view.error, undefined);
    assert.equal(session.view.phase, 'turn_start');
    await session.act(session.view.revision, { kind: 'continue' });
    assert.equal(session.view.needsPlayerInput, true);
    assert.deepEqual(session.view.checkpoints, [anchor]);
});

test('检查点摘要保留当时的特殊地表，回溯后恢复普通格', async () => {
    const { world, session } = createActionFixture();
    world.terrain.surfaceEffects.length = 0;
    await session.start();
    const anchor = session.view.checkpoints[0]!;
    assert.equal(anchor.hasHazardSurface, false);
    loadMapSeeds(world, { surfaces: [{
        name: '深水', description: '无法步行通过', passable: false, visual: {}, cells: [{ x: 1, y: 3 }],
    }] });
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(session.view.checkpoints[1]?.hasHazardSurface, true);
    await session.startAction(0, { kind: 'rollback', checkpointId: anchor.id });
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(session.view.checkpoints[1]?.hasHazardSurface, false);
});

type DecisionScript = (input: {
    id: string;
    prompt: string;
    messages: unknown[];
    signal: AbortSignal;
    tool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}) => Promise<void>;

function decisionFixture(script: DecisionScript, options: { ask?: boolean; reject?: boolean; mode?: 'off' | 'auto' | 'all_npcs' } = {}) {
    const encounter = createCustomEncounter(encounterInput({}, [
        { name: '刺客', position: { x: 3, y: 1 } }, { name: '杂兵', position: { x: 4, y: 1 } },
    ]));
    const [player, boss, assassin, grunt] = encounter.turnOrder as [string, string, string, string];
    encounter.decisionAgents = [
        { id: 'boss', name: '头目', unitIds: [boss], profile: { persona: '谨慎' } },
        { id: 'assassin', name: '刺客', unitIds: [assassin] },
    ];
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const refereeTurns: string[] = [];
    const speeches: string[] = [];
    let emitReferee!: (event: AgentEvent) => void;
    let refused = false;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: { tools: [] }, toolExecution: 'sequential', abort() {},
            subscribe(listener) { emitReferee = listener; return () => {}; },
            async prompt() {
                const id = flow.currentUnitId!;
                refereeTurns.push(id);
                if (id === boss && options.reject && !refused) {
                    refused = true;
                    emitReferee({ type: 'tool_execution_end', toolName: 'execute_operations', toolCallId: 'reject',
                        isError: true, result: { content: [], details: { error: '超出射程' } } });
                    return;
                }
                if (id === boss && options.ask) {
                    const answer = await this.state.tools!.find(t => t.name === 'ask_player')!.execute('ask', {
                        question: '使用反应？', options: ['是', '否'],
                    });
                    assert.equal(answer.details.answer, '是');
                }
                emitReferee({ type: 'tool_execution_update', toolCallId: 'turn', toolName: 'execute_operations', args: {},
                    partialResult: { content: [], details: { operationEvent: 'operation_committed', narration: id + '行动完毕' } } });
                flow.advancePhase('turn_end');
                flow.advancePhase('turn_start');
                flow.advancePhase('acting');
            },
        },
        decisionAi: {
            defaultMode: options.mode ?? 'auto',
            recordSpeech(speech) { speeches.push(speech.text); },
            agentFactory(_prompt, tools, spec) {
                let emit!: (event: AgentEvent) => void;
                let controller: AbortController;
                return {
                    state: { tools, messages: [] }, toolExecution: 'sequential',
                    abort() { controller?.abort(); },
                    subscribe(listener) { emit = listener; return () => {}; },
                    async prompt(prompt) {
                        controller = new AbortController();
                        await script({ id: spec.id, prompt, signal: controller.signal, messages: this.state.messages!,
                            tool: async (name, args) => {
                                const tool = this.state.tools!.find(candidate => candidate.name === name)!;
                                emit({ type: 'tool_execution_start', toolCallId: name, toolName: name, args });
                                const result = await tool.execute(name, args);
                                emit({ type: 'tool_execution_end', toolCallId: name, toolName: name, result, isError: false });
                                return result.details;
                            },
                        });
                    },
                };
            },
        },
    });
    return { session, speeches, player, boss, assassin, grunt, refereeTurns };
}

test('两个决策编组共享公开发言，裁判接手杂兵，整段只开启和结束一次战斗活动', async context => {
    const dispatch = context.mock.method(BattleSession.prototype, 'stepDecisionAiCommand');
    const prompts: string[] = [];
    const results: Record<string, unknown>[] = [];
    const { session, speeches, player, boss, assassin, grunt, refereeTurns } = decisionFixture(async ({ id, prompt, tool }) => {
        prompts.push(prompt);
        await tool('speak', { text: id + '喊话' });
        results.push(await tool('issue_command', { instruction: '结束回合' }));
    });
    await session.start();
    const events: BattleStreamEvent[] = [];
    session.subscribe(event => events.push(event));
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(session.view.error, undefined);
    assert.deepEqual(refereeTurns, [player, boss, assassin, grunt]);
    assert.deepEqual(dispatch.mock.calls.map(call => call.arguments[1]), [[boss], [assassin]]);
    assert.match(prompts[1]!, /boss喊话/);
    assert.deepEqual(speeches, ['boss喊话', 'assassin喊话']);
    assert.deepEqual(events.filter(e => e.type === 'unit_spoke').map(e => e.speech), session.view.speeches);
    assert.deepEqual(session.view.decisionAiUnitIds, [boss, assassin]);
    assert.deepEqual(session.view.decisionAgents.map(s => [s.name, s.unitIds]), [['头目', [boss]], ['刺客', [assassin]]]);
    assert.deepEqual(events.filter(e => e.type === 'tool_start' && e.scope === 'decision_ai')
        .map(e => 'agentId' in e && [e.agentId, e.agentName]), [['boss', '头目'], ['boss', '头目'], ['assassin', '刺客'], ['assassin', '刺客']]);
    assert.deepEqual(events.filter(e => e.type === 'activity_start' || e.type === 'activity_end').map(e => [e.type, e.scope]),
        [['activity_start', 'battle'], ['activity_end', 'battle']]);
    assert.equal(session.view.needsPlayerInput, true);
    assert.equal(session.view.currentUnitId, player);
    assert.deepEqual(results[0]?.narrations, [boss + '行动完毕']);
    assert.deepEqual(results[0]?.unitPosition, { x: 2, y: 1 });
    assert.ok(results[0]?.remainingResources);
    assert.equal(results[0]?.unitStillActing, false);
    await session.close();
});

test('裁判拒单可修正，嵌套提问保持 busy 并在玩家回答后返回指令结果', { timeout: 3000 }, async () => {
    const results: Record<string, unknown>[] = [];
    const { session } = decisionFixture(async ({ tool }) => {
        const result = await tool('issue_command', { instruction: '攻击' });
        results.push(result);
        if (!result.ok) results.push(await tool('issue_command', { instruction: '就地防御' }));
    }, { reject: true, ask: true });
    await session.start();
    const asked = deferred();
    session.subscribe(e => { if (e.type === 'question_asked') asked.resolve(); });
    const run = session.act(session.view.revision, { kind: 'endTurn' });
    await asked.promise;
    assert.equal(session.busy, true);
    assert.equal(results.length, 1);
    assert.equal(results[0]?.ok, false);
    assert.match(String(results[0]?.error), /超出射程/);
    await session.act(session.view.revision, { kind: 'answerQuestion', questionId: session.view.pendingQuestion!.questionId,
        selectedOptions: ['是'] });
    await run;
    assert.deepEqual(results.map(r => r.ok), [false, true, true]);
    assert.equal(session.view.needsPlayerInput, true);
    await session.close();
});

test('独立决策 AI 单位和全局开关在空闲及结算期间生效并同步快照', async () => {
    const waiting = deferred();
    const resume = deferred();
    const agents: string[] = [];
    const { session, boss, assassin, grunt, player } = decisionFixture(async ({ id, tool }) => {
        agents.push(id);
        if (id === 'boss') { waiting.resolve(); await resume.promise; }
        await tool('issue_command', { instruction: '结束回合' });
    }, { mode: 'off' });
    await session.start();
    const sync: string[][] = [];
    session.subscribe(e => { if (e.type === 'battle_sync') sync.push(e.battle.decisionAiUnitIds); });
    assert.deepEqual(session.view.decisionAiUnitIds, []);
    await session.act(0, { kind: 'setAllDecisionAiControl', enabled: true });
    await session.act(0, { kind: 'setDecisionAiControl', unitId: assassin, enabled: false });
    await assert.rejects(session.act(0, { kind: 'setDecisionAiControl', unitId: player, enabled: true }), WebBattleError);
    const run = session.act(session.view.revision, { kind: 'endTurn' });
    await waiting.promise;
    await session.act(0, { kind: 'setAllDecisionAiControl', enabled: false });
    await session.act(0, { kind: 'setDecisionAiControl', unitId: grunt, enabled: true });
    assert.deepEqual(sync, [[boss, assassin], [boss], [], [grunt]]);
    assert.equal(session.view.decisionAgents.at(-1)?.unitIds[0], grunt);
    assert.equal(session.busy, true);
    resume.resolve();
    await run;
    assert.equal(session.view.error, undefined);
    assert.deepEqual(agents, ['boss', 'da_' + grunt]);
    await session.close();
});

for (const interrupt of ['settle', 'close', 'rollback'] as const) {
    test('决策 AI 挂起时 ' + interrupt + ' 中止并等待退出', { timeout: 3000 }, async () => {
        const thinking = deferred();
        const unwinding = deferred();
        const unwind = deferred();
        const { session } = decisionFixture(async ({ tool, signal }) => {
            await tool('speak', { text: '思考中' });
            thinking.resolve();
            await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
            unwinding.resolve();
            await unwind.promise;
            await assert.rejects(tool('speak', { text: '过期的台词' }));
        });
        await session.start();
        const checkpointId = session.view.checkpoints[0]!.id;
        const activity: string[] = [];
        session.subscribe(e => {
            if (e.type === 'activity_start' || e.type === 'activity_end') activity.push(e.type);
        });
        const run = session.act(session.view.revision, { kind: 'endTurn' });
        await thinking.promise;
        assert.equal(session.view.speeches.length, 1);
        const stop = interrupt === 'close' ? session.close() : session.act(session.view.revision,
            interrupt === 'rollback' ? { kind: 'rollback', checkpointId } : { kind: 'settle' });
        await unwinding.promise;
        assert.equal(session.busy, true);
        unwind.resolve();
        await Promise.all([run, stop]);
        assert.equal(session.busy, false);
        assert.deepEqual(activity, ['activity_start', 'activity_end']);
        assert.equal(session.view.speeches.length, interrupt === 'rollback' ? 0 : 1);
        if (interrupt === 'settle') assert.equal(session.view.phase, 'finished');
        if (interrupt === 'rollback') assert.equal(session.view.needsPlayerInput, true);
        await session.close();
    });
}

test('回档恢复已初始化决策 AI 的消息、公开发言与增量读取游标', async () => {
    const seen: { prompt: string; messages: unknown[] }[] = [];
    const { session } = decisionFixture(async ({ id, messages, prompt, tool }) => {
        if (id === 'boss') seen.push({ prompt, messages: [...messages] });
        messages.push(prompt);
        await tool('speak', { text: id + messages.length });
        await tool('issue_command', { instruction: '结束回合' });
    });
    await session.start();
    await session.act(session.view.revision, { kind: 'endTurn' });
    const speeches = session.view.speeches;
    await session.act(session.view.revision, { kind: 'endTurn' });
    const checkpointId = session.view.checkpoints.at(-1)!.id;
    assert.equal(session.view.speeches.length, 4);
    await session.act(0, { kind: 'rollback', checkpointId });
    assert.deepEqual(session.view.speeches, speeches);
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(seen.length, 3);
    assert.deepEqual(seen[2], seen[1]);
    assert.match(seen[2]!.prompt, /assassin1/);
    await session.close();
});

test('百条发言窗口滚动后仍可回到检查点保存的完整窗口', async () => {
    let line = 0;
    const { session } = decisionFixture(async ({ tool }) => {
        for (let i = 0; i < 3; i++) await tool('speak', { text: String(++line) });
        await tool('issue_command', { instruction: '结束回合' });
    });
    await session.start();
    for (let round = 0; round < 17; round++) await session.act(session.view.revision, { kind: 'endTurn' });
    const saved = session.view.speeches;
    assert.equal(saved.length, 100);
    assert.equal(saved[0]?.text, '3');
    await session.act(session.view.revision, { kind: 'endTurn' });
    assert.equal(session.view.speeches[0]?.text, '9');
    await session.act(0, { kind: 'rollback', checkpointId: session.view.checkpoints.at(-1)!.id });
    assert.deepEqual(session.view.speeches, saved);
    await session.close();
});

test('助手懒启动并分流常规与上帝指令，回档保留聊天，清空后重建 Agent', async () => {
    const encounter = createEncounter();
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    const prompts: string[] = [];
    let assistants = 0;
    let god = false;
    const session = new BattlePageSession(encounter, {
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt(input) { prompts.push(input); } },
        assistant: { agentFactory(_prompt, tools) {
            assistants++;
            return {
                state: { tools, messages: [] }, toolExecution: 'sequential', abort() {},
                async prompt() {
                    const tool = this.state.tools.find(t => t.name === (god ? 'issue_god_command' : 'issue_player_command'))!;
                    const result = await tool.execute('cmd', god ? { instruction: '恢复体力', playerRequestQuote: '改局' }
                        : { instruction: '向前走', endTurn: false });
                    assert.equal(result.details.ok, true);
                    this.state.messages.push({ role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'test',
                        timestamp: 0, stopReason: 'stop', content: [{ type: 'text', text: '完成' }],
                        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
                },
            };
        } },
    });
    await session.start();
    assert.equal(assistants, 0);
    const anchor = session.view.checkpoints[0]!;
    const chat = () => session.act(session.view.revision, { kind: 'assistantChat', text: god ? '请改局' : '移动' });
    await chat();
    assert.match(prompts[0]!, /向前走/);
    assert.equal(session.view.checkpoints.length, 2);
    god = true;
    await chat();
    assert.match(prompts[1]!, /恢复体力/);
    assert.equal(session.view.checkpoints.length, 2);
    assert.equal(session.view.assistantMessages.at(-1)?.usedGodMode, true);
    await session.act(0, { kind: 'rollback', checkpointId: anchor.id });
    assert.deepEqual(session.view.assistantMessages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'system_notice']);
    await session.act(0, { kind: 'assistantClear' });
    assert.deepEqual(session.view.assistantMessages, []);
    await chat();
    assert.equal(assistants, 2);
    await session.close();
});

for (const action of ['assistantAbort', 'assistantClear', 'rollback', 'settle', 'close'] as const) {
    test(`助手驱动的裁判等待 ask_player 时 ${action} 等待双方退出`, { timeout: 3000 }, async () => {
        const encounter = createEncounter();
        const flow = new BattleFlow(encounter.world);
        flow.startBattle(encounter.turnOrder);
        flow.advancePhase('acting');
        let refereeAborts = 0;
        let assistantAborts = 0;
        const asked = deferred();
        const session = new BattlePageSession(encounter, {
            agent: {
                state: { tools: [] }, toolExecution: 'sequential',
                abort() { refereeAborts++; },
                async prompt() {
                    await this.state.tools!.find(t => t.name === 'ask_player')!.execute('ask', {
                        question: '采取反应？', options: ['是', '否'],
                    });
                },
            },
            assistant: { agentFactory(_prompt, tools) {
                return { state: { tools, messages: [] }, toolExecution: 'sequential',
                    abort() { assistantAborts++; },
                    async prompt() {
                        await tools.find(t => t.name === 'issue_player_command')!.execute('cmd', { instruction: '移动' });
                    },
                };
            } },
        });
        await session.start();
        const events: string[] = [];
        session.subscribe(event => {
            if (event.type === 'question_asked') asked.resolve();
            if (event.type === 'activity_end') events.push(event.scope);
        });
        await session.startAction(0, { kind: 'assistantChat', text: '帮我移动' });
        await asked.promise;
        assert.ok(session.view.busy && session.view.assistantBusy);
        if (action === 'close') await session.close();
        else if (action === 'rollback') await session.act(0, { kind: 'rollback', checkpointId: session.view.checkpoints[0]!.id });
        else await session.act(session.view.revision, { kind: action });
        assert.ok(assistantAborts && refereeAborts);
        assert.equal(session.view.busy, false);
        assert.equal(session.view.assistantBusy, false);
        assert.equal(session.view.pendingQuestion, null);
        assert.deepEqual(events.sort(), ['assistant', 'battle']);
        if (action === 'assistantClear') assert.deepEqual(session.view.assistantMessages, []);
        if (action === 'rollback') assert.equal(session.view.assistantMessages.at(-1)?.role, 'system_notice');
        if (action === 'settle') assert.equal(session.view.phase, 'finished');
        await session.close();
    });
}

test('BattlePageSession 支持裁判主动唤醒决策 AI 回话并在回档后还原台词与记忆', async () => {
    const encounter = createEncounter();
    const [player, enemy] = encounter.world.units;
    assert.ok(player && enemy);
    encounter.decisionAgents = [{ id: 'boss', name: '头目', unitIds: [enemy.id] }];
    const flow = new BattleFlow(encounter.world);
    flow.startBattle([player.id, enemy.id]);
    flow.advancePhase('acting');

    let reactionResult: unknown;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: { tools: [] },
            toolExecution: 'sequential',
            abort() {},
            async prompt() {
                const reactTool = this.state.tools!.find(t => t.name === 'trigger_decision_ai_reaction');
                assert.ok(reactTool);
                reactionResult = (await reactTool.execute('react_1', {
                    unitIds: [enemy.id],
                    event: '旅人公开喊话劝降',
                })).details;
            },
        },
        decisionAi: {
            defaultMode: 'auto',
            agentFactory(_prompt, tools) {
                const messages: unknown[] = [];
                return {
                    state: { tools, messages },
                    toolExecution: 'sequential',
                    abort() {},
                    async prompt() {
                        const speak = this.state.tools?.find(t => t.name === 'speak');
                        assert.ok(speak);
                        await speak.execute('sp_1', { text: '休想，放马过来！', tone: 'taunt', attitude: '强硬拒绝' });
                        messages.push('反应完成');
                    },
                };
            },
        },
    });
    const spoken: string[] = [];
    session.subscribe(event => {
        if (event.type === 'unit_spoke') spoken.push(event.speech.text);
    });
    await session.start();
    const anchorId = session.view.checkpoints[0]!.id;

    // 借由助手发常规指令（模拟玩家让角色喊话）触发裁判主动唤醒决策 AI
    await session.act(session.view.revision, { kind: 'skill', skillId: player.skills[0]!.id, target: { kind: 'unit', unitId: enemy.id } });
    assert.deepEqual(spoken, ['休想，放马过来！']);
    assert.equal(session.view.speeches.length, 1);
    assert.equal((reactionResult as { reactions: { attitude?: string }[] }).reactions[0]?.attitude, '强硬拒绝');

    // 回档到开局锚点后，台词也应随之还原
    await session.act(session.view.revision, { kind: 'rollback', checkpointId: anchorId });
    assert.deepEqual(session.view.speeches, []);
    await session.close();
});

test('已提交无 narration 的静默操作（如普通走位）时，不将多余的 finalReply 塞入战斗日志', async () => {
    const encounter = createEncounter();
    const [player] = encounter.world.units;
    assert.ok(player);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    let emit: (event: AgentEvent) => void;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {},
            toolExecution: 'sequential',
            subscribe(listener) { emit = listener; return () => {}; },
            async prompt() {
                emit({
                    type: 'tool_execution_update',
                    toolCallId: 'op_move',
                    toolName: 'execute_operations',
                    args: {},
                    partialResult: {
                        content: [],
                        details: { operationEvent: 'operation_start', operationIndex: 1, name: '移动' },
                    },
                });
                emit({
                    type: 'tool_execution_update',
                    toolCallId: 'op_move',
                    toolName: 'execute_operations',
                    args: {},
                    partialResult: {
                        content: [],
                        details: { operationEvent: 'operation_committed', operationIndex: 1, name: '移动', movements: [] },
                    },
                });
                emit({
                    type: 'message_end',
                    message: {
                        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                        stopReason: 'stop', content: [{ type: 'text', text: '**当前状态：** 还要移动吗？' }],
                        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    },
                });
            },
            abort() {},
        },
    });
    await session.start();
    await session.act(session.view.revision, { kind: 'move', x: 1, y: 2 });
    assert.deepEqual(session.view.narrations, []);
    await session.close();
});

test('interact 允许在附赠动作为 0 时直达裁判，以便物件自定义免费或动作消耗生效', async () => {
    const { session, player, world, prompts } = createActionFixture();
    loadMapSeeds(world, { props: [{ name: '免费拉杆', description: '免费拉动机关', gridPosition: { x: 1, y: 2 } }] });
    const propId = world.terrain.props.find(prop => prop.name === '免费拉杆')!.id;
    const interactSkill = player.skills.find(skill => skill.kind === 'interact')!;
    player.resources.BONUS_ACTION!.current = 0;
    await session.act(session.view.revision, { kind: 'skill', skillId: interactSkill.id, target: { kind: 'prop', propId } });
    assert.match(prompts[0] ?? '', /免费拉杆.*kind=interact/);
});

test('裁判以纯文本拒单且未提交任何 operation 时，向独立决策 AI 返回 ok: false 与错误原因', async () => {
    const encounter = createTestEncounter();
    const flow = new BattleFlow(encounter.world);
    const enemy = encounter.world.units[2]!;
    flow.startBattle([enemy.id, encounter.world.units[0]!.id]);
    flow.advancePhase('acting');
    let emit: (event: AgentEvent) => void;
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {},
            toolExecution: 'sequential',
            subscribe(listener) { emit = listener; return () => {}; },
            async prompt() {
                emit({
                    type: 'message_end',
                    message: {
                        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                        stopReason: 'stop', content: [{ type: 'text', text: `[[${enemy.id}]] 攻击失败：目标超出射程。` }],
                        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    },
                });
            },
            abort() {},
        },
    });
    const internal = session as unknown as {
        session: BattleSession;
        stepDecisionAiCommand(instruction: string, allowed: readonly string[], unitId: string, signal: AbortSignal): Promise<{ ok: boolean; error?: string; narrations: string[] }>;
    };
    internal.session.setUnitDecisionAiControl(enemy.id, true);
    const result = await internal.stepDecisionAiCommand('攻击远处的玩家', [enemy.id], enemy.id, new AbortController().signal);
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /目标超出射程/);
    assert.equal(result.narrations.length, 1);
    await session.close();
});
