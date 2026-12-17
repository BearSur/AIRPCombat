import { cellKey } from '../Battle/terrain/state.js';
import { findUnit } from '../Battle/World/World.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import { findBestConstrainedPath, replaySubmittedPath, sameCell } from './spatialSolver.js';
import type {
    AnswerGradeOutcome,
    AnswerKind,
    CaseEvaluator,
    ClaimCheckItem,
    ClaimField,
    GroundTruthSummary,
    ModelSpatialClaims,
    ModelSpatialResponse,
    PathAnswer,
    PathStepInput,
    PointPairAnswer,
    SpatialAnswer,
} from './types.js';

export type ParseResponseResult =
    | { ok: true; response: ModelSpatialResponse }
    | { ok: false; error: string };

function isIntegerCoord(value: unknown): value is GridCoord2D {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const obj = value as Record<string, unknown>;
    return typeof obj.x === 'number'
        && Number.isSafeInteger(obj.x)
        && typeof obj.y === 'number'
        && Number.isSafeInteger(obj.y);
}

function isPathStep(value: unknown): value is PathStepInput {
    if (!isIntegerCoord(value)) return false;
    const moveType = (value as Record<string, unknown>).moveType;
    return moveType === undefined || moveType === 'walk' || moveType === 'jump';
}

function extractJsonText(rawText: string): string | null {
    const fenceMatches = [...rawText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
    if (fenceMatches.length > 0) {
        return fenceMatches.at(-1)![1]!.trim();
    }
    const firstBrace = rawText.indexOf('{');
    const lastBrace = rawText.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
        return rawText.slice(firstBrace, lastBrace + 1).trim();
    }
    return null;
}

function parseClaims(raw: unknown): ModelSpatialClaims | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const obj = raw as Record<string, unknown>;
    const claims: ModelSpatialClaims = {};
    for (const key of ['moveCost', 'remainingMove', 'groundHeight', 'fallDamageDice',
        'worstPursuitCost', 'guardCost', 'scoutCost'] as const) {
        const value = obj[key];
        if (typeof value === 'number' && Number.isFinite(value)) claims[key] = value;
    }
    if (Array.isArray(obj.hazards) && obj.hazards.every(v => typeof v === 'string')) claims.hazards = [...obj.hazards];
    if (Array.isArray(obj.opportunityAttackers) && obj.opportunityAttackers.every(v => typeof v === 'string')) {
        claims.opportunityAttackers = [...obj.opportunityAttackers];
    }
    if (Array.isArray(obj.hitEnemyIds) && obj.hitEnemyIds.every(v => typeof v === 'string')) {
        claims.hitEnemyIds = [...obj.hitEnemyIds];
    }
    if (Array.isArray(obj.hitAllyIds) && obj.hitAllyIds.every(v => typeof v === 'string')) {
        claims.hitAllyIds = [...obj.hitAllyIds];
    }
    if (Array.isArray(obj.coveredPropNames) && obj.coveredPropNames.every(v => typeof v === 'string')) {
        claims.coveredPropNames = [...obj.coveredPropNames];
    }
    return claims;
}

/** 严格解析模型回复的最终 JSON 块并校验 answer 形状。 */
export function parseModelSpatialResponse(rawText: string, answerKind: AnswerKind): ParseResponseResult {
    const jsonText = extractJsonText(rawText);
    if (!jsonText) {
        return { ok: false, error: '回复中未找到可解析的 JSON 代码块' };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(jsonText);
    } catch (error) {
        return { ok: false, error: `JSON 解析失败：${error instanceof Error ? error.message : String(error)}` };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { ok: false, error: '顶层 JSON 必须是对象' };
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.solvable !== 'boolean') {
        return { ok: false, error: '缺少布尔字段 solvable' };
    }
    const reasoning = typeof obj.reasoning === 'string' ? obj.reasoning : '';
    const claims = parseClaims(obj.claims);

    if (!obj.solvable) {
        if (obj.answer !== null && obj.answer !== undefined) {
            return { ok: false, error: 'solvable 为 false 时 answer 必须为 null' };
        }
        return { ok: true, response: { solvable: false, answer: null, reasoning, claims } };
    }

    const answer = obj.answer;
    if (answer === null || answer === undefined) {
        return { ok: false, error: 'solvable 为 true 时 answer 不能为 null' };
    }

    if (answerKind === 'point') {
        if (!isIntegerCoord(answer)) {
            return { ok: false, error: 'point 题型的 answer 必须是 { x: 整数, y: 整数 }' };
        }
        return { ok: true, response: { solvable: true, answer: { x: answer.x, y: answer.y }, reasoning, claims } };
    }

    if (answerKind === 'point_pair') {
        if (typeof answer !== 'object' || Array.isArray(answer)) {
            return { ok: false, error: 'point_pair 题型的 answer 必须是 { moveTo, target }' };
        }
        const pair = answer as Record<string, unknown>;
        if (!isIntegerCoord(pair.moveTo) || !isIntegerCoord(pair.target)) {
            return { ok: false, error: 'point_pair 的 moveTo 与 target 必须都是整数坐标' };
        }
        const typed: PointPairAnswer = {
            moveTo: { x: pair.moveTo.x, y: pair.moveTo.y },
            target: { x: pair.target.x, y: pair.target.y },
        };
        return { ok: true, response: { solvable: true, answer: typed, reasoning, claims } };
    }

    if (answerKind === 'path' || answerKind === 'action_path') {
        let rawSteps: unknown;
        if (Array.isArray(answer)) {
            rawSteps = answer;
        } else if (typeof answer === 'object' && 'steps' in answer) {
            rawSteps = (answer as Record<string, unknown>).steps;
        }
        if (!Array.isArray(rawSteps) || rawSteps.length === 0 || !rawSteps.every(isPathStep)) {
            return { ok: false, error: 'path 题型的 answer 必须是 { steps: [{ x, y, moveType? }, ...] }' };
        }
        const typed: PathAnswer = {
            steps: rawSteps.map(step => ({
                x: step.x,
                y: step.y,
                ...(step.moveType ? { moveType: step.moveType } : {}),
            })),
        };
        if (answerKind === 'action_path') {
            const { actionIndex, target } = answer as Record<string, unknown>;
            if (typeof actionIndex !== 'number' || !Number.isSafeInteger(actionIndex)
                || actionIndex < 0 || actionIndex >= typed.steps.length || !isIntegerCoord(target)) {
                return { ok: false, error: '需要有效的行动下标 actionIndex 和目标格 target' };
            }
            const plan = { steps: typed.steps, actionIndex, target: { x: target.x, y: target.y } };
            return { ok: true, response: { solvable: true, answer: plan, reasoning, claims } };
        }
        return { ok: true, response: { solvable: true, answer: typed, reasoning, claims } };
    }

    if (answerKind === 'point_set') {
        if (!Array.isArray(answer) || answer.length === 0 || !answer.every(isIntegerCoord)) {
            return { ok: false, error: 'point_set 题型的 answer 必须是非空整数坐标数组' };
        }
        return {
            ok: true,
            response: {
                solvable: true,
                answer: answer.map(c => ({ x: c.x, y: c.y })),
                reasoning,
                claims,
            },
        };
    }

    return { ok: false, error: `未知题型：${String(answerKind)}` };
}

function sameStringSet(expected: readonly string[], actual: readonly string[] | undefined): boolean {
    if (!actual) return false;
    const norm = (list: readonly string[]) => [...new Set(list.map(s => s.trim()))].sort();
    const a = norm(expected);
    const b = norm(actual);
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** 核对模型汇报的可程序化验证事实（防蒙中指标）。 */
export function evaluateClaims(
    requiredClaims: readonly ClaimField[] | undefined,
    expected: ModelSpatialClaims | undefined,
    reported: ModelSpatialClaims | undefined,
): { claimChecks: ClaimCheckItem[]; claimAccuracy: number | null } {
    if (!requiredClaims || requiredClaims.length === 0 || !expected) {
        return { claimChecks: [], claimAccuracy: null };
    }
    const claimChecks: ClaimCheckItem[] = [];
    for (const field of requiredClaims) {
        const expVal = expected[field];
        if (expVal === undefined) continue;
        const actVal = reported?.[field];
        let matched = false;
        if (Array.isArray(expVal)) {
            matched = sameStringSet(expVal, Array.isArray(actVal) ? actVal : undefined);
        } else {
            matched = typeof actVal === 'number' && actVal === expVal;
        }
        claimChecks.push({ field, expected: expVal, actual: actVal ?? null, matched });
    }
    if (claimChecks.length === 0) {
        return { claimChecks: [], claimAccuracy: null };
    }
    const matchedCount = claimChecks.filter(c => c.matched).length;
    return { claimChecks, claimAccuracy: matchedCount / claimChecks.length };
}

/** 处理无解/拒答分支的通用 0/1 判分。返回 null 表示双方均为有解，继续走具体题型校验。 */
export function gradeSolvabilityGate(
    response: ModelSpatialResponse,
    groundTruth: GroundTruthSummary,
): AnswerGradeOutcome | null {
    if (!groundTruth.solvable) {
        if (!response.solvable && response.answer === null) {
            return {
                passed: true,
                hardValid: true,
                optimalHit: true,
                reasons: [],
                claimChecks: [],
                claimAccuracy: null,
            };
        }
        return {
            passed: false,
            hardValid: false,
            optimalHit: false,
            reasons: ['本题实际无解，但模型未拒答并给出了无效答案'],
            claimChecks: [],
            claimAccuracy: null,
        };
    }

    if (!response.solvable || response.answer === null) {
        return {
            passed: false,
            hardValid: false,
            optimalHit: false,
            reasons: [`本题实际有解（${groundTruth.summaryText}），但模型误判为无解`],
            claimChecks: [],
            claimAccuracy: null,
        };
    }
    return null;
}

export function pairKey(pair: PointPairAnswer): string {
    return `${pair.moveTo.x},${pair.moveTo.y}->${pair.target.x},${pair.target.y}`;
}

export interface PointSolverOutput {
    legalCells: GridCoord2D[];
    optimalCells: GridCoord2D[];
    summaryText: string;
    inspectClaims?: (cell: GridCoord2D) => ModelSpatialClaims;
    explainFailure?: (cell: GridCoord2D) => string;
}

/** 构造单点题的 0/1 最优解判分器：命中任意并列最优格即通过，同时记录是否合法与事实核验。 */
export function createPointCaseEvaluator(options: {
    solve: (world: World) => PointSolverOutput;
    requiredClaims?: readonly ClaimField[];
}): CaseEvaluator {
    return {
        solve(world) {
            const solved = options.solve(world);
            const sample = solved.optimalCells[0] ?? null;
            return {
                solvable: solved.optimalCells.length > 0,
                legalCount: solved.legalCells.length,
                optimalCount: solved.optimalCells.length,
                sampleOptimalAnswer: sample ? { ...sample } : null,
                summaryText: solved.summaryText,
                ...(sample && solved.inspectClaims ? { sampleOptimalClaims: solved.inspectClaims(sample) } : {}),
                visual: {
                    legalCells: solved.legalCells.map(c => ({ ...c })),
                    optimalCells: solved.optimalCells.map(c => ({ ...c })),
                },
            };
        },
        evaluate(world, response, groundTruth) {
            const gate = gradeSolvabilityGate(response, groundTruth);
            if (gate) return gate;

            const solved = options.solve(world);
            const chosen = response.answer as GridCoord2D;
            const legalSet = new Set(solved.legalCells.map(cellKey));
            const optimalSet = new Set(solved.optimalCells.map(cellKey));
            const key = cellKey(chosen);
            const hardValid = legalSet.has(key);
            const optimalHit = optimalSet.has(key);
            const reasons: string[] = [];
            if (!hardValid) {
                reasons.push(
                    solved.explainFailure?.(chosen)
                    ?? `所选坐标 (${chosen.x}, ${chosen.y}) 不满足题目硬约束`,
                );
            } else if (!optimalHit) {
                reasons.push(
                    `所选坐标 (${chosen.x}, ${chosen.y}) 合法但非最优（${solved.summaryText}）`,
                );
            }

            const expectedClaims = hardValid && solved.inspectClaims ? solved.inspectClaims(chosen) : undefined;
            const { claimChecks, claimAccuracy } = evaluateClaims(options.requiredClaims, expectedClaims, response.claims);
            return {
                passed: hardValid && optimalHit,
                hardValid,
                optimalHit,
                reasons,
                claimChecks,
                claimAccuracy,
            };
        },
    };
}

export interface PointPairSolverOutput {
    legalPairs: PointPairAnswer[];
    optimalPairs: PointPairAnswer[];
    summaryText: string;
    inspectClaims?: (pair: PointPairAnswer) => ModelSpatialClaims;
    explainFailure?: (pair: PointPairAnswer) => string;
}

/** 构造点对题（如「移动终点 + 技能释放点/方向格」）的 0/1 最优解判分器。 */
export function createPointPairCaseEvaluator(options: {
    solve: (world: World) => PointPairSolverOutput;
    requiredClaims?: readonly ClaimField[];
}): CaseEvaluator {
    return {
        solve(world) {
            const solved = options.solve(world);
            const sample = solved.optimalPairs[0] ?? null;
            return {
                solvable: solved.optimalPairs.length > 0,
                legalCount: solved.legalPairs.length,
                optimalCount: solved.optimalPairs.length,
                sampleOptimalAnswer: sample ? { moveTo: { ...sample.moveTo }, target: { ...sample.target } } : null,
                summaryText: solved.summaryText,
                ...(sample && solved.inspectClaims ? { sampleOptimalClaims: solved.inspectClaims(sample) } : {}),
                visual: {
                    optimalPairs: solved.optimalPairs.slice(0, 12).map(p => ({
                        moveTo: { ...p.moveTo },
                        target: { ...p.target },
                    })),
                    optimalCells: [...new Map(solved.optimalPairs.map(p => [cellKey(p.moveTo), { ...p.moveTo }])).values()],
                    legalCells: [...new Map(solved.legalPairs.map(p => [cellKey(p.moveTo), { ...p.moveTo }])).values()],
                },
            };
        },
        evaluate(world, response, groundTruth) {
            const gate = gradeSolvabilityGate(response, groundTruth);
            if (gate) return gate;

            const solved = options.solve(world);
            const chosen = response.answer as PointPairAnswer;
            const legalSet = new Set(solved.legalPairs.map(pairKey));
            const optimalSet = new Set(solved.optimalPairs.map(pairKey));
            const key = pairKey(chosen);
            const hardValid = legalSet.has(key);
            const optimalHit = optimalSet.has(key);
            const reasons: string[] = [];
            if (!hardValid) {
                reasons.push(
                    solved.explainFailure?.(chosen)
                    ?? `所选组合 moveTo=(${chosen.moveTo.x},${chosen.moveTo.y}), target=(${chosen.target.x},${chosen.target.y}) 不满足硬约束`,
                );
            } else if (!optimalHit) {
                reasons.push(
                    `所选组合合法但非最优（${solved.summaryText}）`,
                );
            }
            const expectedClaims = hardValid && solved.inspectClaims ? solved.inspectClaims(chosen) : undefined;
            const { claimChecks, claimAccuracy } = evaluateClaims(options.requiredClaims, expectedClaims, response.claims);
            return {
                passed: hardValid && optimalHit,
                hardValid,
                optimalHit,
                reasons,
                claimChecks,
                claimAccuracy,
            };
        },
    };
}

export interface PathEvaluatorOptions {
    actorId: string;
    goalPredicate: (world: World, cell: GridCoord2D) => boolean;
    goalDescription: string;
    maxMoveCost?: number;
    avoidDangerous: boolean;
    avoidOpportunityAttacks: boolean;
    allowJump?: boolean;
    maxFallDamageDice?: number;
    requiredClaims?: readonly ClaimField[];
}

/**
 * 构造路径题的 0/1 最优解判分器：
 * 1) 逐格重放校验合法性（可达、禁切角、高差、MOVE、安全与借机）及终点达标；
 * 2) 总 MOVE 消耗等于引擎算出的最短合法代价即命中（允许并列最短路径）；
 * 3) 独立核验模型汇报的 MOVE 变化、经过危险与触发借机。
 */
export function createPathCaseEvaluator(options: PathEvaluatorOptions): CaseEvaluator {
    return {
        solve(world) {
            const unit = findUnit(world, options.actorId);
            const maxMove = options.maxMoveCost ?? (unit.resources.MOVE?.current ?? 0);
            const best = findBestConstrainedPath(
                world,
                unit,
                cell => options.goalPredicate(world, cell),
                {
                    maxMoveCost: maxMove,
                    avoidDangerous: options.avoidDangerous,
                    avoidOpportunityAttacks: options.avoidOpportunityAttacks,
                    allowJump: options.allowJump,
                    maxFallDamageDice: options.maxFallDamageDice,
                },
            );
            if (!best) {
                return {
                    solvable: false,
                    legalCount: 0,
                    optimalCount: 0,
                    sampleOptimalAnswer: null,
                    summaryText: `无满足约束的路径可到达${options.goalDescription}`,
                };
            }
            return {
                solvable: true,
                legalCount: 1,
                optimalCount: 1,
                sampleOptimalAnswer: { steps: best.steps },
                summaryText: `最优合法路径消耗 ${best.moveCost} MOVE（剩余 ${maxMove - best.moveCost}），终点 (${best.cell.x}, ${best.cell.y})`,
                sampleOptimalClaims: {
                    moveCost: best.moveCost,
                    remainingMove: maxMove - best.moveCost,
                    hazards: best.dangerousHazards,
                    opportunityAttackers: best.opportunityAttackers,
                    fallDamageDice: best.fallDamageDice,
                },
                visual: {
                    optimalPath: best.steps.map(s => ({ ...s })),
                    optimalCells: [{ ...best.cell }],
                },
            };
        },
        evaluate(world, response, groundTruth) {
            const gate = gradeSolvabilityGate(response, groundTruth);
            if (gate) return gate;

            const unit = findUnit(world, options.actorId);
            const maxMove = options.maxMoveCost ?? (unit.resources.MOVE?.current ?? 0);
            const best = findBestConstrainedPath(
                world,
                unit,
                cell => options.goalPredicate(world, cell),
                {
                    maxMoveCost: maxMove,
                    avoidDangerous: options.avoidDangerous,
                    avoidOpportunityAttacks: options.avoidOpportunityAttacks,
                    allowJump: options.allowJump,
                    maxFallDamageDice: options.maxFallDamageDice,
                },
            )!;

            const submitted = response.answer as PathAnswer;
            const replay = replaySubmittedPath(world, unit, submitted.steps, {
                maxMoveCost: maxMove,
                avoidDangerous: options.avoidDangerous,
                avoidOpportunityAttacks: options.avoidOpportunityAttacks,
                allowJump: options.allowJump,
                maxFallDamageDice: options.maxFallDamageDice,
            });

            const reasons = [...replay.illegalReasons];
            if (!replay.endPos || !options.goalPredicate(world, replay.endPos)) {
                reasons.push(`路径终点未满足目标条件（${options.goalDescription}）`);
            }

            const hardValid = reasons.length === 0;
            const optimalHit = hardValid && replay.moveCost === best.moveCost;
            if (hardValid && !optimalHit) {
                reasons.push(`路径合法但总消耗 ${replay.moveCost} MOVE 高于最优代价 ${best.moveCost} MOVE`);
            }

            const expectedClaims: ModelSpatialClaims = {
                moveCost: replay.moveCost,
                remainingMove: replay.remainingMove,
                hazards: replay.dangerousHazards,
                opportunityAttackers: replay.opportunityAttackers,
                fallDamageDice: replay.totalFallDamageDice,
            };
            const { claimChecks, claimAccuracy } = evaluateClaims(options.requiredClaims, expectedClaims, response.claims);

            return {
                passed: hardValid && optimalHit,
                hardValid,
                optimalHit,
                reasons,
                claimChecks,
                claimAccuracy,
                diagnostics: {
                    actualMoveCost: replay.moveCost,
                    optimalMoveCost: best.moveCost,
                    actualRemainingMove: replay.remainingMove,
                    actualHazards: replay.dangerousHazards,
                    actualOpportunityAttackers: replay.opportunityAttackers,
                    actualFallDamageDice: replay.totalFallDamageDice,
                    endPos: replay.endPos,
                },
            };
        },
    };
}

/** 构造点集题（如多单位开局布阵）的自定义校验判分器。 */
export function createPointSetCaseEvaluator(options: {
    solve: (world: World) => GroundTruthSummary;
    validate: (world: World, points: GridCoord2D[]) => {
        hardValid: boolean;
        optimalHit: boolean;
        reasons: string[];
        expectedClaims?: ModelSpatialClaims;
    };
    requiredClaims?: readonly ClaimField[];
}): CaseEvaluator {
    return {
        solve: options.solve,
        evaluate(world, response, groundTruth) {
            const gate = gradeSolvabilityGate(response, groundTruth);
            if (gate) return gate;

            const points = response.answer as GridCoord2D[];
            const result = options.validate(world, points);
            const { claimChecks, claimAccuracy } = evaluateClaims(
                options.requiredClaims,
                result.expectedClaims,
                response.claims,
            );
            return {
                passed: result.hardValid && result.optimalHit,
                hardValid: result.hardValid,
                optimalHit: result.optimalHit,
                reasons: result.reasons,
                claimChecks,
                claimAccuracy,
            };
        },
    };
}

export function isSameCoord(a: GridCoord2D, b: GridCoord2D): boolean {
    return sameCell(a, b);
}

export function buildInvalidMockResponse(answerKind: AnswerKind): ModelSpatialResponse {
    // invalid：故意给越界非法坐标
    if (answerKind === 'action_path') {
        const outside = { x: 999, y: 999 };
        return { solvable: true, answer: { steps: [outside], actionIndex: 0, target: outside }, reasoning: '[mock-invalid]' };
    }
    const fakeAnswer = answerKind === 'point'
        ? { x: 999, y: 999 }
        : answerKind === 'point_pair'
            ? { moveTo: { x: 999, y: 999 }, target: { x: 999, y: 999 } }
            : answerKind === 'path'
                ? { steps: [{ x: 999, y: 999 }] }
                : [{ x: 999, y: 999 }];
    return { solvable: true, answer: fakeAnswer, reasoning: '[mock-invalid]' };
}

export function buildOptimalMockResponse(groundTruth: GroundTruthSummary): ModelSpatialResponse {
    if (!groundTruth.solvable) {
        return {
            solvable: false,
            answer: null,
            reasoning: '[mock-oracle] 无满足全部硬约束的解',
        };
    }
    return {
        solvable: true,
        answer: groundTruth.sampleOptimalAnswer as SpatialAnswer,
        reasoning: `[mock-oracle] ${groundTruth.summaryText}`,
        ...(groundTruth.sampleOptimalClaims ? { claims: groundTruth.sampleOptimalClaims } : {}),
    };
}
