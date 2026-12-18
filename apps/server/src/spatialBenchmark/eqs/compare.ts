import type { loadRunResults } from '../report.js';
import type { GradedCaseResult } from '../types.js';

type Run = ReturnType<typeof loadRunResults>;

function key(r: GradedCaseResult) {
    return JSON.stringify([r.scenarioId, r.turnIndex, r.caseId]);
}

function measured(r: GradedCaseResult) {
    return r.usage.calls > 0 && !r.usage.failedCalls && r.usage.totalTokens > 0 &&
        !r.callRecords?.some(record => record.missingUsage);
}

function summarize(run: Run, paired: GradedCaseResult[]) {
    const { results, meta } = run;
    const sum = (get: (r: GradedCaseResult) => number) => paired.reduce((total, r) => total + get(r), 0);
    const durations = paired.map(r => r.usage.durationMs).sort((a, b) => a - b);
    return {
        run: meta.runId, assist: meta.assistId, representation: meta.representationId,
        hardValid: results.filter(r => r.hardValid).length,
        passed: results.filter(r => r.passed).length,
        usedEqs: results.filter(r => r.toolCalls.some(call => call.toolName.startsWith('eqs_'))).length,
        pairedUsage: paired.length ? {
            modelCalls: sum(r => r.usage.calls), toolCalls: sum(r => r.toolCalls.length),
            input: sum(r => r.usage.inputTokens), cacheRead: sum(r => r.usage.cacheReadTokens),
            output: sum(r => r.usage.outputTokens), reasoning: sum(r => r.usage.reasoningTokens),
            total: sum(r => r.usage.totalTokens), requestMs: Math.round(sum(r => r.usage.durationMs)),
            p95RequestMs: Math.round(durations[Math.ceil(durations.length * 0.95) - 1]!),
        } : null,
    };
}

export function compareRuns(left: Run, right: Run, allowSubset = false) {
    for (const field of ['mode', 'model', 'thinkingLevel', 'concurrency'] as const) {
        if (left.meta[field] !== right.meta[field]) throw new Error('对照参数不一致：' + field);
    }
    const a = new Map(left.results.map(row => [key(row), row]));
    const b = new Map(right.results.map(row => [key(row), row]));
    if (!b.size || (!allowSubset && a.size !== b.size) || a.size !== left.results.length || b.size !== right.results.length)
        throw new Error('对照组为空、题量不同或题目重复');
    const paired: string[] = [];
    const regressions: string[] = [];
    const improvements: string[] = [];
    const differentWorldBytes: string[] = [];
    const baselineRows: GradedCaseResult[] = [];
    for (const [id, candidate] of b) {
        const baseline = a.get(id);
        if (!baseline) throw new Error('基线缺少题目：' + candidate.caseId);
        baselineRows.push(baseline);
        if (baseline.worldStateBytes !== candidate.worldStateBytes) differentWorldBytes.push(candidate.caseId);
        if (baseline.expectSolvable !== candidate.expectSolvable ||
            baseline.groundTruthSummary !== candidate.groundTruthSummary) throw new Error('题目或判题基线不一致：' + baseline.caseId);
        if (baseline.passed && !candidate.passed) regressions.push(baseline.caseId);
        if (!baseline.passed && candidate.passed) improvements.push(baseline.caseId);
        if (left.meta.mode === 'live' && measured(baseline) && measured(candidate)) paired.push(id);
    }
    return {
        mode: left.meta.mode, model: left.meta.model, thinking: left.meta.thinkingLevel,
        total: b.size, excludedFromBase: a.size - b.size, differentWorldBytes,
        measuredPairs: paired.length, regressions, improvements,
        baseline: summarize({ ...left, results: baselineRows }, paired.map(id => a.get(id)!)),
        variant: summarize(right, paired.map(id => b.get(id)!)),
    };
}
