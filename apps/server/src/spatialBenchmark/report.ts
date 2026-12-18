import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    BenchmarkRunSummary,
    CategoryStatsBucket,
    GradedCaseResult,
    ProblemCategory,
    TurnDecayBucket,
} from './types.js';

export interface RunMetaInfo {
    concurrency?: number;
    elapsedMs?: number;
    runId: string;
    createdAt: string;
    mode: 'dry-run' | 'live';
    model: string;
    thinkingLevel: string;
    representationId: string;
    assistId: string;
}

function ratio(numerator: number, denominator: number): number {
    return denominator > 0 ? numerator / denominator : 0;
}

function pct(value: number): string {
    return `${(value * 100).toFixed(1)}%`;
}

export function buildBenchmarkSummary(
    meta: RunMetaInfo,
    results: readonly GradedCaseResult[],
): BenchmarkRunSummary {
    const totalTasks = results.length;
    const parseOkCount = results.filter(r => r.parseOk).length;
    const passedCount = results.filter(r => r.passed).length;
    const hardValidCount = results.filter(r => r.hardValid).length;

    const solvable = results.filter(r => r.expectSolvable);
    const unsolvable = results.filter(r => !r.expectSolvable);
    const solvablePassed = solvable.filter(r => r.passed).length;
    const solvableHardValid = solvable.filter(r => r.hardValid).length;
    const solvableFalseNegative = solvable.filter(r => r.parseOk && r.parsedResponse?.solvable === false).length;
    const unsolvablePassed = unsolvable.filter(r => r.passed).length;
    const unsolvableFalsePositive = unsolvable.filter(r => r.parseOk && r.parsedResponse?.solvable === true).length;

    const claimValues = results
        .map(r => r.claimAccuracy)
        .filter((v): v is number => v !== null);
    const avgClaimAccuracy = claimValues.length > 0
        ? claimValues.reduce((sum, v) => sum + v, 0) / claimValues.length
        : null;

    const totalTokens = results.reduce((sum, r) => sum + r.usage.totalTokens, 0);
    const totalInputTokens = results.reduce((sum, r) => sum + r.usage.inputTokens, 0);
    const totalOutputTokens = results.reduce((sum, r) => sum + r.usage.outputTokens, 0);
    const totalReasoningTokens = results.reduce((sum, r) => sum + r.usage.reasoningTokens, 0);
    const totalDurationMs = results.reduce((sum, r) => sum + r.usage.durationMs, 0);

    // 按题型分组统计
    const categoryOrder: ProblemCategory[] = [
        'path',
        'positioning',
        'aoe',
        'tactical_control',
        'multi_constraint',
        'macro_placement',
        'reading',
        'distribution',
        'connectivity',
        'coordination',
        'mobility',
        'diagnostic',
        'scale_control',
        'stress_test',
    ];
    const byCategory: CategoryStatsBucket[] = [];
    for (const category of categoryOrder) {
        const subset = results.filter(r => r.category === category);
        if (subset.length === 0) continue;
        const passed = subset.filter(r => r.passed).length;
        const hardValid = subset.filter(r => r.hardValid).length;
        const tokens = subset.reduce((s, r) => s + r.usage.totalTokens, 0);
        const dur = subset.reduce((s, r) => s + r.usage.durationMs, 0);
        byCategory.push({
            category,
            total: subset.length,
            passed,
            hardValid,
            passRate: ratio(passed, subset.length),
            hardValidRate: ratio(hardValid, subset.length),
            avgTokens: tokens / subset.length,
            avgDurationMs: dur / subset.length,
        });
    }

    // 连续多轮衰减曲线（按 turnIndex 聚合）
    const continuousResults = results.filter(r => r.kind === 'continuous_turn' && r.turnIndex !== undefined);
    const turnIndices = [...new Set(continuousResults.map(r => r.turnIndex!))].sort((a, b) => a - b);
    const continuousDecayByTurn: TurnDecayBucket[] = turnIndices.map(turnIndex => {
        const subset = continuousResults.filter(r => r.turnIndex === turnIndex);
        const passed = subset.filter(r => r.passed).length;
        const hardValid = subset.filter(r => r.hardValid).length;
        return {
            turnIndex,
            total: subset.length,
            passed,
            hardValid,
            passRate: ratio(passed, subset.length),
            hardValidRate: ratio(hardValid, subset.length),
            avgContextBytes: subset.reduce((s, r) => s + r.contextBytes, 0) / subset.length,
            avgInputTokens: subset.reduce((s, r) => s + r.usage.inputTokens, 0) / subset.length,
            avgDurationMs: subset.reduce((s, r) => s + r.usage.durationMs, 0) / subset.length,
        };
    });

    return {
        ...meta,
        totalTasks,
        parseOkCount,
        passedCount,
        hardValidCount,
        passRate: ratio(passedCount, totalTasks),
        hardValidRate: ratio(hardValidCount, totalTasks),
        solvableTotal: solvable.length,
        solvablePassed,
        solvableHardValid,
        solvableFalseNegative,
        unsolvableTotal: unsolvable.length,
        unsolvablePassed,
        unsolvableFalsePositive,
        avgClaimAccuracy,
        totalTokens,
        totalInputTokens,
        totalOutputTokens,
        totalReasoningTokens,
        totalDurationMs,
        avgDurationMs: ratio(totalDurationMs, totalTasks),
        spatialPassed: results.filter(r => r.category !== 'stress_test' && r.passed).length,
        spatialTotal: results.filter(r => r.category !== 'stress_test').length,
        byCategory,
        continuousDecayByTurn,
    };
}

export function formatBenchmarkSummaryMarkdown(
    summary: BenchmarkRunSummary,
    results: readonly GradedCaseResult[],
): string {
    const lines: string[] = [
        `# 空间理解 Benchmark 报告 (${summary.runId})`,
        '',
        `- 模式：\`${summary.mode}\` | 模型：\`${summary.model}\` | 思考深度：\`${summary.thinkingLevel}\``,
        `- 地图表征：\`${summary.representationId}\` | 工具辅助：\`${summary.assistId}\``,
        `- 总题数（含连续轮次）：**${summary.totalTasks}** | JSON 解析成功：**${summary.parseOkCount}/${summary.totalTasks}**`,
        '',
        '## 总览指标（0/1 最优命中制）',
        '',
        '| 指标 | 数值 |',
        '| --- | --- |',
        `| 最优命中率 (Pass) | **${summary.passedCount}/${summary.totalTasks} (${pct(summary.passRate)})** |`,
        `| 硬约束合法率 (Hard Valid) | ${summary.hardValidCount}/${summary.totalTasks} (${pct(summary.hardValidRate)}) |`,
        `| 有解题命中 / 合法 / 误拒答 | ${summary.solvablePassed}/${summary.solvableTotal} / ${summary.solvableHardValid}/${summary.solvableTotal} / ${summary.solvableFalseNegative} |`,
        `| 无解题正确拒答 / 硬编坐标 | ${summary.unsolvablePassed}/${summary.unsolvableTotal} / ${summary.unsolvableFalsePositive} |`,
        `| 过程事实核验一致率 | ${summary.avgClaimAccuracy === null ? 'N/A' : pct(summary.avgClaimAccuracy)} |`,
        `| 总 Token（输入 / 输出 / 推理） | ${summary.totalTokens}（${summary.totalInputTokens} / ${summary.totalOutputTokens} / ${summary.totalReasoningTokens}） |`,
        `| 累计请求耗时 / 题均请求耗时 | ${(summary.totalDurationMs / 1000).toFixed(2)}s / ${(summary.avgDurationMs / 1000).toFixed(2)}s |`,
    ];

    if (summary.concurrency !== undefined) lines.push(`| 并发上限 | ${summary.concurrency} |`);
    if (summary.elapsedMs !== undefined) lines.push(`| 整批实际耗时 | ${(summary.elapsedMs / 1000).toFixed(2)}s |`);
    if (summary.spatialTotal > 0) {
        lines.push(`| 空间题命中率（不含综合压力测试） | ${summary.spatialPassed}/${summary.spatialTotal} (${pct(summary.spatialPassed / summary.spatialTotal)}) |`);
    }
    if (summary.byCategory.length > 0) {
        lines.push('', '## 分题型统计', '', '| 题型 | 题数 | 最优命中率 | 硬约束合法率 | 均 Token | 均耗时 (s) |', '| --- | ---: | ---: | ---: | ---: | ---: |');
        for (const bucket of summary.byCategory) {
            lines.push(
                `| ${bucket.category} | ${bucket.total} | ${bucket.passed}/${bucket.total} (${pct(bucket.passRate)}) | ${bucket.hardValid}/${bucket.total} (${pct(bucket.hardValidRate)}) | ${Math.round(bucket.avgTokens)} | ${(bucket.avgDurationMs / 1000).toFixed(2)} |`,
            );
        }
    }

    if (summary.continuousDecayByTurn.length > 0) {
        lines.push('', '## 连续剧本按轮次衰减', '', '| 轮次 | 样本数 | 最优命中率 | 合法率 | 均上下文 (KB) | 均输入 Token | 均耗时 (s) |', '| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
        for (const t of summary.continuousDecayByTurn) {
            lines.push(
                `| Turn ${t.turnIndex} | ${t.total} | ${t.passed}/${t.total} (${pct(t.passRate)}) | ${t.hardValid}/${t.total} (${pct(t.hardValidRate)}) | ${(t.avgContextBytes / 1024).toFixed(1)} | ${Math.round(t.avgInputTokens)} | ${(t.avgDurationMs / 1000).toFixed(2)} |`,
            );
        }
    }

    lines.push('', '## 逐题明细', '', '| ID | 类型 | 结论 | 合法 | 事实核验 | 战场字节 | 上下文字节 | Token | 耗时 (s) | 说明 |', '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');
    for (const r of results) {
        const idLabel = r.scenarioId ? `${r.scenarioId}#T${r.turnIndex} (${r.caseId})` : r.caseId;
        const status = r.passed ? 'PASS' : 'FAIL';
        const valid = r.hardValid ? 'YES' : 'NO';
        const claimStr = r.claimAccuracy === null ? '-' : pct(r.claimAccuracy);
        const note = r.passed
            ? r.groundTruthSummary
            : (r.reasons[0] ?? '未命中');
        lines.push(
            `| ${idLabel} | ${r.category}/${r.subType} | ${status} | ${valid} | ${claimStr} | ${r.worldStateBytes ?? '-'} | ${r.contextBytes} | ${r.usage.totalTokens} | ${(r.usage.durationMs / 1000).toFixed(2)} | ${note.replaceAll('|', '\\|')} |`,
        );
    }

    return lines.join('\n') + '\n';
}

export function writeBenchmarkRunReport(
    runDir: string,
    summary: BenchmarkRunSummary,
    results: readonly GradedCaseResult[],
): void {
    writeFileSync(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
    writeFileSync(join(runDir, 'summary.md'), formatBenchmarkSummaryMarkdown(summary, results), 'utf8');
}

export function loadRunResults(runDir: string): { meta: RunMetaInfo; results: GradedCaseResult[] } {
    const meta = JSON.parse(readFileSync(join(runDir, 'run-meta.json'), 'utf8')) as RunMetaInfo;
    const raw = readFileSync(join(runDir, 'results.jsonl'), 'utf8').trim();
    const results = raw
        ? raw.split('\n').filter(Boolean).map(line => JSON.parse(line) as GradedCaseResult)
        : [];
    results.sort((a, b) => (a.taskIndex ?? 0) - (b.taskIndex ?? 0));
    return { meta, results };
}
