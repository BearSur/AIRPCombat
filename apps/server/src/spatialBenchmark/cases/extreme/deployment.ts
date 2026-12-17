import { formationQuestion } from '../../../Agent/prompts/spatialBenchmarkExtreme.js';
import { cellKey } from '../../../Battle/terrain/state.js';
import { getCellHeight } from '../../../Battle/World/radiusHelper.js';
import { findUnit } from '../../../Battle/World/World.js';
import { computeReachableMap, distance3DBetweenCells, evaluateStepDanger, sameCell } from '../../spatialSolver.js';
import type { SpatialCase } from '../../types.js';
import { at, planEvaluator, reposition, safeWalk, scene, unit } from './shared.js';
import type { Cell, Plan } from './shared.js';

// 实战改编。裂谷误生成事件衍生为六人刚性编队，允许四向旋转。
// 敌人多走一步，整片看似可用的高地可能失去部署资格。
function formation(id: string, title: string, threat: number, expectSolvable: boolean): SpatialCase {
    const offsets = [at(0, 0), at(0, 2), at(1, 1), at(2, 0), at(2, 2), at(3, 1)];
    const goals = [at(16, 8), at(16, 7)];
    const requiredClaims = ['moveCost'] as const;
    return {
        id, title, category: 'macro_placement', subType: 'rigid_deployment', difficulty: 'extreme',
        scale: { mapSize: 'medium', noiseLevel: 'high' }, answerKind: 'point_set', expectSolvable, requiredClaims,
        sourceLogRef: 'AIRPCombat-6051872e-77a5-4311-815e-93ba7f4716ea.jsonl (L5-L52)',
        scene: scene('mossy-sword-ravine', [unit('bear', '苔熊', 13, 8, threat, 'enemy')]),
        question: formationQuestion(threat),
        evaluator: planEvaluator(world => {
            const bear = findUnit(world, 'bear');
            const height = (c: Cell) => getCellHeight(world.battleMap, c.x, c.y);
            const valid = (c: Cell) => {
                if (c.x < 13 || c.x > 24 || c.y < 2 || c.y > 10 || sameCell(c, bear.gridPosition)) return false;
                const terrain = evaluateStepDanger(world, c);
                return !terrain.blocked && !terrain.dangerousHazards.length;
            };
            const plans: Plan[] = [];
            let shape = offsets;
            for (let rotation = 0; rotation < 4; rotation++) {
                for (let x = 13; x <= 24; x++) {
                    for (let y = 2; y <= 10; y++) {
                        const points = shape.map(delta => at(x + delta.x, y + delta.y));
                        if (!points.every(valid) || height(points[3]!) <= height(bear.gridPosition)) continue;
                        const medic = points[2]!;
                        if (points.slice(0, 2).some(c => distance3DBetweenCells(world, medic, c) !== 1)) continue;
                        const connected = computeReachableMap(world, bear, { from: medic, maxMoveCost: 6, avoidDangerous: true });
                        if (!points.every(c => connected.has(cellKey(c)))) continue;

                        const deployed = reposition(world, {});
                        // 队员只在部署后参与空间计算。复用单位体型与资源结构，预算在查询时指定。
                        deployed.units.push(...points.map((gridPosition, i) => ({
                            ...bear, id: `ally_${i}`, teamId: 'player', gridPosition,
                        })));
                        const enemyReach = computeReachableMap(deployed, bear);
                        if ([...enemyReach.values()].some(e => points.some(c => distance3DBetweenCells(world, e.cell, c) === 1))) continue;
                        let cost = 0;
                        for (const [i, goal] of goals.entries()) {
                            const mover = findUnit(deployed, `ally_${i}`);
                            const walk = computeReachableMap(deployed, mover, { ...safeWalk, maxMoveCost: 5 }).get(cellKey(goal));
                            if (!walk) { cost = Infinity; break; }
                            cost += walk.moveCost;
                            mover.gridPosition = goal;
                        }
                        if (Number.isFinite(cost)) plans.push({ points, cost, claims: { moveCost: cost } });
                    }
                }
                shape = shape.map(c => at(-c.y, c.x));
            }
            return plans;
        }, { requiredClaims }),
    };
}

export const deployments = [
    formation('M03_ravine_flank', '剑脊列阵·试探', 4, true),
    formation('M04_ravine_flank', '剑脊列阵·突进', 5, true),
    formation('M05_ravine_flank', '剑脊列阵·狂奔', 6, false),
];
