import assert from 'node:assert/strict';
import test from 'node:test';
import { findUnit } from '../Battle/World/World.js';
import { extremeCases } from './cases/extreme/index.js';
import { at, reposition, safeWalk, scene, unit } from './cases/extreme/shared.js';
import { parseModelSpatialResponse } from './grader.js';
import { compactWorldStateRepresentation } from './representations.js';
import { computeReachableMap, computeReachableStates, distance3DBetweenCells, findBestConstrainedPath, sameCell } from './spatialSolver.js';
import type { ActionPathAnswer, ModelSpatialClaims, SpatialAnswer } from './types.js';
import { buildBenchmarkWorld } from './worldBuilder.js';

function exercise(code: string) {
    const item = extremeCases.find(c => c.id.startsWith(code + '_'))!;
    const world = buildBenchmarkWorld(item.scene);
    const truth = item.evaluator.solve(world);
    function grade(answer: SpatialAnswer, claims?: ModelSpatialClaims) {
        return item.evaluator.evaluate(world, { solvable: true, answer, reasoning: '', claims }, truth);
    }
    return { item, world, truth, grade };
}

test('完整行动路径必须指明有效的出手时机和目标，保留起点行动', () => {
    const steps = [at(1, 2), at(2, 2)];
    const parse = (actionIndex: unknown, target: unknown) => parseModelSpatialResponse(
        JSON.stringify({ solvable: true, answer: { steps, actionIndex, target } }), 'action_path');
    for (const index of [undefined, -1, 2, 0.5]) assert.equal(parse(index, at(1, 3)).ok, false);
    assert.equal(parse(1, null).ok, false);
    const legal = parse(0, at(1, 3));
    assert.ok(legal.ok);
    assert.deepEqual(legal.response.answer, { steps, actionIndex: 0, target: at(1, 3) });
});

test('渡船：斜步不得在施法后重置，换友军后旧方案失效，另一版放宽 1 MOVE 恢复可解', () => {
    const a = exercise('A11');
    const answer = a.truth.sampleOptimalAnswer as ActionPathAnswer;
    assert.deepEqual(answer.steps[answer.actionIndex], at(22, 38));
    assert.deepEqual(answer.target, at(23, 40));
    assert.equal(a.truth.sampleOptimalClaims?.moveCost, 10);
    const nearMiss = {
        steps: [at(24, 42), at(23, 42), at(22, 42), at(21, 41), at(21, 40), at(21, 39), at(22, 38), at(23, 37), at(22, 36)],
        actionIndex: 7, target: at(23, 38),
    };
    assert.match(a.grade(nearMiss).reasons.join(), /超过/);
    assert.equal(a.grade({ ...answer, target: at(25, 38) }).hardValid, false);
    const b = exercise('A12');
    assert.equal((b.truth.sampleOptimalAnswer as ActionPathAnswer).actionIndex, 0);
    assert.equal(b.grade(answer).hardValid, false);
    const c = exercise('A13');
    assert.equal(c.truth.solvable, false);
    findUnit(c.world, 'hero_1').resources.MOVE!.current = 11;
    assert.equal(c.item.evaluator.solve(c.world).sampleOptimalClaims?.moveCost, 11);
});

test('北梯：推后重算借机，保留合法但较慢的绕路与斜步历史对照', () => {
    const a = exercise('P13');
    assert.equal(a.truth.solvable, false);
    a.world.battleState.turnDiagonalSteps = {};
    assert.equal(a.item.evaluator.solve(a.world).sampleOptimalClaims?.moveCost, 12);
    const b = exercise('P14');
    const answer = b.truth.sampleOptimalAnswer as ActionPathAnswer;
    assert.equal(b.truth.sampleOptimalClaims?.moveCost, 10);
    assert.equal(b.grade({ ...answer, actionIndex: 0 }).hardValid, false);
    const slow = b.grade({ ...answer, steps: [at(10, 14), at(10, 13), at(10, 12), ...answer.steps.slice(2)] });
    assert.equal(slow.hardValid, true);
    assert.equal(slow.passed, false);
    assert.equal(exercise('P15').truth.solvable, false);
});

test('接力推挤：甲省步导致总成本更高，交换次序非法，并列时两解都接受', () => {
    const greedy = [at(15, 20), at(17, 17)];
    const detour = [at(17, 18), at(14, 20)];
    const a = exercise('T06');
    assert.equal(a.grade(greedy).hardValid, true);
    assert.equal(a.grade(greedy).passed, false);
    assert.equal(a.grade(detour).passed, true);
    assert.equal(a.grade(detour.toReversed()).hardValid, false);
    assert.equal(exercise('T07').grade(greedy).passed, true);
    const tie = exercise('T08');
    assert.equal(tie.truth.optimalCount, 2);
    assert.ok(tie.grade(greedy).passed && tie.grade(detour).passed);
});

test('追猎：在每个合法拦截格逐一放置逃跑者、独立寻路核对最坏代价', () => {
    const { world, truth, grade } = exercise('T09');
    assert.equal(truth.legalCount, 4);
    for (const [x, y, cost] of [[6, 11, 12], [6, 12, 11], [6, 13, 10], [7, 13, 9]] as const) {
        const stand = at(x, y);
        const next = reposition(world, { hunter: stand });
        const replies = computeReachableMap(next, findUnit(next, 'runner'), {
            avoidDangerous: true, allowJump: true, maxOpportunityAttacks: 1,
        });
        let worst = 0;
        for (const { cell } of replies.values()) {
            assert.ok(!sameCell(cell, at(6, 10)) && !sameCell(cell, at(6, 11)));
            const after = reposition(next, { runner: cell });
            const route = findBestConstrainedPath(after, findUnit(after, 'hunter'),
                c => distance3DBetweenCells(after, c, cell) === 1, { ...safeWalk, maxMoveCost: 12 });
            assert.ok(route);
            worst = Math.max(worst, route.moveCost);
        }
        assert.equal(worst, cost);
        const outcome = grade(stand, { worstPursuitCost: cost });
        assert.equal(outcome.hardValid, true);
        assert.equal(outcome.passed, cost === 9);
        assert.equal(outcome.claimAccuracy, 0.5);
    }
    assert.equal(exercise('T10').truth.sampleOptimalClaims?.worstPursuitCost, 10);
    assert.equal(exercise('T11').truth.solvable, false);
});

test('斜步两种状态都保留，借机次数预算限制重复穿越', () => {
    const board = scene('snowbound-watch-camp', [unit('m', '跑者', 0, 1, 8), unit('a', '甲', 1, 0, 0, 'enemy'),
        unit('b', '乙', 5, 0, 0, 'enemy')]);
    board.map = { width: 8, height: 2 };
    const world = buildBenchmarkWorld(board);
    const actor = findUnit(world, 'm');
    const states = computeReachableStates(world, actor, { maxOpportunityAttacks: 1 });
    const variants = states.filter(e => sameCell(e.cell, at(3, 1)));
    assert.equal(new Set(variants.map(e => e.endDiagonalSteps % 2)).size, 2);
    assert.ok(!states.some(e => sameCell(e.cell, at(7, 1))));
    assert.ok(computeReachableMap(world, actor, { maxOpportunityAttacks: 2 }).has('7,1'));
});

test('拆桥：可交换板序，重卫绕路更远仍会被斥候抢先，伤员预算改变可行性', () => {
    const a = exercise('T12');
    const pair = [at(23, 34), at(24, 34)];
    assert.equal(a.grade(pair.toReversed(), { guardCost: 6, scoutCost: 6 }).claimAccuracy, 1);
    assert.equal(a.grade(pair.toReversed()).passed, true);
    const trap = a.grade([at(23, 35), at(24, 35)], { guardCost: 7, scoutCost: 5 });
    assert.ok(trap.hardValid && !trap.passed);
    assert.equal(trap.claimAccuracy, 1);
    assert.equal(exercise('T13').grade(pair).hardValid, false);
});

test('刚性部署：敌方预算每增 1，合法阵型从 10 组减至 1 组再归零，旧阵型和镜像均不能冒充', () => {
    const a = exercise('M03');
    const b = exercise('M04');
    assert.deepEqual([a.truth.legalCount, b.truth.legalCount, exercise('M05').truth.legalCount], [10, 1, 0]);
    assert.equal(b.grade(a.truth.sampleOptimalAnswer).hardValid, false);
    const [first, second, medic, archer, mage, porter] = b.truth.sampleOptimalAnswer as ReturnType<typeof at>[];
    assert.equal(b.grade([second!, first!, medic!, mage!, archer!, porter!]).hardValid, false);
});

test('新题的模型发包覆盖各单位行动范围，关键地形与阻挡可见', () => {
    for (const c of extremeCases) {
        const world = buildBenchmarkWorld(c.scene);
        const raw = compactWorldStateRepresentation.render(world, { padding: c.scene.heightPadding });
        const { battleMap } = JSON.parse(raw);
        for (const u of world.units) {
            const { x, y } = u.gridPosition;
            const radius = u.resources.MOVE!.current;
            assert.ok(battleMap.heightRegions.some((r: { minX: number; maxX: number; minY: number; maxY: number }) =>
                r.minX <= Math.max(0, x - radius) && r.maxX >= Math.min(battleMap.width - 1, x + radius)
                && r.minY <= Math.max(0, y - radius) && r.maxY >= Math.min(battleMap.height - 1, y + radius)), c.id);
        }
        if (c.subType === 'adversarial_pursuit') assert.match(raw, /塌方巨岩/);
        if (c.subType === 'sector_evacuation') assert.match(raw, /副冷凝罐/);
        if (c.subType === 'rigid_deployment') assert.ok(battleMap.coversFullMap);
    }
});
