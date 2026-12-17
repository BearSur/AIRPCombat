import { spatialQuestions } from '../../../Agent/prompts/spatialBenchmarkControls.js';
import { cellKey } from '../../../Battle/terrain/state.js';
import { findUnit } from '../../../Battle/World/World.js';
import type { World } from '../../../Battle/World/World.js';
import { createPointCaseEvaluator, createPointSetCaseEvaluator } from '../../grader.js';
import { computeReachableMap, evaluateStepDanger, sameCell } from '../../spatialSolver.js';
import type { BattleSceneSeed, BenchmarkUnitSeed, DifficultyLevel, ProblemCategory, SpatialCase } from '../../types.js';
import { extremeCases } from '../extreme/index.js';
import { at, safeWalk } from '../extreme/shared.js';
import type { Cell } from '../extreme/shared.js';
import { minedStandaloneCases } from '../minedStandaloneCases.js';

type Code = keyof typeof spatialQuestions;
type Setup = Omit<SpatialCase, 'evaluator' | 'answerKind'>;

export function setup(code: Code, subType: string, title: string, category: ProblemCategory,
    difficulty: DifficultyLevel, source: string | BattleSceneSeed): Setup {
    const base = typeof source === 'string'
        ? [...minedStandaloneCases, ...extremeCases].find(c => c.id.startsWith(source + '_')) : undefined;
    if (typeof source === 'string' && !base) throw new Error(`找不到原题 ${source}`);
    return {
        id: code + '_' + subType, title, category, subType, difficulty, expectSolvable: true,
        scene: structuredClone(typeof source === 'string' ? base!.scene : source),
        sourceLogRef: base?.sourceLogRef, scale: base?.scale ?? { mapSize: 'small', noiseLevel: 'low' },
        question: spatialQuestions[code],
    };
}

export function board(width: number, height: number, units: BenchmarkUnitSeed[]): BattleSceneSeed {
    return {
        map: { width, height }, units, heightPadding: Math.max(width, height),
        battleState: { round: 1, turnIndex: 0, turnOrder: units.map(u => u.id) },
    };
}

export function rectangle(x0: number, y0: number, x1: number, y1: number): Cell[] {
    const cells: Cell[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push(at(x, y));
    return cells;
}

export function vacant(world: World, cell: Cell): boolean {
    const terrain = evaluateStepDanger(world, cell);
    return !terrain.blocked && !terrain.dangerousHazards.length && !world.units.some(u => sameCell(u.gridPosition, cell));
}

export function walks(world: World, id: string) {
    return [...computeReachableMap(world, findUnit(world, id), safeWalk).values()];
}

// 读图和逆向查询要求找全结果，不把输出顺序或重复坐标当作新的解。
export function completeSet(info: Setup, query: (world: World) => Cell[]): SpatialCase {
    return {
        ...info, answerKind: 'point_set',
        evaluator: createPointSetCaseEvaluator({
            solve(world) {
                const cells = query(world);
                const solvable = cells.length > 0;
                return {
                    solvable, legalCount: Number(solvable), optimalCount: Number(solvable),
                    sampleOptimalAnswer: solvable ? cells : null,
                    summaryText: solvable ? cells.map(c => `(${cellKey(c)})`).join('、') : '没有匹配格',
                    visual: { optimalCells: cells },
                };
            },
            validate(world, answer) {
                const expected = new Set(query(world).map(cellKey));
                const actual = new Set(answer.map(cellKey));
                const valid = actual.size === answer.length && actual.size === expected.size
                    && [...actual].every(key => expected.has(key));
                return { hardValid: valid, optimalHit: valid, reasons: valid ? [] : ['存在遗漏、多选或重复坐标'] };
            },
        }),
    };
}

interface Candidate {
    cell: Cell;
    cost: number;
    moveCost?: number;
}

export function minimum(info: Setup, query: (world: World) => Candidate[]): SpatialCase {
    return {
        ...info, answerKind: 'point',
        evaluator: createPointCaseEvaluator({
            requiredClaims: info.requiredClaims,
            solve(world) {
                const legal = query(world);
                const min = Math.min(...legal.map(c => c.cost));
                const optimalCells = legal.filter(c => c.cost === min).map(c => c.cell);
                return {
                    legalCells: legal.map(c => c.cell), optimalCells,
                    inspectClaims: info.requiredClaims ? cell => ({
                        moveCost: legal.find(c => sameCell(c.cell, cell))!.moveCost,
                    }) : undefined,
                    summaryText: optimalCells.length ? '最优格 ' + optimalCells.map(c => `(${cellKey(c)})`).join('、') : '无合法站位',
                };
            },
        }),
    };
}

export function approach(info: Setup, actorId: string, accepts: (world: World, cell: Cell) => boolean): SpatialCase {
    return minimum({ ...info, actorId, requiredClaims: ['moveCost'] }, world =>
        walks(world, actorId).filter(e => accepts(world, e.cell)).map(({ cell, moveCost }) => ({ cell, cost: moveCost, moveCost })));
}
