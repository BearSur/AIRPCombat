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

// 生成本地工具请求响应，用于核对用量拆分和正文排除。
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

test('逐次日志立即写入文件，关联模型请求、场景、用量、耗时和工具，不保存正文', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-ai-log-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const log = new AiCallLog(directory, () => ({ round: 2, phase: 'acting', currentUnitId: 'unit_1' }));
    const metrics = new AiMetrics(() => now);
    let now = 0;
    metrics.setLog(log);
    context.after(() => log.close(metrics.snapshot()));
    const models = createModels();
    models.setProvider(deepseekProvider());
    const stream = createAssistantMessageEventStream();
    const measured = measureModelCalls(() => stream, metrics);
    const request = normalizeContext({ messages: [{ role: 'user', content: 'private-request-body', timestamp: 0 }] });
    const received = await measured(models.getModel('deepseek', 'deepseek-flash')!, request);
    const started = entries(log.path);
    assert.deepEqual(started.map(entry => entry.type), ['session_start', 'model_call_start']);
    assert.equal(started[1]!.provider, 'deepseek');
    assert.equal(started[1]!.messageCount, request.messages.length);
    assert.equal(started[1]!.contextBytes, Buffer.byteLength(JSON.stringify(request.messages), 'utf8'));
    assert.deepEqual(started[1]!.battle, { round: 2, phase: 'acting', currentUnitId: 'unit_1' });
    now = 2000;
    stream.push({ type: 'done', reason: 'toolUse', message: response() });
    await received.result();
    const completed = entries(log.path);
    assert.equal(completed.length, 3); // 退出前已能读取完整请求结果。
    const end = completed[2]!;
    assert.equal(end.callId, started[1]!.callId);
    assert.equal(end.durationMs, 2000);
    assert.equal(end.uncachedInputTokens, 70);
    assert.equal(end.cacheReadTokens, 30);
    assert.equal(end.cacheWriteTokens, 5);
    assert.equal(end.inputTokens, 105);
    assert.equal(end.outputTokens, 20);
    assert.equal(end.reasoningTokens, 7);
    assert.equal(end.totalTokens, 125);
    assert.equal(end.outputTokensPerSecond, 10);
    assert.deepEqual(end.toolNames, ['get_units']);
    const raw = readFileSync(log.path, 'utf8');
    assert.doesNotMatch(raw, /private-request-body|private-response-body|private-tool-argument/);
    log.close(metrics.snapshot());
    log.close(metrics.snapshot());
    const closed = entries(log.path);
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
    let now = 0;
    const metrics = new AiMetrics(() => now);
    metrics.setLog(first);
    context.after(() => { first.close(metrics.snapshot()); second.close(new AiMetrics().snapshot()); });
    const models = createModels();
    models.setProvider(deepseekProvider());
    const measured = measureModelCalls(() => { now = 100; throw new Error('private-provider-error'); }, metrics);
    await assert.rejects(async () => measured(models.getModel('deepseek', 'deepseek-flash')!, normalizeContext({ messages: [] })), /private-provider-error/);
    const cancelled = metrics.beginCall();
    now = 200;
    cancelled({ ...response(), stopReason: 'aborted' });
    cancelled();
    metrics.beginCall(); // 模拟请求开始后进程尚未收到模型结果。
    const rows = entries(first.path);
    assert.deepEqual(rows.map(entry => entry.type), ['session_start', 'model_call_start', 'model_call_end', 'model_call_start', 'model_call_end', 'model_call_start']);
    assert.equal(rows[2]!.failed, true);
    assert.equal(rows[2]!.missingUsage, true);
    assert.equal(rows[2]!.stopReason, 'exception');
    assert.equal(rows[4]!.stopReason, 'aborted');
    assert.equal(rows[5]!.callId, 3);
    assert.doesNotMatch(readFileSync(first.path, 'utf8'), /private-provider-error/);
    assert.equal(entries(second.path).length, 1);
});

test('写入开始与结束日志的开销不计入 AI 耗时，日志目录无效时明确报错', context => {
    const directory = mkdtempSync(join(tmpdir(), 'airp-ai-log-timing-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    let now = 0;
    const log = new AiCallLog(directory, () => { now += 5000; return {}; });
    const metrics = new AiMetrics(() => now);
    metrics.setLog(log);
    const finish = metrics.beginCall(); // context 写入模拟额外花费 5 秒。
    now += 100;
    finish(response());
    assert.equal(metrics.snapshot().totalDurationMs, 100);
    log.close(metrics.snapshot());
    const file = join(directory, 'not-a-directory');
    writeFileSync(file, 'file');
    assert.throws(() => new AiCallLog(file));
});
