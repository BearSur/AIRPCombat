import { relayQuestion, huntQuestion } from '../../../Agent/prompts/spatialBenchmarkExtreme.js';
import { findUnit } from '../../../Battle/World/World.js';
import { createPointCaseEvaluator } from '../../grader.js';
import { computeReachableMap, distance3DBetweenCells, sameCell, simulateShove } from '../../spatialSolver.js';
import type { SpatialCase } from '../../types.js';
import { at, planEvaluator, reposition, safeWalk, scene, unit } from './shared.js';
import type { Cell, Plan } from './shared.js';

const moveClaims = ['moveCost'] as const;

// 实战改编。保留神像高台与两次推挤，改为先推 1 再推 2，设置谷底目标格。
// 只改变乙的起点，比较甲先省步、甲绕远给乙省步和两者平局。
function relay(id: string, title: string, y: number): SpatialCase {
    return {
        id, title, category: 'tactical_control', subType: 'relay_shove', difficulty: 'extreme',
        scale: { mapSize: 'large', noiseLevel: 'medium' }, actorId: 'first',
        sourceLogRef: 'AIRPCombat-b1df0f3f-2da9-4464-b9a9-1c8a90b433e2.jsonl (L579-L616, L709-L742)',
        answerKind: 'point_set', expectSolvable: true, requiredClaims: moveClaims,
        scene: scene('shattered-idol-gully', [
            unit('first', '甲', 12, 19, 5), unit('second', '乙', 13, y, 5), unit('chief', '首领', 16, 19, 0, 'enemy'),
        ]),
        question: relayQuestion,
        evaluator: planEvaluator(world => {
            const plans: Plan[] = [];
            const chief = findUnit(world, 'chief');
            for (const a of computeReachableMap(world, findUnit(world, 'first'), safeWalk).values()) {
                const first = simulateShove(world, 'first', a.cell, chief.gridPosition, 1, chief.id);
                if (!first.validStart || first.cliffFall || sameCell(first.endPos, chief.gridPosition)) continue;
                const next = reposition(world, { first: a.cell, chief: first.endPos });
                for (const b of computeReachableMap(next, findUnit(next, 'second'), safeWalk).values()) {
                    const second = simulateShove(next, 'second', b.cell, first.endPos, 2, chief.id);
                    if (!second.validStart || !second.cliffFall || !sameCell(second.endPos, at(17, 20))) continue;
                    const cost = a.moveCost + b.moveCost;
                    plans.push({ points: [a.cell, b.cell], cost, claims: { moveCost: cost },
                        detail: `首领先到 (${first.endPos.x},${first.endPos.y})，合计 ${a.moveCost} + ${b.moveCost} MOVE` });
                }
            }
            return plans;
        }, { requiredClaims: moveClaims }),
    };
}

// 实战改编。把原洞窟追逃截取为两轮，添加塌方与两处撤离格。
// 强盗选择最难追的任意合法终点，战士观察落位后再选追击路径。
function hunt(id: string, title: string, west: Cell, pursuitBudget: number, expectSolvable: boolean): SpatialCase {
    const requiredClaims = ['moveCost', 'worstPursuitCost'] as const;
    const battle = scene('torchlit-goblin-warrens', [
        unit('hunter', '追兵', 3, 11, 6), unit('runner', '强盗', 8, 15, 5, 'enemy'),
    ]);
    battle.props = [{ name: '塌方巨岩', description: '封住通道并遮断跳跃路线。', gridPosition: at(6, 14),
        blocksMovement: true, blocksLineOfSight: true }];
    const exits = [west, at(6, 11)];
    return {
        id, title, category: 'tactical_control', subType: 'adversarial_pursuit', difficulty: 'extreme',
        scale: { mapSize: 'large', noiseLevel: 'high' }, actorId: 'hunter', scene: battle,
        sourceLogRef: 'AIRPCombat-14720e11-0e76-4f31-a920-e2dc585922ac.jsonl (L584-L736)',
        answerKind: 'point', expectSolvable, requiredClaims,
        question: huntQuestion(west, pursuitBudget),
        evaluator: createPointCaseEvaluator({
            requiredClaims,
            solve(world) {
                const legal: { cell: Cell; cost: number; worst: number }[] = [];
                for (const stand of computeReachableMap(world, findUnit(world, 'hunter'), safeWalk).values()) {
                    const next = reposition(world, { hunter: stand.cell });
                    const replies = [...computeReachableMap(next, findUnit(next, 'runner'), {
                        avoidDangerous: true, allowJump: true, maxFallDamageDice: 0, maxOpportunityAttacks: 1,
                    }).values()];
                    if (replies.some(r => exits.some(exit => sameCell(exit, r.cell)))) continue;

                    // 无需为每个终点重跑寻路。若最短路要穿过强盗，或靠其所在格切角，
                    // 在那一步之前就已与其 3D 相邻，可直接截断。追击也不需要离开威胁区。
                    const pursuit = [...computeReachableMap(next, findUnit(next, 'hunter'), {
                        maxMoveCost: pursuitBudget, avoidDangerous: true, ignoreOccupiedUnitIds: ['runner'],
                    }).values()];
                    const worst = Math.max(...replies.map(r => Math.min(...pursuit
                        .filter(step => distance3DBetweenCells(next, step.cell, r.cell) === 1)
                        .map(step => step.moveCost))));
                    if (worst <= pursuitBudget) legal.push({ cell: stand.cell, cost: stand.moveCost, worst });
                }
                legal.sort((a, b) => a.worst - b.worst || a.cost - b.cost);
                const best = legal[0];
                return {
                    legalCells: legal.map(item => item.cell),
                    optimalCells: legal.filter(item => item.worst === best?.worst && item.cost === best.cost).map(item => item.cell),
                    inspectClaims: cell => {
                        const chosen = legal.find(item => sameCell(item.cell, cell))!;
                        return { moveCost: chosen.cost, worstPursuitCost: chosen.worst };
                    },
                    summaryText: best ? `(${best.cell.x},${best.cell.y}) 占位 ${best.cost}，最坏追击 ${best.worst} MOVE` : '无站位可同时保证封锁与追击',
                };
            },
        }),
    };
}

export const pursuitCases = [
    relay('T06_idol_relay', '破碎神像·甲队', 20),
    relay('T07_idol_relay', '破碎神像·乙队', 17),
    relay('T08_idol_relay', '破碎神像·丙队', 18),
    hunt('T09_warrens_intercept', '洞窟追猎·北口', at(6, 10), 12, true),
    hunt('T10_warrens_intercept', '洞窟追猎·西口', at(5, 13), 12, true),
    hunt('T11_warrens_intercept', '洞窟追猎·急行', at(5, 13), 9, false),
];
