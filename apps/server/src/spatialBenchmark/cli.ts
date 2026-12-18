import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ThinkingLevel } from '@earendil-works/pi-agent-core';
import { examples } from './eqs/examples.js';
import { listAssistProfiles } from './assistProfiles.js';
import { prepareAuthoring } from './authoring.js';
import { continuousScenarios, standaloneCases } from './cases/index.js';
import { exportSceneSeedFromLog, mineBattleLogs } from './logMiner.js';
import { buildBenchmarkSummary, formatBenchmarkSummaryMarkdown, loadRunResults, writeBenchmarkRunReport } from './report.js';
import { getMapRepresentation, listMapRepresentations } from './representations.js';
import { defaultSpatialBenchmarkLogRoot, runSpatialBenchmark, validateConcurrency, DEFAULT_CONCURRENCY, MAX_CONCURRENCY } from './runner.js';
import type { DryRunMockStrategy } from './runner.js';
import { checkCatalogIds, verifyContinuousScenario, verifySpatialCase } from './verifier.js';

function readFlags(args: string[]): Record<string, string> {
    const flags: Record<string, string> = {};
    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];
        if (!token?.startsWith('--')) continue;
        const key = token.slice(2);
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
            flags[key] = 'true';
        } else {
            flags[key] = next;
            i += 1;
        }
    }
    return flags;
}

function defaultBattleLogsDir(): string {
    return fileURLToPath(new URL('../../../../logs', import.meta.url));
}

function logDirectories(explicitDir?: string): string[] {
    if (explicitDir) return [resolve(explicitDir)];
    const defaults = [defaultBattleLogsDir(), join(homedir(), 'Downloads', 'AIRPCombatLog')];
    const dirs = defaults.filter(dir => {
        if (existsSync(dir)) return true;
        console.warn(`目录不存在，已跳过：${dir}`);
        return false;
    });
    if (!dirs.length) throw new Error('未找到日志目录');
    return dirs;
}

function selectTargets(flags: Record<string, string>) {
    const suite = flags.suite ?? 'all';
    const caseFilter = flags.case;
    const scenarioFilter = flags.scenario;
    const categoryFilter = flags.category;

    if (suite === 'eqs') {
        if (caseFilter || scenarioFilter || categoryFilter) throw new Error('固定 EQS 独立题组不能再叠加筛选');
        const selectedCases = standaloneCases.filter(c => Object.hasOwn(examples, c.id.split('_')[0]!));
        return { selectedCases, selectedScenarios: [] };
    }

    let selectedCases = suite === 'continuous' ? [] : [...standaloneCases];
    let selectedScenarios = suite === 'standalone' ? [] : [...continuousScenarios];

    if (caseFilter) {
        selectedCases = standaloneCases.filter(c => c.id === caseFilter);
        selectedScenarios = [];
        if (selectedCases.length === 0) {
            throw new Error(`找不到单题 ID：${caseFilter}`);
        }
    }
    if (scenarioFilter) {
        selectedScenarios = continuousScenarios.filter(s => s.id === scenarioFilter);
        if (!caseFilter) selectedCases = [];
        if (selectedScenarios.length === 0) {
            throw new Error(`找不到连续剧本 ID：${scenarioFilter}`);
        }
    }
    if (categoryFilter) {
        selectedCases = selectedCases.filter(c => c.category === categoryFilter);
        if (!scenarioFilter) selectedScenarios = [];
        if (!selectedCases.length) throw new Error(`当前范围内没有分类为 ${categoryFilter} 的单题`);
    }

    return { selectedCases, selectedScenarios };
}

export async function main(argv: string[]): Promise<number> {
    const [command, ...rest] = argv;
    const flags = readFlags(rest);

    if (command === 'eqs-compare') {
        if (!flags.base || !flags.variant) throw new Error('请指定 --base 和 --variant 两个报告目录');
        const { compareRuns } = await import('./eqs/compare.js');
        const comparison = compareRuns(
            loadRunResults(resolve(flags.base)), loadRunResults(resolve(flags.variant)), flags.subset === 'true',
        );
        console.log(JSON.stringify(comparison, null, 2));
        return 0;
    }

    if (command === 'eqs') {
        const { runOffline } = await import('./eqs/offline.js');
        return runOffline(flags);
    }

    if (command === 'list') {
        console.log('=== 地图表征 (--repr) ===');
        for (const repr of listMapRepresentations()) {
            console.log(`  ${repr.id}\t${repr.description}`);
        }
        console.log('\n=== 辅助工具组 (--assist) ===');
        for (const assist of listAssistProfiles()) {
            console.log(`  ${assist.id}\t${assist.description}`);
        }
        console.log(`\n=== 独立单题 (${standaloneCases.length}) ===`);
        for (const c of standaloneCases) {
            console.log(`  ${c.id}\t[${c.category}/${c.subType}]\t${c.expectSolvable ? '有解' : '无解'}\t${c.title}`);
        }
        console.log(`\n=== 连续剧本 (${continuousScenarios.length}) ===`);
        for (const s of continuousScenarios) {
            console.log(`  ${s.id}\t(${s.turns.length} 轮)\t${s.title}`);
        }
        return 0;
    }

    if (command === 'validate') {
        const repr = getMapRepresentation(flags.repr ?? 'compact_world_state');
        const idErrors = checkCatalogIds(standaloneCases, continuousScenarios);
        for (const error of idErrors) console.error(error);
        let failed = idErrors.length;

        console.log(`校验独立单题（${standaloneCases.length} 道，表征=${repr.id}）...`);
        for (const c of standaloneCases) {
            const report = verifySpatialCase(c, repr);
            const tag = report.ok ? 'OK  ' : 'FAIL';
            const gt = report.groundTruth;
            const counts = gt && c.answerKind !== 'path' ? `合法 ${gt.legalCount} / 最优 ${gt.optimalCount} | ` : '';
            const result = gt ? `${gt.solvable ? '有解' : '无解'} | ${gt.summaryText}` : 'N/A';
            console.log(`  [${tag}] ${c.id} (${c.title}) -> ${counts}${result}`);
            for (const warn of report.warnings) console.log(`         WARN: ${warn}`);
            for (const err of report.errors) console.error(`         ERR:  ${err}`);
            if (!report.ok) failed += 1;
        }

        console.log(`\n校验连续剧本（${continuousScenarios.length} 条）...`);
        for (const s of continuousScenarios) {
            const report = verifyContinuousScenario(s, repr);
            const tag = report.ok ? 'OK  ' : 'FAIL';
            console.log(`  [${tag}] ${s.id} (${s.title}, ${s.turns.length} 轮)`);
            for (const turn of report.turns) {
                for (const warning of turn.warnings) console.log(`         WARN: ${warning}`);
                const tTag = turn.ok ? 'ok' : 'fail';
                console.log(`         T${turn.id}: [${tTag}] ${turn.groundTruth?.summaryText ?? ''}`);
            }
            for (const err of report.errors) console.error(`         ERR:  ${err}`);
            if (!report.ok) failed += 1;
        }

        if (failed > 0) {
            console.error(`\n验题失败：${failed} 项未通过`);
            return 1;
        }
        console.log('\n全部题库验题通过');
        return 0;
    }

    if (command === 'dry-run' || command === 'run') {
        const { selectedCases, selectedScenarios } = selectTargets(flags);
        const concurrency = validateConcurrency(flags.concurrency === undefined ? undefined : Number(flags.concurrency));
        const mode = command === 'dry-run' ? 'dry-run' : 'live';
        if (mode === 'live' && !process.env.DEEPSEEK_API_KEY) {
            console.error('缺少环境变量 DEEPSEEK_API_KEY（请检查 apps/server/.env）');
            return 2;
        }
        const mockStrategy = (flags.mock ?? 'optimal') as DryRunMockStrategy;
        const thinkingLevel = (flags.thinking ?? 'high') as ThinkingLevel;
        const output = await runSpatialBenchmark({
            mode,
            mockStrategy,
            concurrency,
            model: flags.model,
            thinkingLevel,
            representationId: flags.repr ?? 'compact_world_state',
            assistId: flags.assist ?? 'none',
            standaloneCases: selectedCases,
            continuousScenarios: selectedScenarios,
            logRoot: flags['log-dir'] ?? defaultSpatialBenchmarkLogRoot(),
            timeoutMs: flags['timeout-ms'] ? Number(flags['timeout-ms']) : undefined,
            onProgress: r => {
                const label = r.scenarioId ? `${r.scenarioId}#T${r.turnIndex}` : r.caseId;
                console.log(
                    `[${r.passed ? 'PASS' : 'FAIL'}] ${label} | valid=${r.hardValid} | tokens=${r.usage.totalTokens} | ${(r.usage.durationMs / 1000).toFixed(2)}s`,
                );
            },
        });
        console.log(`\nRun ID: ${output.runId}`);
        console.log(`报告目录: ${output.runDir}`);
        console.log(`并发上限: ${concurrency}，整批耗时: ${(output.summary.elapsedMs! / 1000).toFixed(2)}s`);
        console.log(
            `结果: Pass ${output.summary.passedCount}/${output.summary.totalTasks} (${(output.summary.passRate * 100).toFixed(1)}%), HardValid ${output.summary.hardValidCount}/${output.summary.totalTasks}`,
        );
        return 0;
    }

    if (command === 'report') {
        const runDir = flags.run;
        if (!runDir) throw new Error('缺少 --run <目录路径>');
        const absDir = resolve(runDir);
        const { meta, results } = loadRunResults(absDir);
        const summary = buildBenchmarkSummary(meta, results);
        writeBenchmarkRunReport(absDir, summary, results);
        console.log(formatBenchmarkSummaryMarkdown(summary, results));
        return 0;
    }

    if (command === 'mine-logs' || command === 'prepare') {
        const dirs = logDirectories(flags['log-dir']);
        const out = resolve(flags.out ?? join(defaultBattleLogsDir(), 'spatial-authoring'));
        const prepared = command === 'prepare' ? prepareAuthoring(dirs, out) : undefined;
        const list = prepared ?? mineBattleLogs(dirs, {
            minBytes: Number(flags['min-bytes'] ?? 0),
            limit: Number(flags.limit) || undefined,
        });
        const files = list.reduce((n, item) => n + item.source.paths.length, 0);
        const damaged = list.reduce((n, item) => n + item.malformedLines.length, 0);
        console.log(`扫描目录：${dirs.join('、')}，列出 ${files} 份日志，按内容去重后 ${list.length} 份，有快照 ${list.filter(item => item.worldStateCount).length} 份`);
        if (damaged) console.warn(`发现 ${damaged} 行损坏或格式未知，已标记原始行号。`);
        if (prepared) {
            const done = prepared.filter(item => item.status === '已完成').length;
            console.log(`筛查完成 ${done}/${list.length}，见 ${join(out, 'queue.tsv')}`);
        } else {
            for (const item of list) {
                console.log([
                    item.fileName,
                    `map?=${item.setupMapId ?? item.matchedMapId ?? 'unknown'}(${item.mapSize ?? '?'})`,
                    `snapshots=${item.snapshotLines.join(',') || '-'}`,
                    `path=${item.previewMovePathCalls} aoe=${item.queryAreaTargetsCalls} cmd=${item.issueCommandCalls} ops=${item.executeOperationsCalls}`,
                ].join(' | '));
            }
        }
        return 0;
    }

    if (command === 'export-snapshot') {
        const logFile = flags.log;
        if (!logFile) throw new Error('缺少 --log <日志文件路径>');
        const index = Number(flags.index ?? '0');
        const seed = exportSceneSeedFromLog(logFile, index, flags['fill-map']);
        if ('mapId' in seed.map) console.warn('已用现行地图补齐未知高度，仅用于改编。');
        const json = JSON.stringify(seed, null, 2) + '\n';
        if (flags.out) {
            writeFileSync(resolve(flags.out), json, 'utf8');
            console.log(`已导出 BattleSceneSeed 到 ${resolve(flags.out)}`);
        } else {
            console.log(json);
        }
        return 0;
    }

    console.log([
        '用法：benchmark:spatial <command> [options]',
        '  eqs [--case T01] [--brief] [--query <JSON>]   离线运行示例或自定义空间查询',
        '  eqs --case T01 --tactic <JSON>                展开并运行战术预设',
        '  eqs --check [--case T01]                      用真实搜索结果核对已配置题目',
        '  list                                          列出表征、工具组、单题与连续剧本',
        '  validate [--repr compact_world_state]         离线验题（可解性/自洽性/防泄露）',
        '  eqs-compare --base <目录> --variant <目录> [--subset]  对照报告，可按实验组取基线子集',
        '  dry-run [--mock optimal|null|invalid]         离线跑通完整判分与报告链路',
        '  run [--suite all|standalone|continuous|eqs]       调用 DeepSeek API 执行基准测试',
        '      [--case <id>] [--category <单题分类>] [--scenario <id>] [--model deepseek-chat] [--thinking high]',
        `      [--concurrency <1..${MAX_CONCURRENCY}>]               并发会话数，默认 ${DEFAULT_CONCURRENCY}，同一剧本逐轮执行`,
        '      [--repr compact_world_state|eqs_brief] [--assist none|engine_tools|eqs]',
        '  report --run <runDir>                         从已落盘的 results.jsonl 生成报告',
        '  prepare [--log-dir <dir>] [--out <dir>]       整理两处日志并刷新本地筛查进度',
        '  mine-logs [--log-dir <dir>] [--limit N] [--min-bytes N]  列出日志，默认不限量',
        '  export-snapshot --log <file> [--index 0] [--fill-map <id>] [--out <file>] 导出 BattleSceneSeed JSON',
    ].join('\n'));
    return command ? 1 : 0;
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(join(process.argv[1]))) {
    main(process.argv.slice(2)).then(
        code => process.exit(code),
        error => {
            console.error(error instanceof Error ? error.message : String(error));
            process.exit(1);
        },
    );
}
