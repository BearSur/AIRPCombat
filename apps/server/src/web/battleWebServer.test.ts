import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Agent } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, createModels } from '@earendil-works/pi-ai';
import type { AssistantMessage, JsonObject, ToolCall } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { attachOperationScheduling } from '../Agent/attachOperationScheduling.js';
import { prepareEncounter } from '../Agent/prepareEncounter.js';
import { createBattleTools } from '../Agent/tools/createBattleTools.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { Equipment } from '../Battle/Unit/equipment.js';
import { Item } from '../Battle/Unit/item.js';
import { Skill } from '../Battle/Unit/skill.js';
import { contentCatalog } from '../Battle/content/catalog.js';
import { createNodePf2ePortraitResolver } from '../Battle/content/portraits/loadNodePf2eIndex.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import { createBattleWebServer, createLoggedBattleRuntime } from './battleWebServer.js';
import type { BattleAction, BattlePageSession } from './battlePageSession.js';

function operation(id: string, narration: string, calls: { tool: string; arguments: object }[]): ToolCall {
    return {
        type: 'toolCall',
        id,
        name: 'execute_operations',
        arguments: { operations: [{ name: id, narration, calls }] } as ToolCall['arguments'],
    };
}

function phase(toPhase: 'turn_start' | 'acting' | 'turn_end') {
    return { tool: 'advance_phase', arguments: { toPhase } };
}

function change(unitId: string, resource: string, delta: number) {
    return { unitId, resource, delta };
}

function apply(...resourceChanges: ReturnType<typeof change>[]) {
    return { tool: 'apply_changes', arguments: { reason: '离线验证', resourceChanges } };
}

function turnStart(unitId: string) {
    return [apply(change(unitId, 'MOVE', 4), change(unitId, 'ACTION', 1)), phase('acting')];
}

function move(unitId: string, x: number, y: number) {
    return { tool: 'move_unit', arguments: { unitId, x, y } };
}

type BattleView = BattlePageSession['view'];

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(complete => { resolve = complete; });
    return { promise, resolve };
}

async function waitForSettledBattle(endpoint: string, predicate?: (battle: BattleView) => boolean): Promise<BattleView> {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
        const { battle }: { battle: BattleView } = await (await fetch(endpoint)).json();
        if (!battle.busy && (!predicate || predicate(battle))) return battle;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('等待战斗结算完成超时');
}

test('战斗页接口接收开局描述并提交移动、技能与结束回合', { timeout: 5000 }, async context => {
    let requests = 0;
    const logDirectory = await mkdtemp(join(tmpdir(), 'airpcombat-web-log-'));
    context.mock.method(Math, 'random', () => 0.5);
    const { promise: moveRequested, resolve: notifyMove } = deferred();
    const { promise: moveAllowed, resolve: releaseMove } = deferred();
    const server = createBattleWebServer({
        prepareFromDescription: async description => {
            assert.equal(description, '在营地进行四人测试战斗');
            const encounter = createTestEncounter();
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            const batches: ToolCall[][] = [
                [operation('warrior-start', '战士准备行动', turnStart('unit_1'))],
                [operation('move', '战士前进一格', [move('unit_1', 4, 4), apply(change('unit_1', 'MOVE', -1))])],
                [],
                [{ type: 'toolCall', id: 'attack-dice', name: 'roll_dice', arguments: { groups: [
                    { id: 'hit', count: 1, sides: 20, modifier: 4 }, { id: 'damage', count: 1, sides: 8, modifier: 2 },
                ] } }],
                [operation('attack', '战士击中哥布林打手', [apply(change('unit_1', 'ACTION', -1), change('unit_3', 'HP', -7))])],
                [],
                [operation('warrior-end', '战士结束行动', [phase('turn_end')]),
                    operation('next-unit', '轮到法师', [phase('turn_start')]),
                    operation('mage-start', '法师准备行动', turnStart('unit_2'))],
                [operation('mage-move', '法师前进一格', [move('unit_2', 3, 5), apply(change('unit_2', 'MOVE', -1))]),
                    operation('broken', '未执行', [apply(change('unit_2', 'HP', -1)), move('unit_2', 18, 5)])],
                [],
                [operation('finish', '战斗结束', [{ tool: 'finish_battle', arguments: { reason: '离线验证结束' } }])],
            ];
            const models = createModels();
            models.setProvider(deepseekProvider());
            const model = models.getModel('deepseek', 'deepseek-flash');
            assert.ok(model);
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '离线战斗页', tools: createBattleTools(encounter.world) },
                streamFn: (_model, modelContext) => {
                    const calls = batches[requests++];
                    assert.ok(calls, '不应额外请求模型');
                    const lastUserMessage = modelContext.messages.findLast(message => message.role === 'user');
                    const input = JSON.stringify(lastUserMessage?.content);
                    if (calls[0]?.id === 'move') {
                        assert.match(input, /unit_1.*移动到 \(4, 4\)/);
                        notifyMove();
                    }
                    if (calls[0]?.id === 'attack') assert.match(input, /unit_1.*unit_3.*长剑攻击.*skill_1/);
                    if (calls[0]?.id === 'warrior-end') assert.match(input, /unit_1.*结束回合/);
                    const stream = createAssistantMessageEventStream();
                    const message: AssistantMessage = {
                        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                        stopReason: calls.length ? 'toolUse' : 'stop', content: calls,
                        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    };
                    const publish = () => stream.push({ type: 'done', reason: calls.length ? 'toolUse' : 'stop', message });
                    if (calls[0]?.id === 'move') void moveAllowed.then(publish);
                    else publish();
                    return stream;
                },
            }));
            return createLoggedBattleRuntime(encounter, agent, logDirectory);
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        releaseMove();
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
        await rm(logDirectory, { recursive: true, force: true });
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;
    const endpoint = url + '/api/battle';

    const html = await fetch(url);
    assert.equal(html.status, 200);
    const htmlBody = await html.text();
    assert.match(htmlBody, /id="terrain-gpu"/);
    assert.match(htmlBody, /src="src\/main\.js"/);
    const mainModule = await fetch(url + '/src/main.js');
    assert.equal(mainModule.status, 200);
    assert.match(mainModule.headers.get('content-type') ?? '', /^text\/javascript/);
    const portraitDirectory = url + '/assets/portraits/';
    const manifest = await fetch(portraitDirectory + 'pf2e-index.json');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get('content-type') ?? '', /^application\/json/);
    const portraitIndex = await manifest.json() as { version: number; origin: string; humans: unknown[]; monsters: unknown[] };
    assert.equal(portraitIndex.version, 1);
    assert.ok(portraitIndex.humans.length > 1000);
    assert.ok(portraitIndex.monsters.length > 2000);
    assert.deepEqual(await (await fetch(endpoint)).json(), { battle: null });
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 400);
    assert.deepEqual(await readdir(logDirectory), []);
    const start = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '在营地进行四人测试战斗' }),
    });
    assert.equal(start.status, 200);
    const { battle: initial }: { battle: BattleView } = await start.json();
    assert.equal(initial.width, 18);
    assert.equal(initial.height, 27);
    assert.equal(initial.map.image, 'assets/maps/map_forestPath.webp');
    assert.equal(initial.heights.length, 27);
    assert.equal(initial.heights[0]?.length, 18);
    assert.equal(initial.currentUnitId, 'unit_1');
    assert.equal(initial.needsPlayerInput, true);
    assert.deepEqual(initial.units.map(unit => unit.portraitUrl), [
        contentCatalog.units.warrior.portraitUrl,
        contentCatalog.units.mage.portraitUrl,
        contentCatalog.units['goblin-bruiser'].portraitUrl,
        contentCatalog.units['goblin-archer'].portraitUrl,
    ]);
    assert.equal(initial.units[0]?.skills[0]?.iconKey, 'sword');

    const submit = (battle: BattleView, action: BattleAction) => fetch(endpoint + '/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: battle.battleId, revision: battle.revision, action }),
    });
    const outOfBounds = await submit(initial, { kind: 'move', x: 18, y: 4 });
    assert.equal(outOfBounds.status, 400);

    const pendingMove = await submit(initial, { kind: 'move', x: 4, y: 4 });
    assert.equal(pendingMove.status, 202);
    const { battle: acceptedMove, accepted }: { battle: BattleView; accepted?: boolean } = await pendingMove.json();
    assert.equal(accepted, true);
    assert.equal(acceptedMove.busy, true);
    await moveRequested;
    try {
        const { battle: pending }: { battle: BattleView } = await (await fetch(endpoint)).json();
        assert.equal(pending.busy, true);
        assert.equal(pending.units[0]?.position.x, 3);
        assert.equal((await submit(initial, { kind: 'endTurn' })).status, 409);
    } finally {
        releaseMove();
    }
    const moved = await waitForSettledBattle(endpoint);
    assert.equal(moved.units[0]?.position.x, 4);
    assert.equal(moved.units[0]?.resources.MOVE?.current, 3);
    assert.deepEqual(moved.narrations.at(-1), { text: '战士前进一格', actorId: 'unit_1', tone: 'normal', round: 1 });
    assert.equal((await submit(initial, { kind: 'endTurn' })).status, 409);

    const strike = await submit(moved, { kind: 'skill', skillId: 'skill_1', target: { kind: 'unit', unitId: 'unit_3' } });
    assert.equal(strike.status, 202);
    const attacked = await waitForSettledBattle(endpoint);
    assert.equal(attacked.units[2]?.resources.HP?.current, 13);
    assert.equal(attacked.units[0]?.resources.ACTION?.current, 0);
    assert.deepEqual(attacked.narrations.slice(-2), [
        { text: '战士前进一格', actorId: 'unit_1', tone: 'normal', round: 1 },
        { text: '战士击中哥布林打手', actorId: 'unit_1', tone: 'dmg', round: 1 },
    ]);

    assert.equal((await submit(attacked, { kind: 'endTurn' })).status, 202);
    const next = await waitForSettledBattle(endpoint);
    assert.equal(next.currentUnitId, 'unit_2');
    assert.equal(next.needsPlayerInput, true);
    assert.equal((await submit(next, { kind: 'move', x: 3, y: 5 })).status, 202);
    const partiallyCommitted = await waitForSettledBattle(endpoint);
    assert.match(partiallyCommitted.error ?? '', /已提交的操作保留/);
    assert.equal(partiallyCommitted.units[1]?.position.x, 3);
    assert.equal(partiallyCommitted.units[1]?.resources.HP?.current, 18);
    assert.equal(partiallyCommitted.busy, false);

    const logFiles = await readdir(logDirectory);
    assert.equal(logFiles.length, 1);
    const file = join(logDirectory, logFiles[0]!);
    const readEvents = async () => (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
    const events = await readEvents();
    const skillInput = events.find(event => event.type === 'player_input' && event.text.includes('长剑攻击'));
    assert.ok(skillInput);
    const task = events.find(event => event.type === 'task_start' && event.inputEventId === skillInput.eventId);
    assert.ok(task);
    const diceResult = events.find(event => event.type === 'tool_result' && event.toolCallId === 'attack-dice');
    const attackResult = events.find(event => event.type === 'tool_result' && event.toolCallId === 'attack');
    assert.equal(diceResult?.taskId, task.taskId);
    assert.deepEqual(diceResult?.result.details.groups.map(({ total }: { total: number }) => total), [15, 7]);
    assert.equal(attackResult?.taskId, task.taskId);
    assert.equal(attackResult?.result.details.status, 'committed');
    assert.equal(events.find(event => event.type === 'tool_result' && event.toolCallId === 'broken')?.result.details.status, 'rolled_back');
    assert.equal(events.some(event => event.type === 'session_end'), false);

    assert.equal((await submit(partiallyCommitted, { kind: 'endTurn' })).status, 202);
    const finished = await waitForSettledBattle(endpoint);
    assert.equal(finished.phase, 'finished');
    assert.equal((await readEvents()).some(event => event.type === 'session_end'), false);
    const target = finished.checkpoints.at(-1)!;
    const rollback = await submit(initial, { kind: 'rollback', checkpointId: target.id });
    assert.equal(rollback.status, 200);
    const { battle: restored }: { battle: BattleView } = await rollback.json();
    assert.equal(restored.rollbackSeq, 1);
    assert.equal(restored.phase, 'acting');
    assert.equal(restored.endReason, null);
    assert.equal(restored.error, undefined);
    assert.equal(restored.revision, finished.revision + 1);
});

test('SSE 实时流接口同时推送开局准备进度、战斗思考与操作演出包', { timeout: 5000 }, async context => {
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    const entered = deferred();
    const release = deferred();
    context.after(release.resolve);
    const server = createBattleWebServer({
        prepareFromDescription: async (_description, options) => {
            options?.onActivity?.({ type: 'activity_start', scope: 'setup', label: '正在构建战场与角色…' });
            options?.onActivity?.({ type: 'thinking_delta', scope: 'setup', delta: '正在解析角色卡' });
            options?.onActivity?.({ type: 'activity_end', scope: 'setup' });
            const encounter = createTestEncounter();
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            let calls = 0;
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: 'SSE 验证', tools: createBattleTools(encounter.world) },
                streamFn: async () => {
                    calls += 1;
                    if (calls === 1) {
                        entered.resolve();
                        await release.promise;
                        return offlineResponse([operation('turn-start', '战士开场', turnStart('unit_1'))]);
                    }
                    return offlineResponse([]);
                },
            }));
            return { agent, assistant: {
                agentFactory: (systemPrompt, tools) => new Agent({
                    initialState: { model, systemPrompt, tools },
                    streamFn: () => offlineResponse([], '棋盘正在结算。'),
                }),
            } };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const abortStream = new AbortController();
    context.after(async () => {
        abortStream.abort();
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;

    const streamResponse = await fetch(url + '/api/battle/stream', { signal: abortStream.signal });
    assert.equal(streamResponse.status, 200);
    assert.match(streamResponse.headers.get('content-type') ?? '', /^text\/event-stream/);

    const events: { type: string; scope?: string; delta?: string; name?: string; battle?: BattleView }[] = [];
    const reader = streamResponse.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const consumeLoop = (async () => {
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let boundary = buffer.indexOf('\n\n');
                while (boundary !== -1) {
                    const frame = buffer.slice(0, boundary);
                    buffer = buffer.slice(boundary + 2);
                    for (const line of frame.split('\n')) {
                        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
                    }
                    boundary = buffer.indexOf('\n\n');
                }
            }
        } catch {
            // 测试结束主动中断流。
        }
    })();

    const startResponse = fetch(url + '/api/battle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'SSE 测试开局' }),
    });
    await entered.promise;
    const opening: BattleView = (await (await fetch(url + '/api/battle')).json()).battle;
    assert.ok(opening.busy && opening.assistantEnabled && !opening.assistantBusy);
    const post = (action: BattleAction) => fetch(url + '/api/battle/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: opening.battleId, revision: opening.revision, action }),
    });
    assert.equal((await post({ kind: 'assistantChat', text: '局面如何？' })).status, 202);
    for (let i = 0; i < 50 && !events.some(e => e.battle?.assistantMessages.at(-1)?.role === 'assistant'); i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(events.some(e => e.type === 'activity_start' && e.scope === 'assistant'));
    assert.ok(events.some(e => e.type === 'activity_end' && e.scope === 'assistant'));
    assert.ok(events.some(e => e.battle?.busy && !e.battle.assistantBusy
        && e.battle.assistantMessages.at(-1)?.text === '棋盘正在结算。'));
    assert.equal((await post({ kind: 'assistantAbort' })).status, 200);
    const cleared = await post({ kind: 'assistantClear' });
    assert.equal(cleared.status, 200);
    assert.deepEqual((await cleared.json()).battle.assistantMessages, []);
    release.resolve();
    assert.equal((await startResponse).status, 200);

    // 等待最后一条 battle_sync 到达 SSE 读取循环。
    for (let attempt = 0; attempt < 30 && !events.some(event => event.type === 'operation_committed'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 15));
    }
    abortStream.abort();
    await consumeLoop;

    assert.ok(events.some(event => event.type === 'thinking_delta' && event.scope === 'setup' && event.delta === '正在解析角色卡'));
    assert.ok(events.some(event => event.type === 'operation_committed' && event.name === 'turn-start'));
    assert.ok(events.some(event => event.type === 'battle_sync'));
});

test('战斗接口立即开始角色托管，取消后完成当前操作并交回控制权', { timeout: 5000 }, async context => {
    const inOperation = deferred();
    const resumeOperation = deferred();
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);
    let prompts = 0;
    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            const flow = new BattleFlow(encounter.world);
            flow.startBattle(encounter.turnOrder);
            flow.advancePhase('acting');
            return encounter;
        },
        createRuntime: encounter => {
            const agent = new Agent({
                initialState: { model, systemPrompt: '角色托管离线验证', tools: createBattleTools(encounter.world) },
                streamFn: () => {
                    prompts += 1;
                    if (prompts === 2) {
                        return offlineResponse([
                            operation('warrior-end', '战士完成托管回合', [phase('turn_end')]),
                            operation('next-unit', '轮到法师', [phase('turn_start')]),
                            operation('mage-start', '法师准备行动', turnStart('unit_2')),
                        ]);
                    }
                    assert.equal(prompts, 1);
                    return offlineResponse([{
                        type: 'toolCall', id: 'auto-batch', name: 'execute_operations', arguments: { operations: [
                            { name: '当前操作', calls: [
                                move('unit_1', 4, 4), apply(change('unit_1', 'HP', -1)), apply(change('unit_1', 'HP', -1)),
                            ] },
                            { name: '后续操作', calls: [phase('turn_end')] },
                        ] },
                    }]);
                },
            });
            agent.beforeToolCall = async ({ toolCall }) => {
                if (toolCall.id !== 'auto-batch/1/2') return;
                inOperation.resolve();
                await resumeOperation.promise;
            };
            return { agent: attachOperationScheduling(agent) };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        resumeOperation.resolve();
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/battle`;
    const post = (path: string, body: object) => fetch(endpoint + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const start = await post('', { description: '角色托管测试' });
    assert.equal(start.status, 200);
    const { battle: initial }: { battle: BattleView } = await start.json();
    assert.equal(initial.needsPlayerInput, true);
    assert.deepEqual(initial.aiControlledPlayerUnitIds, []);
    const toggle = (enabled: boolean) => post('/action', {
        battleId: initial.battleId, revision: initial.revision,
        action: { kind: 'setAutoControl', unitId: 'unit_1', enabled },
    });

    const automaticRun = await toggle(true);
    assert.equal(automaticRun.status, 202);
    try {
        await inOperation.promise;
        const response = await toggle(false);
        assert.equal(response.status, 200);
        const { battle: pending }: { battle: BattleView } = await response.json();
        assert.equal(pending.busy, true);
        assert.equal(pending.revision, initial.revision + 2);
        assert.equal(pending.needsPlayerInput, true);
        assert.deepEqual(pending.aiControlledPlayerUnitIds, []);
        assert.deepEqual(pending.units[0]?.position, initial.units[0]?.position);
    } finally {
        resumeOperation.resolve();
    }
    const final = await waitForSettledBattle(endpoint);
    assert.deepEqual(final.playerUnitIds, initial.playerUnitIds);
    assert.deepEqual(final.units[0]?.position, { x: 4, y: 4 });
    assert.equal(final.units[0]?.resources.HP?.current, 26);
    assert.equal(final.phase, 'acting');
    assert.equal(final.needsPlayerInput, true);
    assert.equal(final.busy, false);
    assert.equal(final.error, undefined);
    assert.equal(prompts, 1);

    const restart = await toggle(true);
    assert.equal(restart.status, 202);
    const next = await waitForSettledBattle(endpoint);
    assert.deepEqual(next.aiControlledPlayerUnitIds, ['unit_1']);
    assert.equal(next.currentUnitId, 'unit_2');
    assert.equal(next.phase, 'acting');
    assert.equal(next.needsPlayerInput, true);
    assert.equal(next.error, undefined);
    assert.equal(prompts, 2);
});

const roleCard = `山谷决斗。使用 valley，伊芙先手。
伊芙（玩家，旅人阵营），站在 (25,29)。力量 16、敏捷 12、体质 14、智力 10、感知 11、魅力 10。HP 24、MP 6、AC 15、移动 4 格。头像标签：精灵、羽毛披肩。
火焰斩是主动技能，消耗 1 动作和 2 MP，攻击 1 格内一名敌人。命中检定 1d20+5，命中造成 1d8+3 火焰伤害。
伊芙带两瓶治疗药水和一份干粮，主手装备祖传银剑，银剑命中亡灵时额外造成 1d6 光耀伤害，烈焰剑备用。伊芙开局减速两轮，身上还有守卫施加的追踪印记，守卫能辨认她的脚印，战斗结束时解除。
守卫（敌方，守卫阵营），站在 (26,29)。力量 14、敏捷 10、体质 12、智力 9、感知 10、魅力 9。HP 18、AC 13、移动 3 格。
长矛刺击是主动技能，消耗 1 动作，攻击 1 格内一名敌人。命中检定 1d20+4，命中造成 1d6+2 穿刺伤害。`;

function offlineResponse(calls: ToolCall[], text?: string) {
    const stream = createAssistantMessageEventStream();
    const reason = calls.length ? 'toolUse' : 'stop';
    stream.push({
        type: 'done',
        reason,
        message: {
            role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
            stopReason: reason, content: text ? [{ type: 'text', text }] : calls,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        },
    });
    return stream;
}

test('角色卡开局在 valley 装配技能、物品、装备和状态并进入战斗', { timeout: 5000 }, async context => {
    context.mock.method(Math, 'random', () => 0.5);
    const logDirectory = await mkdtemp(join(tmpdir(), 'airpcombat-setup-log-'));
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);
    const fireSlashEffect = '命中检定 1d20+5，命中造成 1d8+3 火焰伤害。';
    let enemyX = 26;
    let initialSlowRounds = 2;
    let setupCalls = 0;
    const { promise: setupRequested, resolve: notifySetup } = deferred();
    const { promise: setupAllowed, resolve: releaseSetup } = deferred();
    const server = createBattleWebServer({
        prepareFromDescription: async description => {
            setupCalls += 1;
            if (setupCalls === 1) {
                notifySetup();
                await setupAllowed;
            }
            const draft: JsonObject = {
                title: '山谷决斗', mapId: 'valley',
                units: [
                    {
                        name: '伊芙', teamId: '旅人', controller: 'player', position: { x: 25, y: 29 },
                        portraitTags: { 对象类型: '人形', 外表种族: '精灵', 外表性别: '女性', 外表年龄: '青年', 战斗定位: ['战士'], 衣服着装: ['轻甲'] },
                        stats: { strength: 16, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 11, charisma: 10,
                            armorClass: 15, speedCells: 4 },
                        hp: { max: 24 }, mp: { max: 6 },
                        customResources: [
                            { key: 'rage', name: '怒气', max: 10, current: 2, description: '受击时积累' },
                            { key: 'SHIELD', name: '护盾', max: 4 },
                        ],
                        skills: [{ name: '火焰斩', type: '主动', target: '一名敌人', range: '1 格',
                            description: '用火焰斩击敌人。', cost: '1 ACTION 和 2 MP', effect: fireSlashEffect, iconKey: 'flame' }],
                        items: [
                            { kind: 'catalog', definitionId: 'healing-potion', count: 2 },
                            { kind: 'custom', name: '干粮', description: '一份干粮。' },
                        ],
                        equipments: [
                            { kind: 'custom', name: '祖传银剑', description: '伊芙家传的银剑。', type: '剑', slot: '主手',
                                isEquipped: true, effect: '命中亡灵时额外造成 1d6 光耀伤害。' },
                            { kind: 'catalog', definitionId: 'flame-sword' },
                        ],
                        initialBuffs: [
                            { name: '减速', description: '回合开始时移动额度减少。', remainingRounds: initialSlowRounds,
                                effect: '移动额度刷新后，将本回合 MOVE 限制为至多 2。',
                                stacks: 2, maxStacks: 4, category: 'debuff', sourceType: 'physical' },
                            { kind: 'custom', name: '追踪印记', description: '守卫施加的印记。', sourceUnitKey: 'guard',
                                remainingRounds: null, effect: '守卫能辨认伊芙的脚印。', specialRules: '战斗结束时解除。',
                                stacks: 3, maxStacks: 5, category: 'special', sourceType: 'magic' },
                        ],
                    },
                    {
                        name: '守卫', unitKey: 'guard', teamId: '守卫', controller: 'agent',
                        position: { x: enemyX, y: 29 },
                        portraitTags: { 对象类型: '人形', 外表种族: '人类', 外表性别: '男性', 战斗定位: ['士兵卫兵'], 衣服着装: ['重甲'] },
                        stats: { strength: 14, dexterity: 10, constitution: 12, intelligence: 9, wisdom: 10, charisma: 9,
                            armorClass: 13, speedCells: 3 },
                        hp: { max: 18 },
                        skills: [{ name: '长矛刺击', type: '主动', target: '一名敌人', range: '1 格',
                            description: '用长矛刺击敌人。', cost: '1 ACTION', effect: '命中检定 1d20+4，命中造成 1d6+2 穿刺伤害。' }],
                    },
                ],
            };
            let submitted = false;
            return prepareEncounter(description, {
                logDirectory,
                portraitResolver: createNodePf2ePortraitResolver(),
                createAgent: (systemPrompt, tools) => new Agent({
                    initialState: { model, systemPrompt, tools },
                    streamFn: (_model, modelContext) => {
                        assert.deepEqual(tools.map(tool => tool.name), ['submit_encounter']);
                        assert.match(systemPrompt, /portraitTags/);
                        assert.match(systemPrompt, /"healing-potion".*恢复饮用者20点HP/);
                        assert.doesNotMatch(systemPrompt, /"buffs":/);
                        const playerMessage = modelContext.messages.find(message => message.role === 'user');
                        assert.ok(JSON.stringify(playerMessage?.content).includes('1d8+3'));
                        if (submitted) return offlineResponse([]);
                        submitted = true;
                        return offlineResponse([{ type: 'toolCall', name: 'submit_encounter', id: 'setup', arguments: draft }]);
                    },
                }),
            });
        },
        createRuntime: encounter => {
            assert.equal(encounter.world.battleState.phase, 'turn_start');
            const [player, guard] = encounter.world.units;
            assert.ok(player && guard);
            assert.equal(player.items[0]?.effect.get('治疗'), '恢复饮用者20点HP。');
            assert.equal(player.equipments[0]?.effect.get('效果'), '命中亡灵时额外造成 1d6 光耀伤害。');
            assert.equal(player.buffInstance[1]?.sourceId, guard.id);
            assert.equal(player.buffInstance[1]?.specialRules.get('特殊规则'), '战斗结束时解除。');
            const batches = [
                [operation('first-turn', '伊芙准备行动', [phase('acting')])],
                [{ type: 'toolCall', name: 'get_units', id: 'skill-rules', arguments: { ids: ['unit_1'], sections: ['skills'] } }],
                [{ type: 'toolCall', name: 'roll_dice', id: 'dice', arguments: { groups: [
                    { id: 'hit', count: 1, sides: 20, modifier: 5 }, { id: 'damage', count: 1, sides: 8, modifier: 3 },
                ] } }],
                [operation('fire-slash', '伊芙用火焰斩命中守卫', [
                    apply(change('unit_1', 'ACTION', -1), change('unit_1', 'MP', -2), change('unit_2', 'HP', -8)),
                ])],
                [],
            ] satisfies ToolCall[][];
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, tools: createBattleTools(encounter.world) },
                streamFn: (_model, modelContext) => {
                    const calls = batches.shift();
                    assert.ok(calls);
                    if (calls[0]?.id === 'dice') assert.ok(JSON.stringify(modelContext.messages.at(-1)).includes(fireSlashEffect));
                    return offlineResponse(calls);
                },
            }));
            return { agent };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        releaseSetup();
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
        await rm(logDirectory, { recursive: true, force: true });
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;
    const endpoint = url + '/api/battle';
    const post = (path: string, body: object) => fetch(endpoint + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });

    assert.equal((await post('', { description: ' ' })).status, 400);
    const pendingStart = post('', { description: roleCard });
    await setupRequested;
    try {
        assert.equal((await post('', { description: roleCard })).status, 409);
        assert.deepEqual(await (await fetch(endpoint)).json(), { battle: null });
    } finally {
        releaseSetup();
    }
    const response = await pendingStart;
    assert.equal(response.status, 200);
    const { battle: initial }: { battle: BattleView } = await response.json();
    assert.equal(initial.title, '山谷决斗');
    assert.equal(initial.map.id, 'valley');
    assert.equal(initial.width, 30);
    assert.equal(initial.height, 40);
    assert.equal((await fetch(url + '/' + initial.map.image, { method: 'HEAD' })).headers.get('content-type'), 'image/webp');
    assert.equal(initial.currentUnitId, 'unit_1');
    assert.equal(initial.error, undefined);
    assert.equal(initial.phase, 'acting');
    assert.equal(initial.needsPlayerInput, true);
    assert.deepEqual(initial.playerUnitIds, ['unit_1']);
    assert.deepEqual(initial.units[0]?.position, { x: 25, y: 29 });
    assert.equal(initial.units[0]?.stats.strength, 16);
    assert.match(initial.units[0]?.portraitUrl ?? '', /^https:\/\/portraits\.superdogg\.workers\.dev\/token2\/portraits\/.*\.webp#framing=(full|bust|large)$/);
    assert.match(initial.units[1]?.portraitUrl ?? '', /^https:\/\/portraits\.superdogg\.workers\.dev\/token2\/portraits\/.*\.webp#framing=(full|bust|large)$/);
    assert.notEqual(initial.units[0]?.portraitUrl, initial.units[1]?.portraitUrl);
    assert.equal(initial.units[0]?.skills[0]?.iconKey, 'flame');
    assert.deepEqual(initial.units[0]?.skills[0]?.effect, { 效果: fireSlashEffect });
    assert.deepEqual(initial.units[0]?.items.map(({ name, count, iconKey }) => [name, count, iconKey]), [
        ['治疗药水', 2, 'potion'], ['干粮', 1, undefined],
    ]);
    assert.deepEqual(initial.units[0]?.equipments.map(({ name, slot, isEquipped }) => [name, slot, isEquipped]), [
        ['祖传银剑', '主手', true], ['烈焰剑', '主手', false],
    ]);
    assert.deepEqual(initial.units[0]?.buffs.map(({ name, remainingRounds }) => [name, remainingRounds]), [
        ['减速', 2], ['追踪印记', null],
    ]);
    assert.deepEqual(initial.units[0]?.buffs.map(({ stacks, maxStacks, category, sourceType }) =>
        [stacks, maxStacks, category, sourceType]), [
        [2, 4, 'debuff', 'physical'], [3, 5, 'special', 'magic'],
    ]);
    assert.deepEqual(initial.units[0]?.buffs.map(({ iconKey }) => iconKey), ['bolt', 'spark']);
    assert.deepEqual(initial.units[0]?.buffs[1]?.effect, { 效果: '守卫能辨认伊芙的脚印。' });
    assert.deepEqual(initial.units[0]?.buffs[1]?.specialRules, { 特殊规则: '战斗结束时解除。' });
    assert.deepEqual(initial.units[0]?.resources.rage, { name: '怒气', max: 10, current: 2, description: '受击时积累' });
    assert.deepEqual(initial.units[0]?.resources.SHIELD, { name: '护盾', max: 4, current: 4 });
    assert.equal(initial.units[0]?.resources.MOVE?.current, 4);
    assert.ok(initial.units[0]?.buffs.every(buff => !Object.hasOwn(buff, 'definitionId')));
    assert.equal(initial.units[1]?.teamId, '守卫');

    const strike = await post('/action', {
        battleId: initial.battleId, revision: initial.revision,
        action: { kind: 'skill', skillId: 'skill_1', target: { kind: 'unit', unitId: 'unit_2' } },
    });
    assert.equal(strike.status, 202);
    const attacked = await waitForSettledBattle(endpoint);
    assert.equal(attacked.error, undefined);
    assert.equal(attacked.units[0]?.resources.MP?.current, 4);
    assert.equal(attacked.units[0]?.resources.ACTION?.current, 0);
    assert.equal(attacked.units[1]?.resources.HP?.current, 10);

    const logFiles = await readdir(logDirectory);
    assert.equal(logFiles.length, 1);
    const readEvents = async (file: string) => (await readFile(join(logDirectory, file), 'utf8')).trimEnd()
        .split('\n').map(line => JSON.parse(line));
    const setupEvents = await readEvents(logFiles[0]!);
    const inputEvent = setupEvents.find(event => event.type === 'player_input');
    assert.equal(inputEvent?.text, roleCard);
    assert.equal(setupEvents.find(event => event.type === 'task_start')?.inputEventId, inputEvent.eventId);
    assert.equal(setupEvents.find(event => event.type === 'tool_result' && event.toolName === 'submit_encounter')?.isError, false);
    assert.deepEqual(setupEvents.at(-1)?.battle, { agentRole: 'setup', phase: 'turn_start', error: null });
    assert.equal(setupEvents.at(-1)?.stats.calls, 1);

    enemyX = 30;
    const rejectedStart = await post('', { description: roleCard });
    assert.equal(rejectedStart.status, 503);
    const rejected = await rejectedStart.json();
    assert.match(rejected.error, /超出地图范围/);
    assert.equal(rejected.battle.battleId, initial.battleId);
    assert.equal(rejected.battle.revision, attacked.revision);
    const failedLog = (await readdir(logDirectory)).find(file => !logFiles.includes(file));
    assert.ok(failedLog);
    const failedEvents = await readEvents(failedLog);
    assert.equal(failedEvents.find(event => event.type === 'tool_result' && event.toolName === 'submit_encounter')?.isError, true);
    assert.equal(failedEvents.at(-1)?.type, 'session_end');
    assert.match(failedEvents.at(-1)?.battle.error, /超出地图范围/);

    enemyX = 26;
    initialSlowRounds = 0;
    const expiredStart = await post('', { description: roleCard });
    assert.equal(expiredStart.status, 503);
    const expired = await expiredStart.json();
    assert.match(expired.error, /initialBuffs\.0\.remainingRounds/);
    assert.equal(expired.battle.battleId, initial.battleId);
});

test('支持物品使用、空地跳跃与 3D 1-2-1 范围技能命中名单附注', { timeout: 5000 }, async context => {
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    const receivedInputs: string[] = [];
    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            const warrior = encounter.world.units[0]!;
            warrior.skills.push(
                new Skill({
                    id: 'skill_jump', name: '奋力跳跃', type: '主动', description: '跳向空地。',
                    target: '空地', range: '3 格', cost: '1 BONUS_ACTION', targeting: { mode: 'cell' },
                    effect: new Map([['移动', '跳至目标空地格']]),
                }),
                new Skill({
                    id: 'skill_fireball', name: '火球术', type: '主动', description: '范围爆炸。',
                    target: '半径 2 格区域', range: '6 格', cost: '1 ACTION', targeting: { mode: 'area', radius: 2 },
                    effect: new Map([['伤害', '2d6 火焰伤害']]),
                }),
            );
            warrior.items.push(
                new Item({
                    id: 'item_potion', name: '治疗药水', description: '恢复生命。', count: 2,
                    targeting: { mode: 'unit' }, effect: new Map([['治疗', '恢复 20 点 HP']]),
                }),
                new Item({
                    id: 'item_empty', name: '空药瓶', description: '已用完。', count: 0,
                    targeting: { mode: 'self' },
                }),
            );
            warrior.equipments.push(
                new Equipment({
                    id: 'equip_sword', name: '备用战斧', type: '武器', slot: '主手',
                    description: '沉重单手斧。', isEquipped: false, effect: new Map([['伤害', '1d8+2']]),
                }),
            );
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            let calls = 0;
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '目标测试', tools: createBattleTools(encounter.world) },
                streamFn: (_model, modelContext) => {
                    calls += 1;
                    const lastUser = modelContext.messages.findLast(message => message.role === 'user');
                    if (lastUser) receivedInputs.push(JSON.stringify(lastUser.content));
                    if (calls === 1) {
                        return offlineResponse([operation('turn-start', '战士准备', turnStart('unit_1'))]);
                    }
                    return offlineResponse([]);
                },
            }));
            return { agent };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/battle`;
    const postAction = (battle: BattleView, action: BattleAction) => fetch(endpoint + '/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: battle.battleId, revision: battle.revision, action }),
    });

    const start = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '测试物品与选靶' }),
    });
    const { battle: initial }: { battle: BattleView } = await start.json();
    assert.deepEqual(initial.units[0]?.skills.find(s => s.id === 'skill_fireball')?.targeting, { mode: 'area', radius: 2 });
    assert.deepEqual(initial.units[0]?.items.find(i => i.id === 'item_potion')?.targeting, { mode: 'unit' });

    // 1. cell 技能拒绝有人格（unit_3 在 (5, 4)）
    const badJump = await postAction(initial, { kind: 'skill', skillId: 'skill_jump', target: { kind: 'cell', x: 5, y: 4 } });
    assert.equal(badJump.status, 400);

    // 2. cell 技能接受空地格 (4, 4)
    const okJump = await postAction(initial, { kind: 'skill', skillId: 'skill_jump', target: { kind: 'cell', x: 4, y: 4 } });
    assert.equal(okJump.status, 202);
    const afterJump = await waitForSettledBattle(endpoint);
    assert.match(receivedInputs.at(-1) ?? '', /向空地位置 \(4, 4\).*奋力跳跃/);

    // 3. area 技能以 (4, 4) 为中心，半径 2 应包含 unit_1(3,4) 与 unit_3(5,4)
    const fireball = await postAction(afterJump, { kind: 'skill', skillId: 'skill_fireball', target: { kind: 'cell', x: 4, y: 4 } });
    assert.equal(fireball.status, 202);
    const afterFireball = await waitForSettledBattle(endpoint);
    assert.match(receivedInputs.at(-1) ?? '', /3D 1-2-1 半径 2 格范围内的存活单位.*unit_1.*unit_3/);

    // 4. 物品数量为 0 时拒绝使用
    const emptyItem = await postAction(afterFireball, { kind: 'item', itemId: 'item_empty', target: { kind: 'self' } });
    assert.equal(emptyItem.status, 400);

    // 5. 治疗药水可对自己使用
    const usePotion = await postAction(afterFireball, { kind: 'item', itemId: 'item_potion', target: { kind: 'self' } });
    assert.equal(usePotion.status, 202);
    const afterPotion = await waitForSettledBattle(endpoint);
    assert.match(receivedInputs.at(-1) ?? '', /对战士（unit_1）使用物品「治疗药水」（item_potion，剩余数量 2）/);
    assert.equal(afterPotion.units[0]?.level, 3);
    assert.equal(afterPotion.units[0]?.resources.REACTION?.current, 1);

    // 6. 装备切换穿戴：同状态拒绝，目标状态不同则下发 set_equipment_state 指令
    const redundantUnequip = await postAction(afterPotion, { kind: 'equipment', equipmentId: 'equip_sword', isEquipped: false });
    assert.equal(redundantUnequip.status, 400);
    const equipAxe = await postAction(afterPotion, { kind: 'equipment', equipmentId: 'equip_sword', isEquipped: true });
    assert.equal(equipAxe.status, 202);
    await waitForSettledBattle(endpoint);
    assert.match(receivedInputs.at(-1) ?? '', /穿戴装备「备用战斧」（equip_sword，部位：主手）.*set_equipment_state/);
});

test('单步结算中操作回滚后若下一回复修正重试成功，不向前端残留报错', { timeout: 5000 }, async context => {
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            const batches: ToolCall[][] = [
                [operation('turn-start', '战士准备', turnStart('unit_1'))],
                // 首次故意传越界坐标触发 rolled_back
                [operation('bad-move', '错误移动', [move('unit_1', 99, 4)])],
                // 下一回复修正为合法移动并成功提交
                [operation('fixed-move', '战士前进一格', [move('unit_1', 4, 4), apply(change('unit_1', 'MOVE', -1))])],
                [],
            ];
            let index = 0;
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '重试测试', tools: createBattleTools(encounter.world) },
                streamFn: () => offlineResponse(batches[index++] ?? []),
            }));
            return { agent };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/battle`;

    const startRes = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '测试修正重试' }),
    });
    const { battle: initial }: { battle: BattleView } = await startRes.json();

    const moveRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: initial.battleId, revision: initial.revision, action: { kind: 'move', x: 4, y: 4 } }),
    });
    assert.equal(moveRes.status, 202);
    const afterMove = await waitForSettledBattle(endpoint);
    assert.equal(afterMove.error, undefined);
    assert.deepEqual(afterMove.units[0]?.position, { x: 4, y: 4 });
    assert.equal(afterMove.units[0]?.resources.MOVE?.current, 3);
});

test('支持战斗中途提前结算，保留当前伤势与资源状态且不强行判胜负', { timeout: 5000 }, async context => {
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            let calls = 0;
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '提前结算测试', tools: createBattleTools(encounter.world) },
                streamFn: () => {
                    calls += 1;
                    if (calls === 1) return offlineResponse([operation('turn-start', '战士准备', turnStart('unit_1'))]);
                    return offlineResponse([]);
                },
            }));
            return { agent };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/battle`;

    const startRes = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '测试中途提前结算' }),
    });
    const { battle: initial }: { battle: BattleView } = await startRes.json();
    assert.equal(initial.phase, 'acting');

    const settleRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            battleId: initial.battleId,
            revision: initial.revision,
            action: { kind: 'settle', reason: '双方停手谈判' },
        }),
    });
    assert.equal(settleRes.status, 200);
    const { battle: settled }: { battle: BattleView } = await settleRes.json();
    assert.equal(settled.phase, 'finished');
    assert.equal(settled.endReason, '双方停手谈判');
    assert.equal(settled.needsPlayerInput, false);
    assert.equal(settled.units[0]?.resources.HP?.current, 28);
    assert.equal(settled.units[2]?.resources.HP?.current, 20);
    assert.match(settled.narrations.at(-1)?.text ?? '', /提前结算：双方停手谈判/);

    // 结束后再次提交 settle 返回 409
    const repeatRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            battleId: settled.battleId,
            revision: settled.revision,
            action: { kind: 'settle' },
        }),
    });
    assert.equal(repeatRes.status, 409);
});

test('异步 Action 流支持 ask_player 弹窗恢复与反应策略切换（HTTP + SSE 闭环）', { timeout: 5000 }, async context => {
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);

    let capturedAskToolResult = '';
    let capturedPromptWithReaction = '';
    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            new BattleFlow(encounter.world).startBattle(encounter.turnOrder);
            return encounter;
        },
        createRuntime: encounter => {
            let calls = 0;
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '提问测试', tools: createBattleTools(encounter.world) },
                streamFn: (_model, modelContext) => {
                    calls += 1;
                    if (calls === 1) return offlineResponse([operation('turn-start', '战士准备', turnStart('unit_1'))]);
                    if (calls === 2) {
                        const userMsg = modelContext.messages.findLast(m => m.role === 'user');
                        capturedPromptWithReaction = JSON.stringify(userMsg?.content ?? '');
                        return offlineResponse([{
                            type: 'toolCall',
                            id: 'ask-opp',
                            name: 'ask_player',
                            arguments: {
                                question: '哥布林撤离近战范围，是否发动借机攻击？',
                                options: ['发动借机攻击', '保留反应'],
                            } as ToolCall['arguments'],
                        }]);
                    }
                    if (calls === 3) {
                        const toolResultMsg = modelContext.messages.findLast(m => m.role === 'toolResult');
                        capturedAskToolResult = JSON.stringify(toolResultMsg?.content ?? '');
                        return offlineResponse([operation('opp-hit', '战士顺势借机攻击命中', [
                            apply(change('unit_1', 'REACTION', -1), change('unit_3', 'HP', -6)),
                        ])]);
                    }
                    return offlineResponse([]);
                },
            }));
            return { agent };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/battle`;

    const startRes = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '测试 ask_player 与反应策略' }),
    });
    const { battle: initial }: { battle: BattleView } = await startRes.json();

    // 先切换战士的借机攻击策略为「每次询问」
    const policyRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            battleId: initial.battleId,
            revision: initial.revision,
            action: { kind: 'setReactionPolicy', unitId: 'unit_1', reactionId: '__opportunity_attack__', policy: 'ask' },
        }),
    });
    assert.equal(policyRes.status, 200);
    const { battle: withPolicy }: { battle: BattleView } = await policyRes.json();
    assert.equal(withPolicy.units[0]?.reactions[0]?.policy, 'ask');

    // 提交动作立刻返回 202 Accepted
    const actRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: withPolicy.battleId, revision: withPolicy.revision, action: { kind: 'move', x: 4, y: 4 } }),
    });
    assert.equal(actRes.status, 202);

    // 轮询 GET /api/battle 模拟刷新页面恢复 pendingQuestion
    let pending: BattleView | undefined;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
        const { battle: snap }: { battle: BattleView } = await (await fetch(endpoint)).json();
        if (snap.pendingQuestion) {
            pending = snap;
            break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(pending?.pendingQuestion);
    assert.equal(pending.busy, true);
    assert.match(capturedPromptWithReaction, /借机攻击=每次询问/);

    // 提交回答（绕过 busy 锁，返回 200）
    const answerRes = await fetch(endpoint + '/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            battleId: pending.battleId,
            revision: pending.revision,
            action: {
                kind: 'answerQuestion',
                questionId: pending.pendingQuestion.questionId,
                selectedOptions: ['发动借机攻击'],
            },
        }),
    });
    assert.equal(answerRes.status, 200);

    const final = await waitForSettledBattle(endpoint);
    assert.equal(final.pendingQuestion, null);
    assert.equal(final.units[0]?.resources.REACTION?.current, 0);
    assert.equal(final.units[2]?.resources.HP?.current, 14);
    assert.match(capturedAskToolResult, /发动借机攻击/);
});

test('开战模式与战中单单位、全局决策开关通过 HTTP 生效，缺少运行时时拒绝开启', async context => {
    const server = createBattleWebServer({
        prepareFromDescription: async () => {
            const encounter = createTestEncounter();
            const flow = new BattleFlow(encounter.world);
            flow.startBattle(encounter.turnOrder);
            flow.advancePhase('acting');
            return encounter;
        },
        createRuntime: (_encounter, _patch, mode) => ({
            agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
            decisionAi: mode && { defaultMode: mode, agentFactory() { throw new Error('尚未轮到 NPC'); } },
        }),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const post = (path: string, payload: unknown) => fetch(`http://127.0.0.1:${address.port}/api/battle/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    assert.equal((await post('start', { description: '测试', decisionAiMode: 'invalid' })).status, 400);
    for (const mode of [undefined, 'all_npcs']) {
        const start = await post('start', { description: '测试', decisionAiMode: mode });
        assert.equal(start.status, 200);
        let { battle }: { battle: BattleView } = await start.json();
        const npcs = battle.units.filter(u => !battle.playerUnitIds.includes(u.id)).map(u => u.id);
        assert.ok(npcs.length);
        assert.equal(battle.decisionAiEnabled, Boolean(mode));
        assert.deepEqual(battle.decisionAiUnitIds, mode ? npcs : []);
        assert.deepEqual(battle.speeches, []);
        for (const action of [
            { kind: 'setAllDecisionAiControl', enabled: false },
            { kind: 'setDecisionAiControl', unitId: npcs[0], enabled: true },
            { kind: 'setAllDecisionAiControl', enabled: true },
        ]) {
            const response = await post('action', { battleId: battle.battleId, revision: battle.revision, action });
            const result = await response.json();
            if (action.enabled && !mode) {
                assert.equal(response.status, 400);
                assert.equal(result.error, '当前战斗未配置独立决策 AI 运行时');
            } else {
                assert.equal(response.status, 200);
                battle = result.battle;
                assert.deepEqual(battle.decisionAiUnitIds, !action.enabled ? [] : action.unitId ? [action.unitId] : npcs);
            }
        }
    }
});

test('createLoggedBattleRuntime 通过 assistant.trackAgent 将小熊助手的对话记录进 AiCallLog', async context => {
    const logDirectory = await mkdtemp(join(tmpdir(), 'airpcombat-assistant-log-'));
    context.after(() => rm(logDirectory, { recursive: true, force: true }));
    const encounter = createTestEncounter();
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);
    const makeOfflineAgent = (replyText: string) => new Agent({
        initialState: { model, systemPrompt: '测试', tools: [] },
        streamFn: () => {
            const stream = createAssistantMessageEventStream();
            const message: AssistantMessage = {
                role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: 0,
                stopReason: 'stop', content: [{ type: 'text', text: replyText }],
                usage: { input: 10, output: 12, cacheRead: 0, cacheWrite: 0, totalTokens: 22,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            };
            stream.push({ type: 'done', reason: 'stop', message });
            return stream;
        },
    });
    const battleAgent = makeOfflineAgent('战斗日志');
    const runtime = createLoggedBattleRuntime(encounter, battleAgent, logDirectory);
    assert.ok(runtime.assistant?.trackAgent);
    const assistantAgent = makeOfflineAgent('咕呜，往前走 2 格就能打到！');
    const stop = runtime.assistant.trackAgent(assistantAgent);
    assert.equal(typeof stop, 'function');
    await assistantAgent.prompt('射程够吗？');
    stop?.();
    await runtime.close?.();

    const files = await readdir(logDirectory);
    assert.equal(files.length, 1);
    const raw = await readFile(join(logDirectory, files[0]!), 'utf8');
    assert.match(raw, /咕呜，往前走 2 格就能打到！/);
});

test('POST /api/battle 支持 assistantEnabled 开关并拒绝非布尔值', async context => {
    const receivedFlags: Array<boolean | undefined> = [];
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash');
    assert.ok(model);
    const server = createBattleWebServer({
        prepareFromDescription: async () => createTestEncounter(),
        createRuntime: (encounter, _battlePromptPatch, _mode, _assistantPromptPatch, assistantEnabled) => {
            receivedFlags.push(assistantEnabled);
            const agent = attachOperationScheduling(new Agent({
                initialState: { model, systemPrompt: '开关验证', tools: createBattleTools(encounter.world) },
                streamFn: () => offlineResponse([]),
            }));
            return {
                agent,
                assistantEnabled,
                assistant: {
                    agentFactory: (systemPrompt, tools) => new Agent({
                        initialState: { model, systemPrompt, tools },
                        streamFn: () => offlineResponse([], 'OK'),
                    }),
                },
            };
        },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(async () => {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;

    const invalid = await fetch(url + '/api/battle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '非法助手开关', assistantEnabled: 'off' }),
    });
    assert.equal(invalid.status, 400);

    const disabled = await fetch(url + '/api/battle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '关闭小熊助手', assistantEnabled: false }),
    });
    assert.equal(disabled.status, 200);
    const disabledBody = await disabled.json();
    assert.equal(disabledBody.battle.assistantEnabled, false);
    assert.deepEqual(receivedFlags, [false]);
});
