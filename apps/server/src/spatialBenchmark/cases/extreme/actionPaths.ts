import { ferryQuestion, campQuestion } from '../../../Agent/prompts/spatialBenchmarkExtreme.js';
import { findUnit } from '../../../Battle/World/World.js';
import type { World } from '../../../Battle/World/World.js';
import { createPathCaseEvaluator, evaluateClaims, gradeSolvabilityGate } from '../../grader.js';
import {
    computeReachableStates, distance3DBetweenCells, evaluateAoeFromPosition, findBestConstrainedPath,
    isOnMap, replaySubmittedPath, sameCell, simulateShove,
} from '../../spatialSolver.js';
import type { ActionPathAnswer, CaseEvaluator, ModelSpatialClaims, SpatialCase } from '../../types.js';
import { minedStandaloneCases } from '../minedStandaloneCases.js';
import { at, reposition, safeWalk } from './shared.js';
import type { Cell } from './shared.js';

const ferry = at(22, 36);
const gate = at(17, 9);
const actionClaims = ['moveCost', 'remainingMove', 'opportunityAttackers'] as const;
const shotClaims = [...actionClaims, 'hitEnemyIds', 'hitAllyIds'] as const;

interface Action {
    target: Cell;
    positions: Record<string, Cell>;
    claims?: ModelSpatialClaims;
}

export function ferryShots(world: World, from: Cell): Action[] {
    const actor = findUnit(world, 'hero_1');
    if (['bird_a', 'bird_b'].some(id => distance3DBetweenCells(world, from, findUnit(world, id).gridPosition) > 3)) return [];
    const actions: Action[] = [];
    for (let x = from.x - 3; x <= from.x + 3; x++) {
        for (let y = from.y - 3; y <= from.y + 3; y++) {
            const target = at(x, y);
            const hit = evaluateAoeFromPosition(world, actor, from, target, {
                mode: 'area', shape: 'sector', radius: 3, angleDegrees: 90, origin: 'self',
            });
            if (!hit.valid || hit.castDistance3D > 3 || hit.hitEnemyIds.length !== 2
                || hit.hitAllyIds.length || hit.hitSelf || hit.coveredPropNames.includes('副冷凝罐')) continue;
            actions.push({ target, positions: {}, claims: { hitEnemyIds: hit.hitEnemyIds, hitAllyIds: [] } });
        }
    }
    return actions;
}

function pushes(world: World, from: Cell): Action[] {
    const actions: Action[] = [];
    for (const id of ['guard_wall', 'vip_1']) {
        const target = findUnit(world, id).gridPosition;
        const push = simulateShove(world, 'captain_1', from, target, 2, id);
        if (push.validStart && !sameCell(target, push.endPos)) {
            actions.push({ target, positions: { [id]: push.endPos } });
        }
    }
    return actions;
}

function actionPath(actorId: string, exit: Cell, actions: (world: World, from: Cell) => Action[]): CaseEvaluator {
    const required = actions === ferryShots ? shotClaims : actionClaims;
    function afterAction(world: World, from: Cell, action: Action, diagonals: number) {
        const branch = reposition(world, { [actorId]: from, ...action.positions });
        branch.battleState.turnDiagonalSteps = { [actorId]: diagonals };
        return branch;
    }
    return {
        solve(world) {
            const actor = findUnit(world, actorId);
            const budget = actor.resources.MOVE!.current;
            let best = Infinity;
            let answer: ActionPathAnswer | null = null;
            let claims: ModelSpatialClaims | undefined;
            // 保留到达同格的两种斜步奇偶，各自续走。路径数只报告代表路径。
            for (const entry of computeReachableStates(world, actor, safeWalk)) {
                if (entry.moveCost > best) continue;
                for (const action of actions(world, entry.cell)) {
                    const next = afterAction(world, entry.cell, action, entry.endDiagonalSteps);
                    const tail = findBestConstrainedPath(next, findUnit(next, actorId), c => sameCell(c, exit),
                        { ...safeWalk, maxMoveCost: budget - entry.moveCost });
                    if (!tail || entry.moveCost + tail.moveCost >= best) continue;
                    best = entry.moveCost + tail.moveCost;
                    answer = { steps: [...entry.steps, ...tail.steps.slice(1)], actionIndex: entry.steps.length - 1, target: action.target };
                    claims = { ...action.claims, moveCost: best, remainingMove: budget - best, opportunityAttackers: [] };
                }
            }
            const from = answer?.steps[answer.actionIndex];
            return {
                solvable: !!answer, legalCount: Number(!!answer), optimalCount: Number(!!answer),
                sampleOptimalAnswer: answer, sampleOptimalClaims: claims,
                summaryText: answer && from
                    ? `最少 ${best} MOVE，在 (${from.x},${from.y}) 朝 (${answer.target.x},${answer.target.y}) 行动后撤离`
                    : '没有能在预算内完成行动和安全撤离的路径',
                visual: answer && from ? { optimalPath: answer.steps, optimalPairs: [{ moveTo: from, target: answer.target }] } : undefined,
            };
        },
        evaluate(world, response, truth) {
            const gate = gradeSolvabilityGate(response, truth);
            if (gate) return gate;
            const fail = (...reasons: string[]) => ({
                passed: false, hardValid: false, optimalHit: false, reasons, claimChecks: [], claimAccuracy: null,
            });
            const { steps, actionIndex, target } = response.answer as ActionPathAnswer;
            const from = steps[actionIndex];
            if (!from || steps.some(c => !isOnMap(world, c) || c.moveType === 'jump')) return fail('路径越界、跳跃或行动下标非法');
            if (!sameCell(steps.at(-1)!, exit)) return fail('未抵达撤离格');
            const actor = findUnit(world, actorId);
            const prefix = steps.slice(0, actionIndex + 1);
            const first = replaySubmittedPath(world, actor, prefix, safeWalk);
            if (!first.legal) return fail(...first.illegalReasons);
            const action = actions(world, from).find(a => sameCell(a.target, target));
            if (!action) return fail('指定站位和目标不能完成题目要求的行动');
            let diagonals = world.battleState.turnDiagonalSteps?.[actorId] ?? 0;
            for (let i = 1; i < prefix.length; i++) {
                if (prefix[i]!.x !== prefix[i - 1]!.x && prefix[i]!.y !== prefix[i - 1]!.y) diagonals++;
            }
            const next = afterAction(world, from, action, diagonals);
            const second = replaySubmittedPath(next, findUnit(next, actorId), steps.slice(actionIndex),
                { ...safeWalk, maxMoveCost: first.remainingMove });
            if (!second.legal) return fail(...second.illegalReasons);
            const moveCost = first.moveCost + second.moveCost;
            const passed = moveCost === truth.sampleOptimalClaims?.moveCost;
            return {
                passed, hardValid: true, optimalHit: passed, reasons: passed ? [] : ['全程合法，但总 MOVE 非最少'],
                ...evaluateClaims(required, { ...action.claims, moveCost, remainingMove: second.remainingMove, opportunityAttackers: [] }, response.claims),
            };
        },
    };
}

// 实战改编。沿用 A07 的火线、扇形和原日志出处，移动一只鸟与冷凝罐。
// 三版只调整友军，隔离「攻击可行」与「攻击后仍能撤离」。
function harbor(id: string, title: string, ally1: Cell, ally2: Cell, expectSolvable: boolean): SpatialCase {
    const base = minedStandaloneCases.find(c => c.id === 'A07_harbor_sector_thread_prop')!;
    const scene = structuredClone(base.scene);
    const hero = scene.units.find(u => u.id === 'hero_1')!;
    hero.resources.MOVE = { ...hero.resources.MOVE!, current: 10, max: 10 };
    hero.stats = { ...hero.stats, speedCells: 10 };
    scene.units.find(u => u.id === 'bird_a')!.gridPosition = at(23, 40);
    scene.units.find(u => u.id === 'ally_1')!.gridPosition = ally1;
    scene.units.find(u => u.id === 'ally_2')!.gridPosition = ally2;
    scene.props!.find(p => p.name === '副冷凝罐')!.gridPosition = at(25, 38);
    scene.heightPadding = 12;
    return {
        ...base, id, title, scene, expectSolvable, answerKind: 'action_path', difficulty: 'extreme',
        subType: 'sector_evacuation', requiredClaims: shotClaims,
        question: ferryQuestion,
        evaluator: actionPath('hero_1', ferry, ferryShots),
    };
}

// 实战改编。P05 增加斜步历史，再允许推挤并调整第二名守卫，测试推后威胁区。
function camp(id: string, title: string, allowPush: boolean, vip: Cell, expectSolvable: boolean): SpatialCase {
    const base = minedStandaloneCases.find(c => c.id === 'P05_watch_camp_ladder_evac_oa')!;
    const scene = structuredClone(base.scene);
    scene.heightPadding = 12;
    scene.battleState.turnDiagonalSteps = { captain_1: 1 };
    scene.units.find(u => u.id === 'vip_1')!.gridPosition = vip;
    return {
        ...base, id, title, scene, expectSolvable, difficulty: allowPush ? 'extreme' : 'hard',
        subType: allowPush ? 'shove_evacuation' : 'ladder_continuation',
        answerKind: allowPush ? 'action_path' : 'path', requiredClaims: actionClaims,
        question: campQuestion(allowPush),
        evaluator: allowPush ? actionPath('captain_1', gate, pushes) : createPathCaseEvaluator({
            actorId: 'captain_1', goalPredicate: (_, c) => sameCell(c, gate), goalDescription: '东门',
            ...safeWalk, requiredClaims: actionClaims,
        }),
    };
}

export const actionPaths = [
    harbor('A11_ferry_tide', '最后一班渡船·涨潮', at(26, 42), at(24, 41), true),
    harbor('A12_ferry_fog', '最后一班渡船·大雾', at(26, 42), at(23, 41), true),
    harbor('A13_ferry_bell', '最后一班渡船·鸣钟', at(23, 41), at(24, 41), false),
    camp('P13_camp_last_dash', '雪墙撤离·疾跑续步', false, at(12, 12), false),
    camp('P14_camp_breakout', '雪墙撤离·北哨', true, at(12, 10), true),
    camp('P15_camp_breakout', '雪墙撤离·换防', true, at(12, 12), false),
];
