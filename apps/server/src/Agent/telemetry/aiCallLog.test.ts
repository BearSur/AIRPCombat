import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistantMessageEventStream, createModels, normalizeContext } from '@earendil-works/pi-ai';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { AiCallLog } from './aiCallLog.js';
import { AiMetrics, measureModelCalls } from './aiMetrics.js';
import { setAgentLog, trackAgentMetrics } from './aiMetrics.js';
import { Agent } from '@earendil-works/pi-agent-core';

// 生成本地工具请求响应，用于核对用量拆分和正文保存。
function response(): AssistantMessage {
    return {
        role: 'assistant', api: 'openai-completions', provider: 'deepseek', model: 'offline',
        timestamp: Date.now(), stopReason: 'toolUse', responseId: 'response-offline',
        content: [
            { type: 'text', text: 'private-response-body' },
            { type: 'toolCall', id: 'tool-offline', name: 'get_units', arguments: { private: 'private-tool-argument' } },
        ],
        usage: {
            input: 70, cacheRead: 30, cacheWrite: 5, output: 20, reasoning: 7, totalTokens: 125,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
    };
}

// 读取完整 JSONL 文件，每一行都必须是独立 JSON。
function entries(path: string): Record<string, any>[] {
    return readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

// 保留 v1 的汇总事件，确保增加执行轨迹后原有统计仍兼容。
function coreEntries(path: string): Record<string, any>[] {
    return entries(path).filter(entry => ['session_start', 'model_call_start', 'model_call_end', 'session_end'].includes(entry.type));
}

test('逐次日志立即写入文件，保存正文并保留原有用量、耗时及工具汇总', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-ai-log-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const log = new AiCallLog(directory, () => ({ round: 2, phase: 'acting', currentUnitId: 'unit_1' }));
    const metrics = new AiMetrics(() => nowMs);
    let nowMs = 0;
    metrics.setLog(log);
    context.after(() => log.close(metrics.snapshot()));
    const models = createModels();
    models.setProvider(deepseekProvider());
    const stream = createAssistantMessageEventStream();
    const measured = measureModelCalls(() => stream, metrics);
    const request = normalizeContext({ messages: [{ role: 'user', content: 'private-request-body', timestamp: 0 }] });
    const measuredStream = await measured(models.getModel('deepseek', 'deepseek-flash')!, request);
    const started = coreEntries(log.path);
    assert.deepEqual(started.map(entry => entry.type), ['session_start', 'model_call_start']);
    assert.equal(started[1]!.provider, 'deepseek');
    assert.equal(started[1]!.messageCount, request.messages.length);
    assert.equal(started[1]!.contextBytes, Buffer.byteLength(JSON.stringify(request.messages), 'utf8'));
    assert.deepEqual(started[1]!.battle, { round: 2, phase: 'acting', currentUnitId: 'unit_1' });
    nowMs = 2000;
    stream.push({ type: 'done', reason: 'toolUse', message: response() });
    await measuredStream.result();
    const completed = coreEntries(log.path);
    assert.equal(completed.length, 3); // 退出前已能读取完整请求结果。
    const callEnd = completed[2]!;
    assert.equal(callEnd.callId, started[1]!.callId);
    assert.equal(callEnd.durationMs, 2000);
    assert.equal(callEnd.uncachedInputTokens, 70);
    assert.equal(callEnd.cacheReadTokens, 30);
    assert.equal(callEnd.cacheWriteTokens, 5);
    assert.equal(callEnd.inputTokens, 105);
    assert.equal(callEnd.outputTokens, 20);
    assert.equal(callEnd.reasoningTokens, 7);
    assert.equal(callEnd.totalTokens, 125);
    assert.equal(callEnd.outputTokensPerSecond, 10);
    assert.deepEqual(callEnd.toolNames, ['get_units']);
    const raw = readFileSync(log.path, 'utf8');
    assert.match(raw, /private-request-body/);
    assert.match(raw, /private-response-body/);
    assert.match(raw, /private-tool-argument/);
    log.close(metrics.snapshot());
    log.close(metrics.snapshot());
    const closed = coreEntries(log.path);
    assert.equal(closed.length, 4);
    assert.equal(closed[3]!.type, 'session_end');
    assert.equal(closed[3]!.stats.totalTokens, 125);
    assert.equal(new Set(closed.map(entry => entry.sessionId)).size, 1);
});

test('失败和取消分别记录结束状态；未完成请求保留开始行；会话文件互不覆盖', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-ai-log-errors-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const first = new AiCallLog(directory);
    const second = new AiCallLog(directory);
    assert.notEqual(first.path, second.path);
    let nowMs = 0;
    const metrics = new AiMetrics(() => nowMs);
    metrics.setLog(first);
    context.after(() => { first.close(metrics.snapshot()); second.close(new AiMetrics().snapshot()); });
    const models = createModels();
    models.setProvider(deepseekProvider());
    const measured = measureModelCalls(() => { nowMs = 100; throw new Error('private-provider-error'); }, metrics);
    await assert.rejects(async () => measured(models.getModel('deepseek', 'deepseek-flash')!, normalizeContext({ messages: [] })), /private-provider-error/);
    const finishCancelledCall = metrics.beginCall();
    nowMs = 200;
    finishCancelledCall({ ...response(), stopReason: 'aborted' });
    finishCancelledCall();
    metrics.beginCall(); // 模拟请求开始后进程尚未收到模型结果。
    const rows = coreEntries(first.path);
    assert.deepEqual(rows.map(entry => entry.type), ['session_start', 'model_call_start', 'model_call_end', 'model_call_start', 'model_call_end', 'model_call_start']);
    assert.equal(rows[2]!.failed, true);
    assert.equal(rows[2]!.missingUsage, true);
    assert.equal(rows[2]!.stopReason, 'exception');
    assert.equal(rows[4]!.stopReason, 'aborted');
    assert.equal(rows[5]!.callId, 3);
    assert.match(readFileSync(first.path, 'utf8'), /private-provider-error/);
    assert.equal(entries(second.path).length, 1);
});

test('真实 Agent 离线循环记录提示词、思考、工具参数与结果，并区分拦截和执行失败', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-transcript-'));
    const secret = 'test-only-secret-credential';
    const log = new AiCallLog(directory, () => ({ round: 1, phase: 'acting' }), [secret]);
    const models = createModels();
    models.setProvider(deepseekProvider());
    const reply = response();
    reply.content = [
        { type: 'thinking', thinking: '这是接口返回的思考内容' },
        { type: 'text', text: '先处理工具' },
        ...['blocked', 'success', 'failure'].map(name => ({ type: 'toolCall' as const, id: 'call-' + name, name, arguments: { value: 7 } })),
    ];
    const replies = [reply, { ...response(), stopReason: 'stop' as const, content: [{ type: 'text' as const, text: '处理完毕。' }] }];
    let executedToolCount = 0;
    const agent = trackAgentMetrics(new Agent({
        initialState: {
            model: models.getModel('deepseek', 'deepseek-flash')!, systemPrompt: '初始规则 ' + secret, thinkingLevel: 'high',
            tools: ['blocked', 'success', 'failure'].map(name => ({
                name, label: name, description: name,
                parameters: { type: 'object', required: ['value'], properties: { value: { type: 'number' } } },
                // 验证日志只观察工具执行，不改变成功、失败或拦截语义。
                async execute(_id: string, params: unknown) {
                    executedToolCount += 1;
                    if (name === 'failure') throw new Error('工具失败 ' + secret);
                    return { content: [{ type: 'text' as const, text: '数值已写入' }], details: { params, apiKey: secret } };
                },
            })),
        },
        toolExecution: 'sequential',
        // 使用本地预设流驱动真实 Pi 工具循环，无网络请求。
        streamFn: () => {
            const stream = createAssistantMessageEventStream();
            const message = replies.shift();
            assert.ok(message);
            assert.ok(message.stopReason === 'stop' || message.stopReason === 'toolUse');
            stream.push({ type: 'done', reason: message.stopReason, message });
            return stream;
        },
        // 模拟阶段边界拦截，不执行 blocked 工具。
        beforeToolCall: async ({ toolCall }) => toolCall.name === 'blocked' ? { block: true, reason: '阶段已结束' } : undefined,
    }));
    const detach = setAgentLog(agent, log);
    context.after(() => { detach(); log.close(new AiMetrics().snapshot()); rmSync(directory, { recursive: true, force: true }); });
    log.recordPlayerInput('砍打手');
    await agent.prompt('当前阶段说明；玩家消息：砍打手');
    log.recordPlayerInput('/state');
    const rows = entries(log.path);
    assert.equal(executedToolCount, 2);
    assert.deepEqual(rows.filter(row => row.type === 'player_input').map(row => row.text), ['砍打手', '/state']);
    const tasks = rows.filter(row => row.type === 'task_start');
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]!.inputEventId, rows.find(row => row.type === 'player_input')!.eventId);
    const calls = rows.filter(row => row.type === 'model_call_start');
    assert.equal(calls.length, 2);
    assert.ok(calls.every(row => row.taskId === tasks[0]!.taskId && row.thinkingLevel === 'high'));
    const messages = rows.filter(row => row.type === 'message').map(row => row.message);
    assert.ok(messages.some(message => message.role === 'system'));
    assert.ok(messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('当前阶段说明')));
    assert.ok(messages.some(message => message.role === 'assistant' && message.content.some((block: { type: string }) => block.type === 'thinking')));
    const results = rows.filter(row => row.type === 'tool_result');
    assert.equal(results.length, 3);
    assert.deepEqual(results.map(row => [row.toolName, row.executed, row.isError]), [['blocked', false, true], ['success', true, false], ['failure', true, true]]);
    assert.ok(rows.filter(row => row.type === 'tool_call').every(row => row.callId === 1 && row.args.value === 7));
    assert.ok(results.every(row => row.callId === 1 && row.taskId === tasks[0]!.taskId));
    assert.equal(rows.filter(row => row.type === 'model_response').length, 2);
    assert.equal(rows.filter(row => row.type === 'message' && row.message.role === 'system').length, 1);
    assert.deepEqual(rows.map(row => row.eventId), rows.map((_, index) => index + 1));
    const raw = readFileSync(log.path, 'utf8');
    assert.doesNotMatch(raw, new RegExp(secret));
    assert.match(raw, /REDACTED/);
    assert.match(raw, /工具失败/);
});

test('增量消息引用可重建每次实际输入，历史替换会记录截断；凭据不会泄漏到文件', context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-transcript-delta-'));
    const log = new AiCallLog(directory);
    context.after(() => { log.close(new AiMetrics().snapshot()); rmSync(directory, { recursive: true, force: true }); });
    const system = { role: 'system' as const, content: '固定规则', timestamp: 0 };
    const first = { role: 'user' as const, content: '第一次行动', timestamp: 1 };
    const second = { role: 'user' as const, content: '第二次行动', timestamp: 2 };
    log.startCall(undefined, [system, first]);
    log.startCall(undefined, [system, first, second]);
    log.startCall(undefined, [system, second]);
    const rows = entries(log.path);
    assert.equal(rows.filter(row => row.type === 'message').length, 3);
    assert.equal(rows.filter(row => row.type === 'transcript_truncate').length, 1);
    const messagesById = new Map(rows.filter(row => row.type === 'message').map(row => [row.messageId, row.message]));
    const transcript: number[] = [];
    const requests: unknown[][] = [];
    for (const row of rows) {
        if (row.type === 'transcript_truncate') transcript.length = row.fromIndex;
        if (row.type === 'transcript_append') transcript[row.index] = row.messageId;
        if (row.type === 'model_call_start') requests.push(transcript.map(id => messagesById.get(id)));
    }
    assert.deepEqual(requests, [[system, first], [system, first, second], [system, second]]);
    log.recordPlayerInput('Authorization: Bearer should-not-appear');
    assert.doesNotMatch(readFileSync(log.path, 'utf8'), /should-not-appear/);
});

test('写入开始与结束日志的开销不计入 AI 耗时，日志目录无效时明确报错', context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-ai-log-timing-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    let nowMs = 0;
    const log = new AiCallLog(directory, () => { nowMs += 5000; return {}; });
    const metrics = new AiMetrics(() => nowMs);
    metrics.setLog(log);
    const finishCall = metrics.beginCall(); // context 写入模拟额外花费 5 秒。
    nowMs += 100;
    finishCall(response());
    assert.equal(metrics.snapshot().totalDurationMs, 100);
    log.close(metrics.snapshot());
    const file = join(directory, 'not-a-directory');
    writeFileSync(file, 'file');
    assert.throws(() => new AiCallLog(file));
});
