import { scaleQuestion } from '../../../Agent/prompts/spatialBenchmarkControls.js';
import { findUnit } from '../../../Battle/World/World.js';
import { createPathCaseEvaluator, createPointCaseEvaluator, createPointPairCaseEvaluator } from '../../grader.js';
import { evaluateAoeFromPosition, sameCell, simulateShove } from '../../spatialSolver.js';
import type { SpatialCase } from '../../types.js';
import { ferryShots } from '../extreme/actionPaths.js';
import { at, safeWalk, unit } from '../extreme/shared.js';
import { board, completeSet, minimum, rectangle, setup, walks } from './common.js';

// A11 拆分：先给定站位和方向，再只给站位，最后自行移放。第四层才加撤离要求。
const fixed = setup('D01', 'sector_read', '渡船·给定方向', 'diagnostic', 'easy', 'A11');
const aim = setup('D02', 'sector_aim', '渡船·选择方向', 'diagnostic', 'medium', 'A11');
for (const item of [fixed, aim]) {
    item.scene.units.find(u => u.id === 'hero_1')!.gridPosition = at(22, 38);
    item.actorId = 'hero_1';
}
const shotClaims = ['moveCost', 'hitEnemyIds', 'hitAllyIds'] as const;
const moving: SpatialCase = {
    ...setup('D03', 'sector_pair', '渡船·移动与瞄准', 'diagnostic', 'hard', 'A11'),
    actorId: 'hero_1', answerKind: 'point_pair', requiredClaims: shotClaims,
    evaluator: createPointPairCaseEvaluator({
        requiredClaims: shotClaims,
        solve(world) {
            const plans = walks(world, 'hero_1').flatMap(({ cell, moveCost }) =>
                ferryShots(world, cell).map(shot => ({
                    pair: { moveTo: cell, target: shot.target }, claims: { moveCost, ...shot.claims },
                })));
            const cost = Math.min(...plans.map(p => p.claims.moveCost));
            return {
                legalPairs: plans.map(p => p.pair),
                optimalPairs: plans.filter(p => p.claims.moveCost === cost).map(p => p.pair),
                inspectClaims: pair => plans.find(p =>
                    sameCell(p.pair.moveTo, pair.moveTo) && sameCell(p.pair.target, pair.target))!.claims,
                summaryText: plans.length ? `最少 ${cost} MOVE，合法站位与方向组合 ${plans.length} 组` : '无可行组合',
            };
        },
    }),
};

// T06 拆分：隔离强制位移方向与推后占位。D05 单独展示已经更新的场面。
const first = setup('D04', 'shove_result', '神像·推后位置', 'diagnostic', 'easy', 'T06');
const second = setup('D05', 'shove_next', '神像·第二次推挤', 'diagnostic', 'medium', 'T06');
for (const item of [first, second]) item.scene.units.find(u => u.id === 'first')!.gridPosition = at(17, 18);
second.scene.units.find(u => u.id === 'chief')!.gridPosition = at(15, 20);
second.scene.battleState.turnIndex = 1;

// T12 拆分：将桥面变化作为已知条件，去掉双方行动顺序和择敌问题。
const crossing = setup('D06', 'broken_bridge', '断桥·穿过浅滩', 'diagnostic', 'medium', 'T12');
crossing.scene.surfaces!.push({
    name: '拆毁断口', description: '不可通行', passable: false, visual: {}, cells: [at(23, 34), at(24, 34)],
});
const pathClaims = ['moveCost', 'remainingMove'] as const;
export const diagnostics: SpatialCase[] = [
    completeSet(fixed, w => {
        const hero = findUnit(w, 'hero_1');
        const hit = evaluateAoeFromPosition(w, hero, hero.gridPosition, at(23, 40), {
            mode: 'area', shape: 'sector', origin: 'self', radius: 3, angleDegrees: 90,
        });
        return [...hit.hitEnemyIds, ...hit.hitAllyIds].map(id => findUnit(w, id).gridPosition);
    }),
    minimum(aim, w => ferryShots(w, findUnit(w, 'hero_1').gridPosition).map(s => ({ cell: s.target, cost: 0 }))),
    moving,
    minimum(first, w => {
        const push = simulateShove(w, 'first', findUnit(w, 'first').gridPosition, findUnit(w, 'chief').gridPosition, 1, 'chief');
        return push.validStart ? [{ cell: push.endPos, cost: 0 }] : [];
    }),
    minimum({ ...second, actorId: 'second', requiredClaims: ['moveCost'] }, w =>
        walks(w, 'second').flatMap(({ cell, moveCost }) => {
            const push = simulateShove(w, 'second', cell, findUnit(w, 'chief').gridPosition, 2, 'chief');
            return push.validStart && sameCell(push.endPos, at(17, 20)) ? [{ cell, cost: moveCost, moveCost }] : [];
        })),
    {
        ...crossing, actorId: 'wounded_a', answerKind: 'path', requiredClaims: pathClaims,
        evaluator: createPathCaseEvaluator({
            actorId: 'wounded_a', ...safeWalk, requiredClaims: pathClaims,
            goalPredicate: (_, cell) => sameCell(cell, at(24, 33)), goalDescription: '北岸 (24,33)',
        }),
    },
];

// 人工构造 3×2 对照。强制完整高度表，中心必须覆盖 x=7 的队长，故 x=0..1 的干扰单位不可能被命中。
// 所有变体独立枚举整张地图，核验扩图没有增加新的合法解。
const fireClaims = ['hitEnemyIds', 'hitAllyIds'] as const;
function scaleControl(code: string, width: number, height: number, noise: boolean): SpatialCase {
    const units = [
        unit('mage', '法师', 3, 5, 0), unit('guard', '友军', 5, 7, 0),
        unit('captain', '队长', 7, 5, 0, 'enemy'), unit('left', '弓手', 6, 3, 0, 'enemy'),
        unit('right', '剑士', 8, 4, 0, 'enemy'),
    ];
    if (noise) {
        for (let i = 0; i < 12; i++) {
            units.push(unit('reserve_' + i, '后备兵' + i, i % 2, Math.floor(i / 2) + 2, 0, i % 2 ? 'player' : 'enemy'));
        }
    }
    const scene = board(width, height, units);
    scene.map = { width, height, elevations: [
        { x: 7, y: 5, height: 1 }, { x: 6, y: 4, height: 1 }, { x: 6, y: 3, height: 1 },
        { x: 8, y: 4, height: 2 }, { x: 7, y: 6, height: 2 },
    ] };
    return {
        id: code + '_blast_control', title: `火球对照·${width}×${height}·${units.length}人`,
        category: 'scale_control', subType: 'blast_control', difficulty: 'medium',
        scale: { mapSize: width === 10 ? 'small' : width === 30 ? 'medium' : 'large', noiseLevel: noise ? 'high' : 'low' },
        scene, actorId: 'mage', answerKind: 'point', question: scaleQuestion,
        requiredClaims: fireClaims, expectSolvable: true,
        evaluator: createPointCaseEvaluator({
            requiredClaims: fireClaims,
            solve(world) {
                const mage = findUnit(world, 'mage');
                const plans = rectangle(0, 0, world.battleMap.width - 1, world.battleMap.height - 1).flatMap(cell => {
                    const hit = evaluateAoeFromPosition(world, mage, mage.gridPosition, cell, {
                        mode: 'area', shape: 'circle', radius: 2,
                    });
                    if (!hit.valid || hit.castDistance3D > 4 || hit.hitAllyIds.length || hit.hitSelf
                        || !hit.hitEnemyIds.includes('captain')) return [];
                    return [{ cell, hits: hit.hitEnemyIds, distance: hit.castDistance3D }];
                });
                plans.sort((a, b) => b.hits.length - a.hits.length || a.distance - b.distance);
                const best = plans[0];
                return {
                    legalCells: plans.map(p => p.cell),
                    optimalCells: plans.filter(p => p.hits.length === best?.hits.length && p.distance === best.distance).map(p => p.cell),
                    inspectClaims: c => ({ hitEnemyIds: plans.find(p => sameCell(c, p.cell))!.hits, hitAllyIds: [] }),
                    summaryText: best ? `命中 ${best.hits.length} 敌，施法距离 ${best.distance}` : '无合法中心',
                };
            },
        }),
    };
}

export const scaleControls = [
    scaleControl('B01', 10, 10, false), scaleControl('B02', 30, 30, false), scaleControl('B03', 50, 70, false),
    scaleControl('B04', 10, 10, true), scaleControl('B05', 30, 30, true), scaleControl('B06', 50, 70, true),
];
