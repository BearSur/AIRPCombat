import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAssistantMessageEventStream, createModels } from '@earendil-works/pi-ai';
import type { MutableModels } from '@earendil-works/pi-ai';
import { continuousScenarios, standaloneCases } from './cases/index.js';
import { loadRunResults } from './report.js';
import { runSpatialBenchmark, validateConcurrency } from './runner.js';
import { loadViewerAttemptDetail } from './viewerData.js';

function temporaryRoot(t: test.TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'spatial-concurrency-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}

const sample = standaloneCases.find(c => c.id.startsWith('R01_'))!;
const batch = Array.from({ length: 105 }, (_, i) => ({ ...sample, id: 'probe_' + i }));

test('并发设置校验与离线并发池：1、默认 3、上限 100，题目不丢失、不重复', async t => {
    const logRoot = temporaryRoot(t);
    for (const bad of [0, -1, 1.1, 101, NaN, Infinity, '3', null]) assert.throws(() => validateConcurrency(bad));
    for (const concurrency of [1, undefined, 100]) {
        const active = new Set<string>();
        let peak = 0;
        const run = await runSpatialBenchmark({
            mode: 'dry-run', standaloneCases: batch, logRoot, concurrency,
            onStreamEvent(event) {
                if (event.type === 'task_start') {
                    active.add(event.taskKey);
                    peak = Math.max(peak, active.size);
                }
                if (event.type === 'task_done') assert.ok(active.delete(event.taskKey));
            },
        });
        assert.equal(peak, concurrency ?? 3);
        assert.equal(active.size, 0);
        assert.equal(run.summary.concurrency, peak);
        assert.ok(run.summary.elapsedMs! > 0);
        assert.deepEqual(loadRunResults(run.runDir).results.map(r => r.caseId), batch.map(c => c.id));
    }
});

test('中止时保留已落盘的题目，停止分配并等待在途会话退出', async t => {
    const logRoot = temporaryRoot(t);
    const controller = new AbortController();
    let started = 0;
    const events: string[] = [];
    const run = await runSpatialBenchmark({
        mode: 'dry-run', standaloneCases: batch, concurrency: 4, logRoot, signal: controller.signal,
        onStreamEvent(event) {
            events.push(event.type);
            if (event.type === 'task_start') started++;
            if (event.type === 'task_done') controller.abort();
        },
    });
    assert.equal(started, 4);
    assert.equal(events.at(-1), 'run_done');
    assert.ok(run.aborted);
    assert.equal(loadRunResults(run.runDir).results.length, 1);
    const stopped = await runSpatialBenchmark({ mode: 'dry-run', logRoot, standaloneCases: batch, signal: controller.signal });
    assert.equal(loadRunResults(stopped.runDir).results.length, 0);
});

test('模拟模型乱序返回，独立日志与剧本上下文按题匹配，报告保留题库顺序', async t => {
    const logRoot = temporaryRoot(t);
    const original = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = 'offline-test-only';
    t.after(() => {
        if (original === undefined) delete process.env.DEEPSEEK_API_KEY;
        else process.env.DEEPSEEK_API_KEY = original;
    });
    // 只替换模型返回流，真实 Agent、提示词、事件订阅、逐会话日志和详情读取都参与验证。
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('离线测试禁止网络请求'); });
    const prototype: MutableModels = Object.getPrototypeOf(createModels());
    const prompts: string[] = [];
    let release: (() => void) | undefined;
    const respond: MutableModels['streamSimple'] = (model, context) => {
        const stream = createAssistantMessageEventStream();
        const id = prompts.length;
        prompts.push(JSON.stringify(context.messages));
        const finish = () => stream.push({
            type: 'done', reason: 'stop',
            message: {
                role: 'assistant', model: model.id, provider: model.provider, api: model.api, timestamp: Date.now(),
                content: [{ type: 'text', text: JSON.stringify({ solvable: false, answer: null, reasoning: 'mock-' + id }) }],
                stopReason: 'stop',
                usage: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 10,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            },
        });
        if (id === 0) release = finish;
        else finish();
        return stream;
    };
    t.mock.method(prototype, 'streamSimple', respond);
    const done: number[] = [];
    const scenario = { ...continuousScenarios[0]!, turns: continuousScenarios[0]!.turns.slice(0, 2) };
    const run = await runSpatialBenchmark({
        mode: 'live', model: 'deepseek-flash', timeoutMs: 5000, logRoot, concurrency: 2,
        standaloneCases: batch.slice(0, 2), continuousScenarios: [scenario],
        onStreamEvent(event) {
            if (event.type === 'task_done') {
                done.push(event.index);
                if (event.index === 4) release?.();
            }
        },
    });
    assert.deepEqual(done, [2, 3, 4, 1]);
    assert.ok(!prompts[1]!.includes('mock-0') && !prompts[2]!.includes('mock-1'));
    assert.match(prompts[3]!, /mock-2/);
    assert.equal(run.summary.totalTokens, 40);
    assert.deepEqual(run.results.map(r => r.taskIndex), [1, 2, 3, 4]);
    assert.deepEqual(loadRunResults(run.runDir).results.map(r => r.taskIndex), [1, 2, 3, 4]);
    assert.equal(new Set(run.results.map(r => r.callLogFile)).size, 3);
    for (const [i, result] of run.results.entries()) {
        const key = result.scenarioId ? `${result.scenarioId}#T${result.turnIndex}:${result.caseId}` : result.caseId;
        const trace = loadViewerAttemptDetail(run.runId, key, logRoot)?.trace;
        assert.equal(trace?.logFile, result.callLogFile);
        assert.match(JSON.stringify(trace?.steps), new RegExp('mock-' + i));
        const log = readFileSync(join(run.runDir, result.callLogFile!), 'utf8').trim().split('\n');
        assert.equal(JSON.parse(log.at(-1)!).stats.calls, result.scenarioId ? 2 : 1);
    }
});
