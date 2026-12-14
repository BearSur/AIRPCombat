import { Agent, type AgentTool, type AgentEvent } from '@earendil-works/pi-agent-core';
import { assert, test } from '../../test/testApi.js';
import { prepareEncounter } from '../../Agent/prepareEncounter.js';
import { BattlePageSession } from '../../web/battlePageSession.js';
import { ExecuteOperationsTool } from '../../Agent/tools/ExecuteOperationsTool.js';
import { Skill } from '../Unit/skill.js';
import { BattleFlow } from '../BattleFlow.js';
import { createCustomEncounter } from '../encounters/createCustomEncounter.js';
import { WorldSnapshot } from '../World/WorldSnapshot.js';
import {
    spawnUnit,
    removeUnit,
    appendDepartureRecord,
    buildBlueprintSummaries,
    createDynamicEntityOperationTools,
    createForgeBlueprintsTool,
    serializeDynamicEntitiesClientState,
    type BattleRecordAppendixInput,
    type ForgeOptions,
} from './index.js';

const stats = { strength: 4, dexterity: 5, constitution: 6, intelligence: 7, wisdom: 8, charisma: 9,
    armorClass: 10, speedCells: 6 };
const form = { name: '石像', blueprintKey: 'stone', stats: { ...stats, actionsPerTurn: 3 }, hp: { max: 20 },
    skills: [], defaultTeamId: 'blue', initialBuffs: [{ name: '硬化', description: '石肤', effect: '防护', remainingRounds: null }] };
const skill = { blueprintKey: 'beam', name: '光束', type: '主动', description: '照射', target: '敌方', range: '3',
    cost: '动作', effect: '照亮', iconKey: 'target' };
const item = { kind: 'custom' as const, blueprintKey: 'potion', name: '药瓶', description: '治疗' };
const equipment = { kind: 'custom' as const, blueprintKey: 'robe', name: '法袍', description: '长袍', type: '护甲', slot: '身体' };

type OpeningBuffs = Parameters<typeof createCustomEncounter>[0]['units'][number]['initialBuffs'];

function fixture(options: ForgeOptions = {}, initialBuffs?: OpeningBuffs) {
    const base = { stats, skills: [], hp: { max: 10 } };
    const encounter = createCustomEncounter({ title: '试炼', mapId: 'camp', units: [
        { ...base, initialBuffs, name: '术士', teamId: 'blue', controller: 'player', unitKey: 'mage', position: { x: 0, y: 0 } },
        { ...base, name: '对手', teamId: 'red', controller: 'agent', position: { x: 1, y: 0 } },
    ], blueprints: { units: [form], skills: [skill], items: [item], equipments: [equipment] } },
    new Map([['mage', '/mage.png']]), options);
    const { world } = encounter;
    const flow = new BattleFlow(world);
    flow.startBattle(encounter.turnOrder);
    const operations = createDynamicEntityOperationTools(world);
    const external = [createForgeBlueprintsTool(world, world.forgeOptions)];
    async function run(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
        const entry = [...operations, ...external].find(tool => tool.name === name)!;
        return (await entry.execute('test', args, signal)).details;
    }
    return { world, flow, encounter, operations, external, run, state: world.dynamicEntities, actor: world.units[0]! };
}

test('顺位追加与退场保留当前指针，轮末跨轮并重置延迟状态', async () => {
    const { world, run, flow } = fixture();
    const { unitId } = await run('spawn_unit', { blueprintKey: 'stone', x: 2, y: 0 });
    const state = world.battleState;
    const [a, b] = state.turnOrder;
    assert.deepEqual(state.turnOrder, [a, b, unitId]);
    assert.throws(() => flow.appendUnitToTurnOrder(unitId), /已在/);
    assert.throws(() => flow.appendUnitToTurnOrder('missing'), /不存在/);
    state.turnIndex = 1;
    state.delayedUnitIds = [a!, b!];
    assert.deepEqual(flow.removeUnitFromTurnOrder(a!), { removedIndex: 0, wasCurrentUnit: false });
    assert.deepEqual(state.delayedUnitIds, [b]);
    assert.equal(flow.currentUnitId, b);
    state.phase = 'acting';
    assert.deepEqual(flow.removeUnitFromTurnOrder(b!), { removedIndex: 0, wasCurrentUnit: true });
    assert.equal(state.phase, 'turn_start');
    assert.equal(flow.currentUnitId, unitId);
    assert.equal(flow.appendUnitToTurnOrder(a!), 1);
    state.turnIndex = 1;
    state.phase = 'acting';
    flow.removeUnitFromTurnOrder(a!);
    assert.deepEqual([state.round, state.turnIndex, state.phase, state.delayedUnitIds], [2, 0, 'turn_start', undefined]);
    flow.removeUnitFromTurnOrder(unitId);
    assert.equal(state.turnIndex, null);
    state.phase = 'finished';
    assert.throws(() => flow.appendUnitToTurnOrder(a!), /战斗/);
});

test('直接调用战斗规则即可召唤和退场，未跨轮时不附加到期信息', () => {
    const { world, actor, flow } = fixture();
    const result = spawnUnit(world, { summonerId: actor.id, blueprintKey: 'stone', x: 2, y: 0 });
    const summoned = world.units.at(-1)!;
    assert.equal(summoned.id, result.unitId);
    assert.equal(summoned.teamId, actor.teamId);
    assert.equal(summoned.controller, actor.controller);
    assert.equal(world.battleState.turnOrder.at(-1), result.unitId);

    const removed = removeUnit(world, { unitId: summoned.id, reason: '召唤结束' });
    assert.deepEqual(removed, { unitId: summoned.id });
    assert.equal(world.battleState.round, 1);
    assert.equal(flow.currentUnitId, actor.id);
});

test('末位行动者退场返回到期地表和物件，退场记在原轮次，回滚可重放', async () => {
    const { world, flow, state } = fixture();
    flow.advancePhase('acting');
    flow.advancePhase('turn_end');
    flow.advancePhase('turn_start');
    const unitId = flow.currentUnitId!;
    const point = { x: 2, y: 1 };
    const hiddenRules = { expire: '转为灰烬' };
    const execute = new ExecuteOperationsTool(world);
    const setup = await execute.execute('prepare', { operations: [{ name: '设置轮末到期', calls: [
        { tool: 'set_surface_effect', arguments: { name: '余火', cells: [point], remainingRounds: 1, hiddenRules } },
        { tool: 'spawn_prop', arguments: { name: '幻影', positions: [point], remainingRounds: 1, sourceId: unitId } },
    ] }] });
    assert.ok(!setup.isError);
    const snapshot = new WorldSnapshot(world);
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = await execute.execute('remove', { operations: [{ name: '退场', calls: [
            { tool: 'remove_unit', arguments: { unitId, reason: '离场' } },
        ] }] });
        assert.ok(!result.isError);
        const output = result.content[0];
        assert.ok(output?.type === 'text');
        const operation = JSON.parse(output.text).operations[0];
        const response = JSON.parse(operation.results[0].result.content[0].text);
        assert.equal(response.unitId, unitId);
        assert.deepEqual(response.expiredSurfaces[0].hiddenRules, hiddenRules);
        assert.deepEqual(response.expiredSurfaces[0].cells, [point]);
        assert.equal(response.expiredProps[0].name, '幻影');
        assert.equal(world.battleState.round, 2);
        assert.equal(state.removedUnits.length, 1);
        assert.equal(state.removedUnits[0]?.round, 1);
        snapshot.restore();
    }
});

test('还原只恢复一份原形被动，临时状态由裁判在变身操作中按需补回', async () => {
    const { actor, world, run } = fixture({}, [
        { name: '天赋', category: 'passive', description: '天赋', effect: '强健', remainingRounds: null },
        { name: '中毒', category: 'debuff', description: '毒', effect: '扣血', remainingRounds: 3 },
    ]);
    const unitId = actor.id;
    assert.deepEqual(actor.buffInstance.map(buff => buff.name), ['天赋', '中毒']);
    const execute = new ExecuteOperationsTool(world);
    const result = await execute.execute('change', { operations: [{ name: '石化并延续毒素', calls: [
        { tool: 'transform_unit', arguments: { unitId, blueprintKey: 'stone' } },
        { tool: 'add_buff', arguments: { unitId, name: '中毒', description: '毒', remainingRounds: 2, stacks: 2 } },
    ] }] });
    assert.ok(!result.isError);
    assert.deepEqual(actor.buffInstance.map(buff => buff.name), ['硬化', '中毒']);
    assert.equal(actor.buffInstance[1]?.remainingRounds, 2);
    assert.equal(actor.buffInstance[1]?.stacks, 2);
    await run('transform_unit', { unitId, blueprintKey: 'mage' });
    await run('transform_unit', { unitId, blueprintKey: 'mage' });
    assert.deepEqual(actor.buffInstance.map(buff => buff.name), ['天赋']);
});

test('形态原地替换，三种 HP 模式、行动消耗、物品与形态被动独立处理', async () => {
    const { world, state, run, actor } = fixture();
    assert.ok(state.blueprints.units.has('base_unit_2'));
    assert.ok(state.blueprints.units.has('mage'));
    const unitId = actor.id;
    const position = actor.gridPosition;
    actor.resources.HP!.current = 4;
    actor.resources.ACTION!.current = 0;
    await run('grant_from_blueprint', { unitId, kind: 'item', blueprintKey: 'potion', count: 2 });
    const args = { unitId, blueprintKey: 'stone', keepInventory: true };
    await run('transform_unit', args);
    assert.equal(actor.resources.HP!.current, 8);
    assert.equal(actor.resources.ACTION!.current, 2);
    assert.equal(actor.items[0]!.count, 2);
    assert.equal(actor.gridPosition, position);
    assert.equal(actor.controller, 'player');
    assert.equal(world.battleState.turnOrder[0], unitId);
    assert.ok(Object.isFrozen(actor.stats));
    actor.resources.HP!.current = 5;
    await run('transform_unit', { ...args, hpMode: 'keep_value' });
    assert.deepEqual(actor.buffInstance.map(buff => buff.sourceId), ['form:stone']);
    assert.equal(actor.resources.HP!.current, 5);
    await run('transform_unit', { unitId, blueprintKey: 'mage', hpMode: 'reset_full' });
    assert.deepEqual([actor.resources.HP!.current, actor.items.length, actor.buffInstance.length], [10, 0, 0]);
    assert.equal(actor.portraitUrl, '/mage.png');
});

test('无图形态继承头像，有图形态支持保留、替换与回滚，变回原形清除标记', async () => {
    const { world, actor, run, state, encounter } = fixture();
    const page = new BattlePageSession(encounter, { agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} } });
    const snapshot = new WorldSnapshot(world);
    const change = (blueprintKey: string, keepPortrait = false) => run('transform_unit', { unitId: actor.id, blueprintKey, keepPortrait });
    await change('stone');
    assert.equal(page.view.units[0]?.transformed, true);
    assert.equal(actor.portraitUrl, '/mage.png');
    state.blueprints.units.get('stone')!.portraitUrl = '/stone.webp';
    await change('stone', true);
    assert.equal(actor.portraitUrl, '/mage.png');
    await change('stone');
    assert.equal(page.view.units[0]?.portraitUrl, '/stone.webp');
    assert.equal(actor.portraitUrl, '/stone.webp');
    await change('mage');
    assert.equal(Object.hasOwn(actor, 'transformed'), false);
    assert.equal(actor.portraitUrl, '/mage.png');
    await change('stone');
    snapshot.restore();
    assert.equal(Object.hasOwn(actor, 'transformed'), false);
    assert.equal(actor.portraitUrl, '/mage.png');
});

test('开局与 Forge 共用立绘解析器，失败时仍可锻造和变身', async () => {
    const names: string[] = [];
    const draftUnit = { stats, skills: [], hp: { max: 10 } };
    const encounter = await prepareEncounter('立绘测试', {
        createAgent: (_, tools) => {
            const agent = new Agent({ streamFn() { throw new Error('离线测试'); } });
            agent.prompt = async () => {
                await tools[0]!.execute('setup', { title: '立绘测试', mapId: 'camp', units: [
                    { ...draftUnit, name: '旅人', unitKey: 'traveler', teamId: '蓝', controller: 'player', position: { x: 0, y: 0 },
                        portraitTags: { 对象类型: '人形', 外表种族: '人类', 外表性别: '男性' } },
                    { ...draftUnit, name: '守卫', unitKey: 'guard', teamId: '红', controller: 'agent', position: { x: 1, y: 0 } },
                ] });
            };
            return agent;
        },
        participants: [
            { key: 'traveler', name: '旅人', teamId: '蓝', controller: 'player' },
            { key: 'guard', name: '守卫', teamId: '红', controller: 'agent', portraitUrl: '/external-guard.png' },
        ],
        ...mockForge(async submit => {
            await submit.execute('forge', { units: [
                { ...form, portraitTags: { 对象类型: '怪物', 怪物大类: '构装体', 身体形态: '人形', 具体物种: ['石像魔像'] } },
                { ...form, name: '幻影', blueprintKey: 'shade' },
            ] });
        }),
        portraitResolver: async (request, signal) => {
            assert.equal(request.kind, 'unit');
            assert.ok(signal);
            if (request.name === '旅人') assert.equal(request.portraitTags?.外表种族, '人类');
            if (request.name === '石像') assert.equal(request.portraitTags?.怪物大类, '构装体');
            names.push(request.name);
            if (request.name === '幻影') throw new Error('离线');
            return { portraitUrl: '/' + request.name + '.png' };
        },
    });
    const { world } = encounter;
    const actor = world.units[0]!;
    assert.equal(actor.portraitUrl, '/旅人.png');
    assert.equal(world.units[1]?.portraitUrl, '/external-guard.png');
    const forge = createForgeBlueprintsTool(world, world.forgeOptions);
    await forge.execute('forge', { requests: [{ kind: 'unit', brief: '石像' }, { kind: 'unit', brief: '幻影' }] });
    const change = createDynamicEntityOperationTools(world).find(tool => tool.name === 'transform_unit')!;
    await change.execute('change', { unitId: actor.id, blueprintKey: 'stone' });
    assert.equal(actor.portraitUrl, '/石像.png');
    await change.execute('change', { unitId: actor.id, blueprintKey: 'shade' });
    assert.equal(actor.portraitUrl, '/石像.png');
    await change.execute('change', { unitId: actor.id, blueprintKey: actor.initialBlueprintKey });
    assert.equal(actor.portraitUrl, '/旅人.png');
    assert.deepEqual(names, ['旅人', '石像', '幻影']);
});

test('蓝图赋予和移除使用实例 ID，禁止删除基础动作', async () => {
    const { actor, run, operations } = fixture();
    assert.equal(operations.length, 5);
    const unitId = actor.id;
    for (const definitionId of ['focus', 'retreat']) {
        actor.skills.push(new Skill({ ...skill, id: definitionId + '_1', definitionId, effect: new Map() }));
    }
    const basicCount = actor.skills.length;
    for (const basic of actor.skills) {
        await assert.rejects(run('remove_unit_entity', { unitId, kind: 'skill', entityId: basic.id }), /基础动作/);
    }
    const { entityId } = await run('grant_from_blueprint', { unitId, kind: 'skill', blueprintKey: 'beam' });
    assert.equal(actor.skills.at(-1)?.iconKey, 'target');
    const eq = await run('grant_from_blueprint', { unitId, kind: 'equipment', blueprintKey: 'robe', isEquipped: true });
    assert.equal(actor.equipments[0]!.isEquipped, true);
    const it = await run('grant_from_blueprint', { unitId, kind: 'item', blueprintKey: 'potion', count: 3 });
    assert.equal(actor.items[0]!.count, 3);
    for (const [kind, id] of [['skill', entityId], ['equipment', eq.entityId], ['item', it.entityId]]) {
        await run('remove_unit_entity', { unitId, kind, entityId: id });
    }
    assert.deepEqual([actor.skills.length, actor.equipments.length, actor.items.length], [basicCount, 0, 0]);
    await assert.rejects(run('spawn_unit', { blueprintKey: 'stone', x: 0, y: 0 }), /占用/);
    await assert.rejects(run('spawn_unit', { blueprintKey: 'stone', x: 100, y: 0 }), /地图/);
});

const request = { requests: [{ kind: 'item', brief: '治疗药', suggestedKey: 'potion' }] };

function mockForge(prompt: (tool: AgentTool, input: string) => Promise<void>, abort = () => {}): ForgeOptions {
    return { forgeAgentFactory: (_, tools) => {
        assert.deepEqual(tools.map(tool => tool.name), ['submit_blueprints']);
        return { finishTurn: undefined, toolExecution: 'sequential', abort, prompt: async input => prompt(tools[0]!, String(input)) };
    } };
}

test('Forge 按批校验并自修，键冲突去重；世界快照回滚锻造和单位变动', async () => {
    const prompts: string[] = [];
    const options = mockForge(async (submit, prompt) => {
        prompts.push(prompt);
        if (prompts.length === 1) {
            await assert.rejects(submit.execute('invalid', { skills: [{ ...skill, maxUses: 1, remainingUses: 2 }] }), /remainingUses/);
        } else {
            await submit.execute('valid', { items: [item] });
        }
    });
    const { world, run, state, actor } = fixture(options);
    const snapshot = new WorldSnapshot(world);
    const previousStats = actor.stats;
    const basic = actor.skills[0]!;
    const icon = basic.iconKey;
    basic.iconKey = 'other';
    actor.portraitUrl = '/temp-new.png';
    actor.controller = 'agent';
    await run('transform_unit', { unitId: actor.id, blueprintKey: 'stone' });
    await run('remove_unit', { unitId: actor.id, reason: '消散' });
    const result = await run('forge_blueprints', request);
    assert.deepEqual(JSON.parse(prompts[0]!), request.requests);
    assert.match(prompts[1]!, /remainingUses/);
    assert.equal(result.blueprints[0].blueprintKey, 'potion_2');
    assert.equal(state.removedUnits[0]!.unit, actor);
    snapshot.restore();
    assert.equal(world.units[0], actor);
    assert.equal(actor.stats, previousStats);
    assert.equal(actor.portraitUrl, '/mage.png');
    assert.equal(actor.controller, 'player');
    assert.equal(basic.iconKey, icon);
    assert.deepEqual([state.removedUnits, state.changesLog], [[], []]);
    assert.equal(state.forgeCallCount, 0);
    assert.equal(state.blueprints.items.has('potion_2'), false);
});

test('四种蓝图在同一次 Forge 请求内登记，失败的 operation 原地还原已退场单位', async () => {
    const batch = { units: [form], skills: [skill], equipments: [equipment], items: [item] };
    const { world, actor, run, state } = fixture(mockForge(async submit => { await submit.execute('submit', batch); }));
    const kinds = ['unit', 'skill', 'equipment', 'item'];
    const { blueprints } = await run('forge_blueprints', { requests: kinds.map(kind => ({ kind, brief: kind })) });
    assert.deepEqual(blueprints.map((entry: { kind: string }) => entry.kind).sort(), kinds.sort());
    const operation = new ExecuteOperationsTool(world);
    const result = await operation.execute('op', { operations: [{ name: '回滚测试', calls: [
        { tool: 'remove_unit', arguments: { unitId: actor.id, reason: '离开' } },
        { tool: 'transform_unit', arguments: { unitId: actor.id, blueprintKey: 'stone' } },
    ] }] });
    assert.equal(result.isError, true);
    assert.equal(world.units[0], actor);
    assert.equal(world.battleState.turnOrder[0], actor.id);
    assert.deepEqual([state.removedUnits, state.changesLog], [[], []]);
    assert.equal(state.blueprints.units.get('stone_2')?.name, '石像');
});

test('重复恢复同一世界快照可找回四类蓝图和当时的锻造额度', async () => {
    const batch = { units: [form], skills: [skill], equipments: [equipment], items: [item] };
    const { world, run, state } = fixture(mockForge(async submit => { await submit.execute('submit', batch); }));
    const args = { requests: ['unit', 'skill', 'equipment', 'item'].map(kind => ({ kind, brief: kind })) };
    await run('forge_blueprints', args);
    const pools = { ...state.blueprints };
    const expected = structuredClone(pools);
    const snapshot = new WorldSnapshot(world);
    await run('forge_blueprints', args);
    assert.equal(state.forgeCallCount, 2);
    for (let i = 0; i < 2; i++) {
        pools.units.get('stone_2')!.stats.strength = 0;
        pools.skills.delete('beam_2');
        pools.equipments.clear();
        pools.items.clear();
        snapshot.restore();
        assert.equal(state.forgeCallCount, 1);
        assert.deepEqual(pools, expected);
        assert.deepEqual(state.blueprints, expected);
    }
});

test('Forge 三轮无有效提交时停止；批量件数与每局 12 次额度在创建 Agent 前校验', async () => {
    let calls = 0;
    const { run, state } = fixture(mockForge(async submit => {
        calls++;
        await assert.rejects(submit.execute('mismatch', { items: [item, item] }), /数量/);
    }));
    await assert.rejects(run('forge_blueprints', { requests: [] }), /1～4/);
    await assert.rejects(run('forge_blueprints', { requests: Array(5).fill(request.requests[0]) }), /1～4/);
    for (let i = 0; i < 12; i++) await assert.rejects(run('forge_blueprints', request), /数量/);
    assert.equal(calls, 36);
    assert.equal(state.blueprints.items.size, 1);
    await assert.rejects(run('forge_blueprints', request), /12 次上限/);
    assert.equal(calls, 36);
});

for (const mode of ['超时', '主动取消']) {
    test(`Forge ${mode}中断悬挂请求，拒绝迟到提交`, async () => {
        const parent = new AbortController();
        let late!: AgentTool;
        let aborted = 0;
        const options = mockForge(async tool => {
            late = tool;
            await new Promise<void>(() => {});
        }, () => { aborted++; });
        const { run, state } = fixture({ ...options, timeoutMs: mode === '超时' ? 10 : 45_000 });
        const pending = run('forge_blueprints', request, parent.signal);
        if (mode === '主动取消') parent.abort(new Error(mode));
        await assert.rejects(pending, new RegExp(mode));
        assert.equal(aborted, 1);
        await assert.rejects(late.execute('late', { items: [item] }), /关闭/);
        assert.equal(state.blueprints.items.size, 1);
    });
}

test('实际 operation 提交新增与退场，网页视图更新控制权，战报还原退场者名称', async () => {
    const { world, encounter, actor } = fixture();
    let listener!: (event: AgentEvent) => void;
    const page = new BattlePageSession(encounter, { agent: {
        state: {}, toolExecution: 'sequential', abort() {}, async prompt() {},
        subscribe(callback) { listener = callback; return () => {}; },
    } });
    const execute = new ExecuteOperationsTool(world);
    function commit(tool: string, args: object) {
        return execute.execute('op', { operations: [{ name: tool, calls: [{ tool, arguments: args }] }] }, undefined,
            partialResult => listener({ type: 'tool_execution_update', toolCallId: 'op', toolName: execute.name, args: {}, partialResult }));
    }
    await commit('spawn_unit', { blueprintKey: 'mage', summonerId: actor.id, name: '分身', x: 2, y: 1 });
    const clone = page.view.units.at(-1)!;
    assert.equal(clone.name, '分身');
    assert.equal(clone.portraitUrl, '/mage.png');
    assert.ok(page.view.playerUnitIds.includes(clone.id));
    await page.act(page.view.revision, { kind: 'setAutoControl', unitId: clone.id, enabled: true });
    assert.ok(page.view.aiControlledPlayerUnitIds.includes(clone.id));
    await commit('remove_unit', { unitId: clone.id, reason: '法术到期' });
    assert.ok(!page.view.playerUnitIds.includes(clone.id));
    assert.ok(!page.view.aiControlledPlayerUnitIds.includes(clone.id));
    const summaries = buildBlueprintSummaries(world.dynamicEntities);
    assert.ok(summaries);
    assert.deepEqual(Object.keys(summaries.units[0]!).sort(), ['key', 'name', 'summary']);
    const clientState = serializeDynamicEntitiesClientState(world.dynamicEntities);
    assert.deepEqual(clientState, { removedUnitIds: [clone.id], blueprintCounts: { units: 3, skills: 1, equipments: 1, items: 1 } });
    const recordModule = new URL('../../../../sillytavern/battle-record.ts', import.meta.url);
    const { formatBattleRecord } = await import(recordModule.href);
    const record = formatBattleRecord({ title: '试炼', openingUnits: [], finalUnits: page.view.units,
        playerUnitIds: page.view.playerUnitIds, logs: [{ round: 1, text: `[[${clone.id}]]挥手` }],
        onFormatBattleRecord: (input: BattleRecordAppendixInput) => appendDepartureRecord(world.dynamicEntities, input) });
    assert.match(record, /分身挥手/);
    assert.match(record, /战中变动[\s\S]*分身退场：法术到期/);
});
