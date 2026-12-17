import { findUnit } from '../Battle/World/World.js';
import type { World } from '../Battle/World/World.js';
import { buildInvalidMockResponse, buildOptimalMockResponse, parseModelSpatialResponse } from './grader.js';
import { compactWorldStateRepresentation } from './representations.js';
import type {
    ContinuousScenario,
    GroundTruthSummary,
    MapRepresentation,
    SpatialCase,
    SpatialTaskSpec,
} from './types.js';
import { applyWorldDelta, buildBenchmarkWorld } from './worldBuilder.js';

export interface TaskVerificationReport {
    id: string;
    title: string;
    ok: boolean;
    errors: string[];
    warnings: string[];
    groundTruth?: GroundTruthSummary;
    renderedBytes?: number;
}

export interface ScenarioVerificationReport {
    scenarioId: string;
    title: string;
    ok: boolean;
    errors: string[];
    turns: TaskVerificationReport[];
}

export function checkCatalogIds(cases: readonly SpatialCase[], scenarios: readonly ContinuousScenario[]): string[] {
    const seen = new Set<string>();
    const errors: string[] = [];
    for (const { id } of [...cases, ...scenarios, ...scenarios.flatMap(s => s.turns.map(t => t.task))]) {
        if (!id.trim() || seen.has(id)) errors.push(`题目或剧本 ID 为空或重复：${id}`);
        seen.add(id);
    }
    return errors;
}

function verifyTaskOnWorld(
    world: World,
    task: SpatialTaskSpec,
    representation: MapRepresentation,
    viewerTeamId?: string,
    padding?: number,
): TaskVerificationReport {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (task.actorId) {
        try {
            findUnit(world, task.actorId);
        } catch {
            errors.push(`actorId 不存在：${task.actorId}`);
        }
    }

    let renderedBytes = 0;
    try {
        const rendered = representation.render(world, { viewerTeamId, padding });
        renderedBytes = Buffer.byteLength(rendered, 'utf8');
        if (viewerTeamId !== undefined && rendered.includes('"hiddenRules"')) {
            errors.push('阵营视图状态发包中泄露了 hiddenRules');
        }
    } catch (error) {
        errors.push(`渲染世界状态失败：${error instanceof Error ? error.message : String(error)}`);
    }

    if (errors.length > 0) {
        return { id: task.id, title: task.title, ok: false, errors, warnings, renderedBytes };
    }

    let groundTruth: GroundTruthSummary;
    try {
        groundTruth = task.evaluator.solve(world);
    } catch (error) {
        errors.push(`求解器执行异常：${error instanceof Error ? error.message : String(error)}`);
        return { id: task.id, title: task.title, ok: false, errors, warnings, renderedBytes };
    }

    if (groundTruth.solvable !== task.expectSolvable) {
        errors.push(
            `可解性与预期不符：预期 expectSolvable=${task.expectSolvable}，引擎求解结果 solvable=${groundTruth.solvable}（${groundTruth.summaryText}）`,
        );
    }

    const { legalCount, optimalCount, solvable } = groundTruth;
    if (![legalCount, optimalCount].every(n => Number.isSafeInteger(n) && n >= 0)
        || optimalCount > legalCount || (optimalCount > 0) !== solvable || (legalCount > 0) !== solvable) {
        errors.push(`解集数量与可解性冲突：合法 ${legalCount}，最优 ${optimalCount}，有解 ${solvable}`);
    }

    // 自洽检查 1：标准最优样本必须 100% 通过自身判分器
    const oracleResponse = buildOptimalMockResponse(groundTruth);
    const parsed = parseModelSpatialResponse(JSON.stringify(oracleResponse), task.answerKind);
    if (!parsed.ok) {
        errors.push(`标准答案不符合 ${task.answerKind} 格式：${parsed.error}`);
        return { id: task.id, title: task.title, ok: false, errors, warnings, groundTruth, renderedBytes };
    }
    const oracleGrade = task.evaluator.evaluate(world, parsed.response, groundTruth);
    if (!oracleGrade.passed || !oracleGrade.hardValid || !oracleGrade.optimalHit) {
        errors.push(`标准最优解样本未通过自身判分器：${oracleGrade.reasons.join('；')}`);
    }
    if (oracleGrade.claimAccuracy !== null && oracleGrade.claimAccuracy < 1) {
        errors.push(`标准最优解样本的 claims 核验未达到 100%（${oracleGrade.claimAccuracy}）`);
    }

    const invalidGrade = task.evaluator.evaluate(world, buildInvalidMockResponse(task.answerKind), groundTruth);
    if (invalidGrade.passed || invalidGrade.hardValid || invalidGrade.optimalHit) {
        errors.push('越界答案未被判为非法');
    }

    // 自洽检查 2：有解题提交 null 必须判 0 分
    if (groundTruth.solvable) {
        for (const field of task.requiredClaims ?? []) {
            if (!oracleGrade.claimChecks.some(check => check.field === field)) errors.push(`要求核验的事实未参与判分：${field}`);
        }
        const nullGrade = task.evaluator.evaluate(
            world,
            { solvable: false, answer: null, reasoning: 'verify-null' },
            groundTruth,
        );
        if (nullGrade.passed || nullGrade.hardValid) {
            errors.push('有解题对 null 拒答未判为失败');
        }
        if (groundTruth.legalCount > 0 && groundTruth.optimalCount === groundTruth.legalCount && groundTruth.legalCount > 4) {
            warnings.push(`全部 ${groundTruth.legalCount} 个合法解均为最优解（并列较多，可按需收紧条件）`);
        }
    }

    return {
        id: task.id,
        title: task.title,
        ok: errors.length === 0,
        errors,
        warnings,
        groundTruth,
        renderedBytes,
    };
}

/** 验题器：离线校验单道题的地图构建、可解性真值、最优样本自洽性与防剧透。 */
export function verifySpatialCase(
    caseItem: SpatialCase,
    representation: MapRepresentation = compactWorldStateRepresentation,
): TaskVerificationReport {
    let world: World;
    try {
        world = buildBenchmarkWorld(caseItem.scene);
    } catch (error) {
        return {
            id: caseItem.id,
            title: caseItem.title,
            ok: false,
            errors: [`构建战场 World 失败：${error instanceof Error ? error.message : String(error)}`],
            warnings: [],
        };
    }
    return verifyTaskOnWorld(
        world,
        caseItem,
        representation,
        caseItem.scene.viewerTeamId,
        caseItem.scene.heightPadding,
    );
}

/** 验题器：离线校验连续剧本的逐轮脚本推进与每轮可解性真值。 */
export function verifyContinuousScenario(
    scenario: ContinuousScenario,
    representation: MapRepresentation = compactWorldStateRepresentation,
): ScenarioVerificationReport {
    const errors: string[] = [];
    const turns: TaskVerificationReport[] = [];

    let world: World;
    try {
        world = buildBenchmarkWorld(scenario.initialScene);
    } catch (error) {
        return {
            scenarioId: scenario.id,
            title: scenario.title,
            ok: false,
            errors: [`构建初始 World 失败：${error instanceof Error ? error.message : String(error)}`],
            turns: [],
        };
    }

    if (!scenario.turns.length) errors.push('连续剧本缺少题目');
    const seenTurns = new Set<number>();
    for (const turn of scenario.turns) {
        if (seenTurns.has(turn.turnIndex)) {
            errors.push(`重复的轮次编号 turnIndex=${turn.turnIndex}`);
            continue;
        }
        seenTurns.add(turn.turnIndex);

        if (turn.deltaBeforeTurn) {
            try {
                applyWorldDelta(world, turn.deltaBeforeTurn);
            } catch (error) {
                errors.push(`第 ${turn.turnIndex} 轮脚本推进失败：${error instanceof Error ? error.message : String(error)}`);
                break;
            }
        }

        const report = verifyTaskOnWorld(
            world,
            turn.task,
            representation,
            scenario.initialScene.viewerTeamId,
            scenario.initialScene.heightPadding,
        );
        turns.push(report);
        if (!report.ok) {
            errors.push(`第 ${turn.turnIndex} 轮（${turn.task.id}）验题失败：${report.errors.join('；')}`);
        }
    }

    return {
        scenarioId: scenario.id,
        title: scenario.title,
        ok: errors.length === 0,
        errors,
        turns,
    };
}
