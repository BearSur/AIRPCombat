import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssistantMessageEventStream, createModels, normalizeContext } from '@earendil-works/pi-ai';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { AiMetrics, measureModelCalls } from './aiMetrics.js';

// 构造服务已上报用量的本地响应，不调用任何模型。
function reply(totalTokens: number, output: number): AssistantMessage {
    return {
        role: 'assistant', content: [{ type: 'text', text: '你好。' }],
        api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: Date.now(), stopReason: 'stop',
        usage: { input: totalTokens - output, output, cacheRead: 0, cacheWrite: 0, totalTokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
}

test('仅累加实际请求耗时，排除输入和工具等待，缓存与推理子项不重复计数', () => {
    let now = 0;
    const metrics = new AiMetrics(() => now);
    assert.equal(metrics.snapshot().outputTokensPerSecond, 0);
    const finish = metrics.beginCall();
    now = 2000;
    const first = reply(150, 20);
    first.usage.cacheRead = 30;
    first.usage.reasoning = 5;
    finish(first);
    finish(first);
    now = 92_000; // 模拟玩家思考、工具执行及其他非模型等待。
    const second = metrics.beginCall();
    now = 93_000;
    second(reply(75, 10));
    assert.deepEqual(metrics.snapshot(), {
        calls: 2, failedCalls: 0, missingUsageCalls: 0, totalTokens: 225, outputTokens: 30,
        totalDurationMs: 3000, averageDurationMs: 1500, outputTokensPerSecond: 10,
    });
});

test('测量不消费原始流，提前收到结果时也只记录一次', async () => {
    let now = 0;
    const metrics = new AiMetrics(() => now);
    const stream = createAssistantMessageEventStream();
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', 'deepseek-flash')!;
    const measured = measureModelCalls(() => stream, metrics);
    const received = await measured(model, normalizeContext({ messages: [] }));
    assert.equal(received, stream);
    now = 500;
    const message = reply(50, 10);
    stream.push({ type: 'done', reason: 'stop', message });
    await received.result();
    const events = [];
    for await (const event of received) events.push(event.type);
    assert.deepEqual(events, ['done']);
    now = 100_000; // 原流完成后，外层等待不应继续增加 AI 耗时。
    assert.equal(metrics.snapshot().totalDurationMs, 500);
    assert.equal(metrics.snapshot().calls, 1);
});

test('失败与取消计入调用次数和耗时，缺失用量不估算 token', async () => {
    let now = 0;
    const metrics = new AiMetrics(() => now);
    const finish = metrics.beginCall();
    now = 100;
    finish({ ...reply(0, 0), stopReason: 'aborted' });
    const models = createModels();
    models.setProvider(deepseekProvider());
    const measured = measureModelCalls(() => { now += 200; throw new Error('offline failure'); }, metrics);
    await assert.rejects(async () => measured(models.getModel('deepseek', 'deepseek-flash')!, normalizeContext({ messages: [] })), /offline failure/);
    assert.equal(metrics.snapshot().calls, 2);
    assert.equal(metrics.snapshot().failedCalls, 2);
    assert.equal(metrics.snapshot().missingUsageCalls, 2);
    assert.equal(metrics.snapshot().totalDurationMs, 300);
    assert.equal(metrics.snapshot().totalTokens, 0);
});
