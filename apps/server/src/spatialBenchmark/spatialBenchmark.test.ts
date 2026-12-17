import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { continuousScenarios, standaloneCases } from './cases/index.js';
import { makeUnit } from './cases/unitTemplates.js';
import { createPathCaseEvaluator, parseModelSpatialResponse } from './grader.js';
import { exportSceneSeedFromLog, mineBattleLogs } from './logMiner.js';
import { compactWorldStateRepresentation } from './representations.js';
import { extractThinkingBlocks, runSpatialBenchmark } from './runner.js';
import type { BenchmarkStreamEvent } from './runner.js';
import { computeReachableMap, replaySubmittedPath, simulateShove } from './spatialSolver.js';
import { verifyContinuousScenario, verifySpatialCase } from './verifier.js';
import { buildViewerCatalog, listViewerRuns, loadViewerAttemptDetail } from './viewerData.js';
import { buildBenchmarkWorld } from './worldBuilder.js';

test('困难地形（纯 extraMoveCost）视作安全，危险地表（hazardLabel/effect）在安全模式下被规避', () => {
    const world = buildBenchmarkWorld({
        map: { width: 7, height: 5 },
        surfaces: [
            {
                name: '烈火',
                description: '燃烧火海',
                visual: { color: '#ef4444', opacity: 0.5 },
                hazardLabel: '火焰伤害',
                effect: { 伤害: '1d6 火焰' },
                cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }],
            },
            {
                name: '泥泞',
                description: '仅额外耗 1 MOVE',
                visual: { color: '#854d0e', opacity: 0.4 },
                extraMoveCost: 1,
                cells: [{ x: 2, y: 1 }, { x: 3, y: 1 }],
            },
        ],
        units: [
            makeUnit({ id: 'u1', name: '探路者', teamId: 'player', pos: { x: 1, y: 2 }, move: 10, maxMove: 10 }),
        ],
        battleState: { round: 1, turnOrder: ['u1'], turnIndex: 0 },
    });

    const u1 = world.units[0]!;
    const safeReachable = computeReachableMap(world, u1, { avoidDangerous: true, avoidOpportunityAttacks: true });
    // 烈火格不可达，泥泞格可达且额外加耗
    assert.equal(safeReachable.has('2,2'), false);
    assert.equal(safeReachable.has('2,1'), true);
    assert.equal(safeReachable.get('2,1')?.moveCost, 2); // 第 1 次斜步(1) + 泥泞额外(1)

    // 路径重放校验：踩泥泞在安全模式下合法，踩烈火非法
    const mudPath = replaySubmittedPath(world, u1, [
        { x: 1, y: 2 },
        { x: 2, y: 1 },
        { x: 3, y: 1 },
        { x: 4, y: 2 },
    ], { avoidDangerous: true, avoidOpportunityAttacks: true });
    assert.equal(mudPath.legal, true);
    assert.deepEqual(mudPath.dangerousHazards, []);
    assert.equal(mudPath.moveCost, 6); // diag1(1)+mud(1) + ortho(1)+mud(1) + diag2(2) = 6

    const firePath = replaySubmittedPath(world, u1, [
        { x: 1, y: 2 },
        { x: 2, y: 2 },
    ], { avoidDangerous: true, avoidOpportunityAttacks: true });
    assert.equal(firePath.legal, false);
    assert.deepEqual(firePath.dangerousHazards, ['烈火']);
});

test('路径重放严格校验 1-2-1 接续斜步、禁切角与借机触发', () => {
    const world = buildBenchmarkWorld({
        map: { width: 6, height: 6 },
        props: [
            { name: '石柱A', description: '阻挡', gridPosition: { x: 2, y: 1 }, blocksMovement: true },
            { name: '石柱B', description: '阻挡', gridPosition: { x: 1, y: 2 }, blocksMovement: true },
        ],
        units: [
            makeUnit({ id: 'hero', name: '英雄', teamId: 'player', pos: { x: 1, y: 1 }, move: 6, maxMove: 6 }),
            makeUnit({ id: 'enemy', name: '守卫', teamId: 'enemy', pos: { x: 0, y: 1 }, move: 6 }),
        ],
        battleState: {
            round: 1,
            turnOrder: ['hero', 'enemy'],
            turnIndex: 0,
            turnDiagonalSteps: { hero: 1 }, // 本回合已走过 1 次斜步，下次斜步应耗 2
        },
    });
    const hero = world.units[0]!;

    // 两个正交相邻格 (2,1) 与 (1,2) 均被阻挡，斜穿 (1,1)->(2,2) 违反禁切角
    const cutCorner = replaySubmittedPath(world, hero, [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
    assert.equal(cutCorner.legal, false);
    assert.ok(cutCorner.illegalReasons.some(r => r.includes('禁切角')));

    // 离开守卫 (0,1) 威胁区到 (2,0) 触发借机且接续斜步消耗 2
    const leaveOA = replaySubmittedPath(world, hero, [{ x: 1, y: 1 }, { x: 2, y: 0 }], {
        avoidOpportunityAttacks: false,
    });
    assert.equal(leaveOA.legal, true);
    assert.equal(leaveOA.moveCost, 2);
    assert.deepEqual(leaveOA.opportunityAttackers, ['enemy']);
});

test('响应解析与 0/1 判分器：最优命中=通过、合法非最优=不通过但 hardValid=true、过程事实防蒙中', () => {
    const parsedPoint = parseModelSpatialResponse(
        '先计算距离...\n```json\n{"solvable": true, "answer": {"x": 3, "y": 4}, "reasoning": "ok", "claims": {"moveCost": 2}}\n```',
        'point',
    );
    assert.equal(parsedPoint.ok, true);
    if (parsedPoint.ok) {
        assert.deepEqual(parsedPoint.response.answer, { x: 3, y: 4 });
        assert.equal(parsedPoint.response.claims?.moveCost, 2);
    }

    const badNull = parseModelSpatialResponse('```json\n{"solvable": true, "answer": null, "reasoning": ""}\n```', 'point');
    assert.equal(badNull.ok, false);

    // 路径题：合法但非最优路径 hardValid=true, passed=false；并能抓出错误的 moveCost 汇报
    const world = buildBenchmarkWorld({
        map: { width: 6, height: 6 },
        units: [makeUnit({ id: 'u1', name: '测试', teamId: 'player', pos: { x: 1, y: 1 }, move: 6, maxMove: 6 })],
        battleState: { round: 1, turnOrder: ['u1'], turnIndex: 0 },
    });
    const evaluator = createPathCaseEvaluator({
        actorId: 'u1',
        goalPredicate: (_w, c) => c.x === 3 && c.y === 1,
        goalDescription: '(3,1)',
        avoidDangerous: true,
        avoidOpportunityAttacks: true,
        requiredClaims: ['moveCost', 'remainingMove'],
    });
    const gt = evaluator.solve(world);
    assert.equal(gt.solvable, true);

    // 绕远路（消耗 3 而非最短 2），且谎报 moveCost=2
    const subopt = evaluator.evaluate(
        world,
        {
            solvable: true,
            answer: { steps: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }] },
            reasoning: '绕了一步斜走',
            claims: { moveCost: 2, remainingMove: 3 },
        },
        gt,
    );
    assert.equal(subopt.hardValid, true);
    assert.equal(subopt.optimalHit, false);
    assert.equal(subopt.passed, false);
    assert.equal(subopt.claimAccuracy, 0.5); // remainingMove 对(3)，moveCost 错(实际 3 报 2)
});

test('全量题库验题器：独立单题与连续剧本全部验题通过', () => {
    assert.ok(standaloneCases.length >= 12);
    assert.ok(continuousScenarios.length >= 2);

    for (const c of standaloneCases) {
        const report = verifySpatialCase(c, compactWorldStateRepresentation);
        assert.equal(report.ok, true, `单题 ${c.id} 验题失败：${report.errors.join('；')}`);
    }

    for (const s of continuousScenarios) {
        const report = verifyContinuousScenario(s, compactWorldStateRepresentation);
        assert.equal(report.ok, true, `连续剧本 ${s.id} 验题失败：${report.errors.join('；')}`);
        assert.equal(report.turns.length, s.turns.length);
    }
});

test('离线 dry-run 端到端闭环：optimal 全通过、null 仅无解题通过、invalid 全失败并生成衰减报告', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'spatial-bench-test-'));
    try {
        const optimalRun = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'optimal',
            standaloneCases,
            continuousScenarios,
            logRoot: tempRoot,
        });
        assert.equal(optimalRun.summary.totalTasks, standaloneCases.length + continuousScenarios.flatMap(s => s.turns).length);
        assert.equal(optimalRun.summary.passedCount, optimalRun.summary.totalTasks);
        assert.equal(optimalRun.summary.hardValidCount, optimalRun.summary.totalTasks);
        const turnIndices = new Set(continuousScenarios.flatMap(s => s.turns.map(t => t.turnIndex)));
        assert.equal(optimalRun.summary.continuousDecayByTurn.length, turnIndices.size);
        assert.equal(optimalRun.summary.avgClaimAccuracy, 1);
        const stress = optimalRun.summary.byCategory.find(b => b.category === 'stress_test');
        assert.equal(stress?.total, 5);
        assert.equal(optimalRun.summary.spatialTotal, optimalRun.summary.totalTasks - stress!.total);
        assert.equal(optimalRun.summary.spatialPassed, optimalRun.summary.spatialTotal);
        assert.equal(optimalRun.summary.byCategory.reduce((n, b) => n + b.total, 0), optimalRun.summary.totalTasks);
        assert.ok(optimalRun.results.every(r => (r.worldStateBytes ?? 0) > 0));
        assert.ok(existsSync(join(optimalRun.runDir, 'summary.json')));
        assert.ok(existsSync(join(optimalRun.runDir, 'summary.md')));
        assert.ok(existsSync(join(optimalRun.runDir, 'results.jsonl')));
        const md = readFileSync(join(optimalRun.runDir, 'summary.md'), 'utf8');
        assert.ok(md.includes('连续剧本按轮次衰减'));

        const nullRun = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'null',
            standaloneCases,
            continuousScenarios,
            logRoot: tempRoot,
        });
        assert.equal(nullRun.summary.passedCount, nullRun.summary.unsolvableTotal);
        assert.equal(nullRun.summary.solvableFalseNegative, nullRun.summary.solvableTotal);

        const invalidRun = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'invalid',
            standaloneCases,
            continuousScenarios,
            logRoot: tempRoot,
        });
        assert.equal(invalidRun.summary.passedCount, 0);
        assert.equal(invalidRun.summary.unsolvableFalsePositive, invalidRun.summary.unsolvableTotal);
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('日志捞题器可扫描真实格式 JSONL 并导出可构建 World 的 BattleSceneSeed', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'spatial-log-miner-'));
    try {
        const world = buildBenchmarkWorld(standaloneCases[0]!.scene);
        const stateText = compactWorldStateRepresentation.render(world, {});
        const logPath = join(tempDir, 'ai-sample.jsonl');
        const lines = [
            JSON.stringify({ type: 'session_start', schemaVersion: 2 }),
            JSON.stringify({
                type: 'tool_result',
                toolName: 'get_world_state',
                result: { content: [{ type: 'text', text: stateText }] },
            }),
            JSON.stringify({
                type: 'tool_call',
                toolName: 'preview_move_path',
                args: { unitId: 'hero_1', x: 6, y: 4 },
            }),
            JSON.stringify({
                type: 'tool_call',
                toolName: 'query_area_targets',
                args: { actorId: 'hero_1', targets: [{ x: 4, y: 4 }] },
            }),
        ];
        writeFileSync(logPath, lines.join('\n') + '\n', 'utf8');

        const mined = mineBattleLogs(tempDir, { minBytes: 1 });
        assert.equal(mined.length, 1);
        assert.equal(mined[0]!.previewMovePathCalls, 1);
        assert.equal(mined[0]!.queryAreaTargetsCalls, 1);

        const exported = exportSceneSeedFromLog(logPath, 0);
        const rebuilt = buildBenchmarkWorld(exported);
        assert.equal(rebuilt.battleMap.width, world.battleMap.width);
        assert.equal(rebuilt.units.length, world.units.length);
    } finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
});

test('extractThinkingBlocks 提取原生思考链块并忽略空白与正文块', () => {
    const extracted = extractThinkingBlocks({
        content: [
            { type: 'thinking', thinking: '先核对 (12,21) 到 (12,25) 的 1-2-1 消耗' },
            { type: 'thinking', thinking: '   ' },
            { type: 'text', text: '{"solvable": true}' },
            { type: 'thinking', thinking: '再检查 60 度锥形是否误伤友军' },
        ],
    });
    assert.deepEqual(extracted, [
        '先核对 (12,21) 到 (12,25) 的 1-2-1 消耗',
        '再检查 60 度锥形是否误伤友军',
    ]);
});

test('viewerData 正确汇总题库棋盘、历史跑测索引与按需思考链详情', async () => {
    const catalog = buildViewerCatalog();
    assert.equal(catalog.tasks.length, standaloneCases.length + continuousScenarios.flatMap(s => s.turns).length);
    assert.equal(catalog.scenarios.length, continuousScenarios.length);
    const cavernTask = catalog.tasks.find(t => t.caseId === 'A01_cavern_mind_blast_pair');
    assert.ok(cavernTask);
    assert.equal(cavernTask.board.mapId, 'torchlit-cavern-crossing');
    assert.ok(cavernTask.board.mapImage?.includes('torchlit-cavern-crossing'));
    assert.ok((cavernTask.groundTruth.visual?.optimalPairs?.length ?? 0) > 0);

    const tempRoot = mkdtempSync(join(tmpdir(), 'spatial-viewer-data-'));
    try {
        const run1 = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'optimal',
            standaloneCases: standaloneCases.slice(0, 2),
            continuousScenarios: [],
            logRoot: tempRoot,
        });
        const run2 = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'invalid',
            standaloneCases: standaloneCases.slice(0, 2),
            continuousScenarios: [],
            logRoot: tempRoot,
        });

        const runsPayload = listViewerRuns(tempRoot);
        assert.equal(runsPayload.runs.length, 2);
        const firstTaskKey = standaloneCases[0]!.id;
        assert.equal(runsPayload.attemptsByTaskKey[firstTaskKey]?.length, 2);

        const detail1 = loadViewerAttemptDetail(run1.runId, firstTaskKey, tempRoot);
        const detail2 = loadViewerAttemptDetail(run2.runId, firstTaskKey, tempRoot);
        assert.equal(detail1?.passed, true);
        assert.equal(detail2?.passed, false);
        assert.deepEqual(detail1?.thinking, []);
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('simulateShove 推落高差 >= 2 时不撞停，延续剩余强制位移直至撞击对岸高壁', () => {
    const world = buildBenchmarkWorld({
        map: {
            width: 6,
            height: 3,
            elevations: [
                { x: 0, y: 1, height: 2 },
                { x: 1, y: 1, height: 2 },
                { x: 4, y: 1, height: 2 },
            ],
        },
        units: [
            makeUnit({ id: 'pusher', name: '推手', teamId: 'player', pos: { x: 0, y: 1 }, move: 4 }),
            makeUnit({ id: 'target', name: '目标', teamId: 'enemy', pos: { x: 1, y: 1 }, move: 4 }),
        ],
        battleState: { round: 1, turnOrder: ['pusher', 'target'], turnIndex: 0 },
    });
    const result = simulateShove(world, 'pusher', { x: 0, y: 1 }, { x: 1, y: 1 }, 4, 'target');
    assert.equal(result.validStart, true);
    assert.equal(result.cliffFall, true);
    assert.equal(result.fallDropHeight, 2);
    assert.equal(result.wallCollision, true);
    assert.deepEqual(result.endPos, { x: 3, y: 1 });
});

test('runSpatialBenchmark 通过 onStreamEvent 实时推送思考与任务事件并支持 AbortSignal 中止', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'spatial-stream-'));
    try {
        const events: BenchmarkStreamEvent[] = [];
        const controller = new AbortController();
        const output = await runSpatialBenchmark({
            mode: 'dry-run',
            mockStrategy: 'optimal',
            standaloneCases: standaloneCases.slice(0, 3),
            continuousScenarios: [],
            logRoot: tempRoot,
            signal: controller.signal,
            onStreamEvent: ev => {
                events.push(ev);
                if (ev.type === 'task_done' && ev.index === 1) {
                    controller.abort();
                }
            },
        });
        assert.equal(output.aborted, true);
        assert.equal(output.results.length, 1);
        assert.ok(events.some(e => e.type === 'run_start' && e.totalTasks === 3));
        assert.ok(events.some(e => e.type === 'task_start' && e.index === 1));
        assert.ok(events.some(e => e.type === 'thinking_delta' && e.delta.length > 0));
        assert.ok(events.some(e => e.type === 'text_delta' && e.delta.length > 0));
        assert.ok(events.some(e => e.type === 'task_done' && e.index === 1));
        assert.ok(events.some(e => e.type === 'run_done' && e.aborted === true));
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
    }
});
