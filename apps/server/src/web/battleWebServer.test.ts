import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Agent } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, createModels } from '@earendil-works/pi-ai';
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { attachOperationScheduling } from '../Agent/attachOperationScheduling.js';
import { createBattleTools } from '../Agent/tools/createBattleTools.js';
import { createBattleWebServer, createLoggedBattleRuntime } from './battleWebServer.js';
import type { BattleAction, BattlePageSession } from './battlePageSession.js';

function operation(id: string, narration: string, calls: { tool: string; arguments: object }[]): ToolCall {
    return { type: 'toolCall', id, name: 'execute_operations', arguments: { name: id, narration, calls } as ToolCall['arguments'] };
}

function phase(expectedPhase: 'turn_start' | 'acting' | 'turn_end') {
    return { tool: 'advance_phase', arguments: { expectedPhase } };
}

function change(unitId: string, resource: string, delta: number) {
    return { unitId, resource, delta };
}

function apply(...resourceChanges: ReturnType<typeof change>[]) {
    return { tool: 'apply_changes', arguments: { reason: '离线验证', resourceChanges } };
}

function turnStart(unitId: string) {
    return [apply(change(unitId, 'MOVE', 4), change(unitId, 'ACTION', 1)), phase('turn_start')];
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

test('战斗页接口启动固定战斗并提交移动、技能与结束回合', { timeout: 5000 }, async context => {
    let requests = 0;
    const logDirectory = await mkdtemp(join(tmpdir(), 'airpcombat-web-log-'));
    context.mock.method(Math, 'random', () => 0.5);
    const { promise: moveRequested, resolve: notifyMove } = deferred();
    const { promise: moveAllowed, resolve: releaseMove } = deferred();
    const server = createBattleWebServer({
        createRuntime: encounter => {
            const batches: ToolCall[][] = [
                [operation('start', '战斗开始', [{ tool: 'start_battle', arguments: { turnOrder: encounter.turnOrder } }]),
                    operation('warrior-start', '战士准备行动', turnStart('unit_1'))],
                [operation('move', '战士前进一格', [move('unit_1', 4, 4), apply(change('unit_1', 'MOVE', -1))])],
                [],
                [{ type: 'toolCall', id: 'attack-dice', name: 'roll_dice', arguments: { groups: [
                    { id: 'hit', count: 1, sides: 20, modifier: 4 }, { id: 'damage', count: 1, sides: 8, modifier: 2 },
                ] } }],
                [operation('attack', '战士击中哥布林打手', [apply(change('unit_1', 'ACTION', -1), change('unit_3', 'HP', -7))])],
                [],
                [operation('warrior-end', '战士结束行动', [phase('acting')]),
                    operation('next-unit', '轮到法师', [phase('turn_end')]),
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
    assert.match(await html.text(), /id="world"/);
    assert.equal((await fetch(url + '/Character.png', { method: 'HEAD' })).headers.get('content-type'), 'image/png');
    assert.deepEqual(await (await fetch(endpoint)).json(), { battle: null });
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);
    assert.deepEqual(await readdir(logDirectory), []);
    const start = await fetch(endpoint, { method: 'POST' });
    assert.equal(start.status, 200);
    const { battle: initial }: { battle: BattleView } = await start.json();
    assert.equal(initial.width, 18);
    assert.equal(initial.height, 27);
    assert.equal(initial.heights.length, 27);
    assert.equal(initial.heights[0]?.length, 18);
    assert.equal(initial.currentUnitId, 'unit_1');
    assert.equal(initial.needsPlayerInput, true);
    assert.equal(initial.units[0]?.portraitKey, 'warrior');
    assert.equal(initial.units[0]?.skills[0]?.iconKey, 'sword');

    const submit = (battle: BattleView, action: BattleAction) => fetch(endpoint + '/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ battleId: battle.battleId, revision: battle.revision, action }),
    });
    const outOfBounds = await submit(initial, { kind: 'move', x: 18, y: 4 });
    assert.equal(outOfBounds.status, 400);

    const pendingMove = submit(initial, { kind: 'move', x: 4, y: 4 });
    await moveRequested;
    try {
        const { battle: pending }: { battle: BattleView } = await (await fetch(endpoint)).json();
        assert.equal(pending.busy, true);
        assert.equal(pending.units[0]?.position.x, 3);
        assert.equal((await submit(initial, { kind: 'endTurn' })).status, 409);
    } finally {
        releaseMove();
    }
    const { battle: moved }: { battle: BattleView } = await (await pendingMove).json();
    assert.equal(moved.units[0]?.position.x, 4);
    assert.equal(moved.units[0]?.resources.MOVE?.current, 3);
    assert.equal(moved.narrations.at(-1), '战士前进一格');
    assert.equal((await submit(initial, { kind: 'endTurn' })).status, 409);

    const strike = await submit(moved, { kind: 'skill', skillId: 'skill_1', targetUnitId: 'unit_3' });
    assert.equal(strike.status, 200);
    const { battle: attacked }: { battle: BattleView } = await strike.json();
    assert.equal(attacked.units[2]?.resources.HP?.current, 13);
    assert.equal(attacked.units[0]?.resources.ACTION?.current, 0);
    assert.deepEqual(attacked.narrations.slice(-2), ['战士前进一格', '战士击中哥布林打手']);

    const { battle: next }: { battle: BattleView } = await (await submit(attacked, { kind: 'endTurn' })).json();
    assert.equal(next.currentUnitId, 'unit_2');
    assert.equal(next.needsPlayerInput, true);
    const { battle: partiallyCommitted }: { battle: BattleView } = await (await submit(next, { kind: 'move', x: 3, y: 5 })).json();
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

    const { battle: finished }: { battle: BattleView } = await (await submit(partiallyCommitted, { kind: 'endTurn' })).json();
    assert.equal(finished.phase, 'finished');
    const end = (await readEvents()).at(-1);
    assert.equal(end?.type, 'session_end');
    assert.equal(end?.battle.phase, 'finished');
});
