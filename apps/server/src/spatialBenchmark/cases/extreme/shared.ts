import type { GridCoord2D } from '../../../Battle/World/radiusHelper.js';
import { World } from '../../../Battle/World/World.js';
import { createPointSetCaseEvaluator } from '../../grader.js';
import { sameCell } from '../../spatialSolver.js';
import type { BattleSceneSeed, BenchmarkUnitSeed, ClaimField, ModelSpatialClaims } from '../../types.js';
import { makeUnit } from '../unitTemplates.js';

export type Cell = GridCoord2D;
export const at = (x: number, y: number): Cell => ({ x, y });
export const safeWalk = { avoidDangerous: true, avoidOpportunityAttacks: true };
export const unit = (id: string, name: string, x: number, y: number, move: number, teamId = 'player') =>
    makeUnit({ id, name, pos: at(x, y), teamId, move });

export function scene(mapId: string, units: BenchmarkUnitSeed[]): BattleSceneSeed {
    return {
        map: { mapId }, units, heightPadding: 16,
        battleState: { round: 1, turnOrder: units.map(u => u.id), turnIndex: 0 },
    };
}

/** 只分叉空间查询使用的状态，避免把一个假设的落位写回原题或其他分支。 */
export function reposition(world: World, positions: Record<string, Cell>): World {
    const branch = new World(world.battleMap);
    branch.terrain.props = world.terrain.props;
    branch.terrain.surfaceEffects = world.terrain.surfaceEffects;
    branch.units = world.units.map(u => positions[u.id] ? { ...u, gridPosition: positions[u.id]! } : u);
    branch.battleState = { ...world.battleState, turnDiagonalSteps: { ...world.battleState.turnDiagonalSteps } };
    return branch;
}

export interface Plan {
    points: Cell[];
    cost: number;
    claims?: ModelSpatialClaims;
    detail?: string;
}

/** 有序坐标按角色对应，拆桥时允许交换两块桥板。所有并列最优都能得分。 */
export function planEvaluator(enumerate: (world: World) => Plan[], options: {
    unorderedPair?: boolean;
    requiredClaims?: readonly ClaimField[];
} = {}) {
    return createPointSetCaseEvaluator({
        requiredClaims: options.requiredClaims,
        solve(world) {
            const plans = enumerate(world);
            const min = Math.min(...plans.map(plan => plan.cost));
            const optimal = plans.filter(plan => plan.cost === min);
            const first = optimal[0];
            return {
                solvable: !!first, legalCount: plans.length, optimalCount: optimal.length,
                sampleOptimalAnswer: first?.points ?? null, sampleOptimalClaims: first?.claims,
                summaryText: first
                    ? first.points.map(c => `(${c.x},${c.y})`).join('、') + '，' + (first.detail ?? `总消耗 ${min} MOVE`)
                    : '枚举全部候选后无合法方案',
                visual: { optimalCells: first?.points ?? [] },
            };
        },
        validate(world, points) {
            const plans = enumerate(world);
            const matches = (cells: Cell[]) => cells.length === points.length && cells.every((c, i) => sameCell(c, points[i]!));
            const chosen = plans.find(plan => matches(plan.points) || (options.unorderedPair && matches(plan.points.toReversed())));
            const optimalHit = !!chosen && plans.every(plan => chosen.cost <= plan.cost);
            return {
                hardValid: !!chosen, optimalHit, expectedClaims: chosen?.claims,
                reasons: optimalHit ? [] : [chosen ? '满足硬约束，但存在更优方案' : '坐标组合或顺序不满足硬约束'],
            };
        },
    });
}
