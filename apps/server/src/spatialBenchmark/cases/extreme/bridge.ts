import { bridgeQuestion } from '../../../Agent/prompts/spatialBenchmarkExtreme.js';
import { cellKey, createSurface } from '../../../Battle/terrain/state.js';
import { findUnit } from '../../../Battle/World/World.js';
import { computeReachableMap, distance3DBetweenCells, findBestConstrainedPath } from '../../spatialSolver.js';
import type { SpatialCase } from '../../types.js';
import { minedStandaloneCases } from '../minedStandaloneCases.js';
import { at, planEvaluator, reposition, safeWalk, unit } from './shared.js';
import type { Cell, Plan } from './shared.js';

// 实战改编。保留 T04 的燃烧栈桥和可拆范围。先检验伤员通路，再分别计算两种敌人最快接敌。
// 限制甲的移动预算，检验是否为阻敌牺牲了撤退路线。
function demolition(id: string, title: string, budget: number): SpatialCase {
    const base = minedStandaloneCases.find(c => c.id === 'T04_harbor_demolish_bridge_set')!;
    const scene = structuredClone(base.scene);
    scene.units = [
        unit('wounded_a', '伤员甲', 23, 37, budget), unit('wounded_b', '伤员乙', 26, 37, 6),
        unit('guard', '重卫', 24, 39, 6, 'enemy'), unit('scout', '斥候', 22, 39, 6, 'enemy'),
    ];
    scene.battleState.turnOrder = scene.units.map(u => u.id);
    const requiredClaims = ['guardCost', 'scoutCost'] as const;
    const goals = [at(24, 33), at(25, 33)];
    return {
        ...base, id, title, scene, category: 'stress_test', requiredClaims, actorId: undefined, difficulty: 'extreme', subType: 'evacuate_demolition',
        question: bridgeQuestion(budget),
        evaluator: planEvaluator(world => {
            const plans: Plan[] = [];
            function inspect(points: Cell[]) {
                const branch = reposition(world, {});
                const hole = createSurface(branch, { name: '拆毁断口', passable: false, cells: points });
                branch.terrain.surfaceEffects = [...world.terrain.surfaceEffects, hole];
                for (const [i, id] of ['wounded_a', 'wounded_b'].entries()) {
                    const mover = findUnit(branch, id);
                    const goal = goals[i]!;
                    if (!computeReachableMap(branch, mover, safeWalk).has(cellKey(goal))) return;
                    branch.units = branch.units.map(u => u.id === id ? { ...u, gridPosition: goal } : u);
                }
                const costs = ['guard', 'scout'].map(id =>
                    findBestConstrainedPath(branch, findUnit(branch, id),
                        c => goals.some(g => distance3DBetweenCells(branch, c, g) === 1),
                        { avoidDangerous: true, allowJump: id === 'scout' })?.moveCost ?? 7);
                // 次目标范围 0..7，按八进制编码字典序。
                plans.push({ points, cost: -(8 * Math.min(...costs) + Math.max(...costs)),
                    claims: { guardCost: costs[0], scoutCost: costs[1] },
                    detail: `重卫、斥候接敌代价分别为 ${costs.join('、')}` });
            }
            for (let x = 23; x <= 26; x++) {
                inspect([at(x, 34), at(x, 35)]);
                if (x < 26) {
                    for (const y of [34, 35]) inspect([at(x, y), at(x + 1, y)]);
                }
            }
            return plans;
        }, { unorderedPair: true, requiredClaims }),
    };
}

export const demolitions = [
    demolition('T12_harbor_rearguard', '断桥两岸·掩护', 6),
    demolition('T13_harbor_rearguard', '断桥两岸·负伤', 4),
];
