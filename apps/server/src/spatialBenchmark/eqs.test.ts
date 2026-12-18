import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareRuns } from './eqs/compare.js';
import { loadRunResults } from './report.js';
import { runSpatialBenchmark } from './runner.js';
import { getAssistProfile } from './assistProfiles.js';
import { board } from './cases/spatial/common.js';
import { at, unit } from './cases/extreme/shared.js';
import { standaloneCases } from './cases/index.js';
import { examples } from './eqs/examples.js';
import { gradeExample, scenes, shortId } from './eqs/offline.js';
import { runTactic } from './eqs/presets.js';
import { search } from './eqs/search.js';
import { getMapRepresentation } from './representations.js';
import { applyWorldDelta, buildBenchmarkWorld } from './worldBuilder.js';

function scene(code: string) {
    return buildBenchmarkWorld(standaloneCases.find(t => shortId(t.id) === code)!.scene);
}

test('逐题执行手工翻译的空间查询，首选方案、无解与过程事实交给原判题器', () => {
    const checked = new Set<string>();
    for (const { task, world, viewer } of scenes()) {
        if (!examples[shortId(task.id)]) continue;
        const { id, ok, grade } = gradeExample(task, world, viewer);
        assert.ok(ok, id + JSON.stringify(grade));
        assert.ok(!checked.has(id));
        checked.add(id);
    }
    assert.deepEqual(checked, new Set(Object.keys(examples)));
});

test('同终点比较保留两条路线，安全约束和预算独立，禁止格不能先走后过滤', () => {
    const world = scene('P01');
    const query = { unitId: 'hero_1', destinations: [at(6, 4)] };
    const routes = search(world, { ...query, risk: 'compare', limit: 2 }).candidates;
    assert.deepEqual(routes.map(c => [c.moveCost, c.remainingMove, c.hazards]), [[5, 5, ['燃火油池']], [9, 1, []]]);
    const detour = search(world, { ...query, risk: 'fast', avoidSteps: [at(3, 4)] }).candidates[0]!;
    assert.ok(!detour.steps.some(c => c.x === 3 && c.y === 4));
    assert.deepEqual(search(world, { ...query, maxMove: 8 }).routeIssue, { needed: 9, shortBy: 1 });
    assert.deepEqual(search(scene('P11'), { unitId: 'hero_1', ...examples.P11 }).routeIssue, { needed: 5, shortBy: 1 });
    const fire = search(scene('P03'), { unitId: 'runner_1', ...examples.P03 });
    assert.equal(fire.status, 'noneWithinConstraints');
    assert.equal(fire.routeIssue?.rejectedRouteCost, 6);
});

test('卡位仅试算，不改占位、斜步或资源。下回合不沿用当前斜步进度', () => {
    const world = scene('T01');
    const before = JSON.stringify(world);
    const { query, result } = runTactic(world, {
        unitId: 'tank_1', intent: { kind: 'guard', enemyId: 'assassin_1', protectId: 'healer_1', budget: 5, range: 1 },
    });
    assert.equal(result.before?.moveCost, 5);
    assert.equal(result.feasible, 4);
    assert.deepEqual(result.candidates[0]!.moveTo, at(4, 8));
    assert.ok(result.candidates.every(c => c.approach?.blockedWithinBudget && !c.approach.forcesMyOA));
    assert.deepEqual(search(world, query), result);
    assert.equal(JSON.stringify(world), before);
});

test('敌人必须触发队友的借机并不代表必须触发我的，停留在威胁区也不会触发', () => {
    const world = buildBenchmarkWorld(board(8, 4, [
        unit('me', '我', 0, 3, 4), unit('ally', '护卫', 1, 2, 4),
        unit('mage', '法师', 6, 1, 4), unit('foe', '刺客', 1, 1, 4, 'enemy'),
    ]));
    const approach = { enemyId: 'foe', targetId: 'mage', budget: 4, range: 1 };
    const query = { unitId: 'me', approach, risk: 'fast' };
    const current = search(world, { ...query, movement: 'stay' });
    assert.equal(current.before?.avoidingActorCost, 4);
    const moved = search(world, { ...query, destinations: [at(0, 1)], approach: { ...approach, require: 'forcesMyOA' } });
    assert.equal(moved.candidates[0]?.approach?.forcesMyOA, true);
    const staying = search(world, { ...query, destinations: [at(0, 1)], approach: { ...approach, range: 5 } });
    assert.equal(staying.candidates[0]?.approach?.avoidingActorCost, 0);
});

test('站位与瞄准联合搜索，limit=1 也不会在验证范围前筛掉唯一解', () => {
    const world = scene('A07');
    const r = search(world, { unitId: 'hero_1', ...examples.A07, limit: 1 });
    assert.equal(r.evaluatedRoutes, 75);
    assert.equal(r.feasible, 1);
    assert.deepEqual(r.candidates[0]?.moveTo, at(24, 39));
    assert.deepEqual(r.candidates[0]?.shot?.target, at(26, 40));
    const many = search(scene('A01'), { unitId: 'unit_5', ...examples.A01, limit: 3 });
    assert.equal(many.feasible, 571);
    assert.equal(many.candidates.length, 3);
    assert.equal(many.omitted, 568);
});

test('范围按移动后的自身判定，推挤区分施力者、目标和落点', () => {
    const world = scene('P01');
    const result = search(world, { unitId: 'hero_1', destinations: [at(2, 4)],
        area: { shape: 'circle', radius: 0, range: 1, aimAt: at(1, 4), avoidAllies: true } });
    assert.equal(result.candidates[0]?.shot?.hitSelf, false);
    const shove = search(scene('D04'), examples.D04);
    assert.deepEqual(shove.candidates[0]?.moveTo, at(17, 18));
    assert.deepEqual(shove.candidates[0]?.shove?.endPos, at(15, 20));
    assert.equal(shove.candidates[0]?.shove?.targetId, 'chief');
});

test('基线隔离，阵营工具拒绝代敌行动，摘要不暴露隐藏规则或敌方资源', async () => {
    const world = scene('T01');
    const team = world.units[0]!.teamId;
    const enemy = world.units.find(u => u.id === 'assassin_1')!;
    world.terrain.props[0]!.hiddenRules.set('secret', 'secret123');
    assert.equal(getAssistProfile('none').createTools(world).length, 0);
    assert.equal(getAssistProfile('engine_tools').createTools(world).length, 3);
    const tools = getAssistProfile('eqs').createTools(world, team);
    const tool = tools.find(t => t.name === 'eqs_search')!;
    await assert.rejects(tool.execute('forbidden', { unitId: enemy.id }), /己方/);
    const query = { unitId: 'tank_1', ...examples.T01 };
    const run = async () => (await tool.execute('ok', query)).details;
    const actual = await run();
    assert.deepEqual(actual, search(world, query, team));
    const render = () => getMapRepresentation('eqs_brief').render(world, { viewerTeamId: team });
    const brief = render();
    assert.doesNotMatch(brief, /secret123|hiddenRules/);
    assert.deepEqual(JSON.parse(brief).possibleGaps, [at(4, 7)]);
    enemy.resources.MOVE!.current = 0;
    assert.equal(render(), brief);
    assert.deepEqual(await run(), actual);
    applyWorldDelta(world, { narration: '刺客已经接近', moveUnits: [{ unitId: enemy.id, to: at(4, 9) }] });
    assert.notEqual(render(), brief);
    assert.notDeepEqual(await run(), actual);
});

test('未知参数、错配偏好和超出工作上限应报错，不能返回无解', () => {
    const world = scene('P01');
    const ask = (options: object) => search(world, { unitId: 'hero_1', ...options });
    assert.throws(() => ask({ limits: 1 }), /参数错误/);
    assert.throws(() => ask({ limit: 0 }), /参数错误/);
    assert.throws(() => ask({ orderBy: ['delay'] }), /approach/);
    assert.throws(() => ask({ distances: [{ to: 'orc_1', min: 3, max: 1 }] }), /下界/);
    assert.throws(() => ask({ destinations: [at(50, 50)] }), /超出地图/);
    assert.throws(() => ask({ area: { shape: 'circle', range: 40, radius: 20 } }), /未完成搜索/);
});

test('五种预设展开后可复用同一个查询，阵营和风险限制继续生效', async () => {
    const world = scene('P01');
    const tool = getAssistProfile('eqs').createTools(world, world.units[0]!.teamId)
        .find(t => t.name === 'eqs_tactic')!;
    for (const intent of [
        { kind: 'close', targetId: 'orc_1', within: 2 },
        { kind: 'retreat', enemyId: 'orc_1', atLeast: 4 },
        { kind: 'guard', enemyId: 'orc_1', protectId: 'hero_1', budget: 3, range: 1 },
        { kind: 'kite', enemyId: 'orc_1', budget: 2, range: 1, myRange: 6 },
        { kind: 'blast', targetId: 'orc_1', radius: 1, range: 4 },
    ]) {
        const { details } = await tool.execute('test', { unitId: 'hero_1', intent });
        const { query, result } = details as ReturnType<typeof runTactic>;
        assert.deepEqual(search(world, query), result);
        assert.ok(result.candidates.length);
        assert.ok(result.candidates.every(c => !c.hazards.length && !c.opportunityAttackers.length));
    }
});

test('对照报告按题号配对并拒绝错组，缺失用量不当成节省', async t => {
    const logRoot = mkdtempSync(join(tmpdir(), 'eqs-pairs-'));
    t.after(() => rmSync(logRoot, { recursive: true, force: true }));
    const { runDir } = await runSpatialBenchmark({
        mode: 'dry-run', standaloneCases: standaloneCases.slice(0, 3), logRoot, assistId: 'eqs',
        representationId: 'eqs_brief',
    });
    const base = loadRunResults(runDir);
    const variant = structuredClone(base);
    variant.results.reverse().pop();
    assert.throws(() => compareRuns(base, variant), /题量/);
    assert.equal(compareRuns(base, variant, true).baseline.pairedUsage, null);
    base.meta.mode = variant.meta.mode = 'live';
    for (const r of [...base.results, ...variant.results]) r.usage.totalTokens = 9;
    variant.results[0]!.usage.failedCalls = 1;
    variant.results[1]!.passed = false;
    const report = compareRuns(base, variant, true);
    assert.equal(report.measuredPairs, 1);
    assert.equal(report.baseline.pairedUsage?.total, 9);
    assert.equal(report.total, 2);
    assert.deepEqual(report.regressions, [variant.results[1]!.caseId]);
    variant.meta.thinkingLevel = 'different';
    assert.throws(() => compareRuns(base, variant, true), /对照参数/);
});
