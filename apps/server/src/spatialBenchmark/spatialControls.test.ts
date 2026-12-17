import assert from 'node:assert/strict';
import test from 'node:test';
import { findUnit } from '../Battle/World/World.js';
import { standaloneCases } from './cases/index.js';
import { at } from './cases/extreme/shared.js';
import type { Cell } from './cases/extreme/shared.js';
import { spatialCases } from './cases/spatial/index.js';
import { scaleControls } from './cases/spatial/controls.js';
import { compactWorldStateRepresentation } from './representations.js';
import { simulateShove } from './spatialSolver.js';
import type { ActionPathAnswer, SpatialAnswer } from './types.js';
import { buildBenchmarkWorld } from './worldBuilder.js';

function check(code: string) {
    const item = standaloneCases.find(c => c.id.startsWith(code + '_'))!;
    const world = buildBenchmarkWorld(item.scene);
    const truth = item.evaluator.solve(world);
    function grade(answer: SpatialAnswer) {
        return item.evaluator.evaluate(world, { solvable: true, answer, reasoning: '' }, truth);
    }
    return { item, world, truth, grade };
}

test('所有读图点集要求找全且不重复，逆序等价，不能用等长错误集合代替', () => {
    for (const c of spatialCases.filter(c => c.answerKind === 'point_set' && c.category !== 'macro_placement' && c.category !== 'coordination')) {
        const { truth, grade } = check(c.id.split('_')[0]!);
        const cells = truth.sampleOptimalAnswer as Cell[];
        assert.ok(grade(cells.toReversed()).passed, c.id);
        assert.ok(!grade([...cells, cells[0]!]).hardValid, c.id);
        assert.ok(!grade([...cells.slice(1), at(0, 0)]).hardValid, c.id);
        if (cells.length > 1) assert.ok(!grade(cells.slice(1)).hardValid, c.id);
    }
    assert.ok(check('R01').grade([at(10, 6), at(8, 5)]).passed);
    assert.ok(check('R02').grade([at(16, 8), at(15, 8)]).passed);
    assert.ok(check('R03').grade([at(12, 14)]).passed);
    assert.ok(check('R04').grade([at(10, 12), at(10, 13), at(10, 14)]).passed);
});

test('威胁交集与单重区互斥，爆炸存在共用圆心时不算分散，集合与避敌需择优', () => {
    const overlap = check('G01').truth.sampleOptimalAnswer as Cell[];
    const single = check('G02');
    assert.ok(single.grade([at(11, 13), at(11, 16)]).passed);
    assert.ok(!single.grade(overlap).passed);
    const spread = check('G03');
    assert.ok(!spread.grade(at(24, 42)).hardValid);
    assert.ok(spread.grade(at(21, 41)).passed);
    const meeting = check('G04');
    assert.ok(meeting.truth.legalCount > 1);
    assert.ok(meeting.grade(at(9, 13)).passed);
    const stay = check('G05').grade(at(11, 23));
    assert.ok(stay.hardValid && !stay.passed);
});

test('连通：仅邻接方式改变第三名单位是否被波及，拆错石块无法通过，泥沼封口会阻断队友', () => {
    const four = check('N01');
    const eight = check('N02');
    assert.deepEqual(four.item.scene, eight.item.scene);
    const direct = [at(2, 4), at(4, 3)];
    assert.ok(four.grade(direct).passed);
    assert.ok(!eight.grade(direct).passed);
    assert.ok(eight.grade([...direct, at(6, 5)]).passed);
    assert.ok(!check('N03').grade(at(4, 3)).hardValid);
    const bog = check('N04');
    assert.ok(bog.grade(at(14, 21)).passed);
    assert.ok(!bog.grade(at(15, 21)).hardValid);
});

test('协同：原地援护、召唤并列、差一点的交互与队友占位', () => {
    assert.ok(!check('K01').grade(at(4, 5)).hardValid);
    assert.equal(check('K02').truth.sampleOptimalClaims?.moveCost, 0);
    const summon = check('K03');
    assert.equal(summon.truth.optimalCount, 3);
    for (const y of [13, 14, 15]) assert.ok(summon.grade(at(11, y)).passed);
    const valve = check('K04');
    assert.equal(valve.truth.solvable, false);
    const move = findUnit(valve.world, 'hero_1').resources.MOVE!;
    move.current = move.max = 7;
    assert.equal(valve.item.evaluator.solve(valve.world).sampleOptimalClaims?.moveCost, 7);
    const lane = check('K05');
    assert.ok(lane.grade([at(4, 2), at(6, 3)]).passed);
    assert.ok(!lane.grade([at(4, 3), at(6, 3)]).hardValid);
});

test('移动：同一批信标按步行、直接跳跃和瞬移分别计算，不能落在已占格', () => {
    const walk = check('V01'), jump = check('V02'), blink = check('V03');
    assert.deepEqual(walk.item.scene, jump.item.scene);
    assert.deepEqual(jump.item.scene, blink.item.scene);
    const common = [at(9, 23), at(13, 24)];
    assert.ok(walk.grade([...common, at(14, 24)]).passed);
    assert.ok(jump.grade([...common, at(10, 22), at(12, 23)]).passed);
    assert.ok(blink.grade([...common, at(14, 24), at(10, 22), at(12, 23), at(10, 21), at(13, 21)]).passed);
});

test('帐篷：旋转使拐角更近，镜像和背离道路的入口不合格', () => {
    const fixed = check('M06'), rotate = check('M07'), road = check('M08');
    assert.deepEqual(fixed.item.scene, rotate.item.scene);
    assert.deepEqual(rotate.item.scene, road.item.scene);
    assert.ok(!fixed.grade(rotate.truth.sampleOptimalAnswer).hardValid);
    assert.ok(!road.grade(rotate.truth.sampleOptimalAnswer).hardValid);
    assert.ok(road.grade([at(5, 2), at(5, 3), at(5, 4), at(4, 2)]).passed);
    assert.ok(!rotate.grade([at(1, 4), at(2, 4), at(3, 4), at(1, 3)]).hardValid);
});

test('拆分对照：单次攻击的局部最优不满足撤离，推挤后和断桥后的起始状态对齐原题', () => {
    const full = check('A11').truth.sampleOptimalAnswer as ActionPathAnswer;
    const from = full.steps[full.actionIndex]!;
    assert.deepEqual({ ...findUnit(check('D01').world, 'hero_1').gridPosition }, from);
    assert.ok(check('D01').grade([at(23, 40), at(25, 39)]).passed);
    assert.ok(check('D02').grade(full.target).passed);
    const move = check('D03');
    assert.equal(move.truth.legalCount, 13);
    assert.equal(move.truth.sampleOptimalClaims?.moveCost, 1);
    const expensive = move.grade({ moveTo: from, target: full.target });
    assert.ok(expensive.hardValid && !expensive.passed);
    const relay = check('T06');
    const [a, b] = relay.truth.sampleOptimalAnswer as Cell[];
    const pushed = simulateShove(relay.world, 'first', a!, findUnit(relay.world, 'chief').gridPosition, 1, 'chief');
    assert.ok(check('D04').grade(pushed.endPos).passed);
    const after = check('D05');
    assert.ok(after.grade(b!).passed);
    assert.deepEqual({ ...findUnit(after.world, 'chief').gridPosition }, pushed.endPos);
    const crossing = check('D06');
    assert.deepEqual(crossing.world.terrain.surfaceEffects.find(s => s.name === '拆毁断口')!.cells,
        check('T12').truth.sampleOptimalAnswer);
    assert.equal(crossing.truth.sampleOptimalClaims?.moveCost, 5);
});

test('三种尺寸 × 两种密度：完整高度表确实进入发包，同一题干、合法集、最优集与命中事实', () => {
    const baseline = check('B01');
    const sizes: number[] = [];
    for (const c of scaleControls) {
        const world = buildBenchmarkWorld(c.scene);
        const packet = compactWorldStateRepresentation.render(world, { padding: c.scene.heightPadding });
        const state = JSON.parse(packet);
        assert.ok(state.battleMap.coversFullMap);
        assert.equal(state.units.length, sizes.length < 3 ? 5 : 17);
        sizes.push(Buffer.byteLength(packet));
        assert.equal(c.question, baseline.item.question);
        const truth = c.evaluator.solve(world);
        assert.deepEqual(truth.visual, baseline.truth.visual);
        assert.deepEqual(truth.sampleOptimalClaims, baseline.truth.sampleOptimalClaims);
        assert.deepEqual(truth.sampleOptimalAnswer, at(6, 4));
        assert.equal(truth.legalCount, 4);
        assert.equal(truth.optimalCount, 1);
    }
    assert.ok(sizes[0]! < sizes[1]! && sizes[1]! < sizes[2]!);
    assert.ok(sizes[3]! < sizes[4]! && sizes[4]! < sizes[5]!);
    for (const i of [0, 1, 2]) assert.ok(sizes[i + 3]! > sizes[i]!);
});
