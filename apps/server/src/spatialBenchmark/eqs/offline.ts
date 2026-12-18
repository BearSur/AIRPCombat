import type { World } from '../../Battle/World/World.js';
import { continuousScenarios, standaloneCases } from '../cases/index.js';
import type { ModelSpatialResponse, SpatialTaskSpec } from '../types.js';
import { applyWorldDelta, buildBenchmarkWorld } from '../worldBuilder.js';
import { examples } from './examples.js';
import { runTactic } from './presets.js';
import { perceive } from './perception.js';
import { search, type Candidate } from './search.js';

export function shortId(id: string) {
    return id.split('_').slice(0, id.startsWith('C') ? 2 : 1).join('_');
}

export function* scenes() {
    for (const task of standaloneCases) {
        yield { task, world: buildBenchmarkWorld(task.scene), viewer: task.scene.viewerTeamId };
    }
    for (const scenario of continuousScenarios) {
        const world = buildBenchmarkWorld(scenario.initialScene);
        for (const turn of scenario.turns) {
            if (turn.deltaBeforeTurn) applyWorldDelta(world, turn.deltaBeforeTurn);
            yield { task: turn.task, world, viewer: scenario.initialScene.viewerTeamId };
        }
    }
}

function response(task: SpatialTaskSpec, candidate?: Candidate): ModelSpatialResponse {
    if (!candidate) return { solvable: false, answer: null, reasoning: '约束内无解' };
    const { shot, shove, moveTo, steps, moveCost, remainingMove, hazards, opportunityAttackers, fallDamageDice } = candidate;
    const id = shortId(task.id);
    const returnAim = task.answerKind === 'point' && shot && examples[id]?.movement === 'stay';
    const point = returnAim ? shot!.target : id === 'D04' ? shove!.endPos : moveTo;
    const answer = task.answerKind === 'path' ? { steps }
        : task.answerKind === 'point_pair' ? { moveTo, target: shot!.target } : point;
    return {
        solvable: true, answer, reasoning: '按题面条件选取首个方案',
        claims: {
            moveCost, remainingMove, hazards, opportunityAttackers, fallDamageDice,
            groundHeight: returnAim ? shot!.targetHeight : candidate.groundHeight,
            hitEnemyIds: shot?.hitEnemyIds, hitAllyIds: shot?.hitAllyIds, coveredPropNames: shot?.coveredPropNames,
        },
    };
}

export function gradeExample(task: SpatialTaskSpec, world: World, viewer?: string) {
    const id = shortId(task.id);
    const intent = examples[id];
    if (!intent || !(intent.unitId ?? task.actorId)) throw new Error('无离线查询样例：' + task.id);
    const query = { unitId: task.actorId, ...intent };
    const start = performance.now();
    const result = search(world, query, viewer);
    const ms = performance.now() - start;
    const answer = response(task, result.candidates[0]);
    const truth = task.evaluator.solve(world);
    const grade = task.evaluator.evaluate(world, answer, truth);
    for (const alternative of result.candidates.slice(1)) {
        const other = task.evaluator.evaluate(world, response(task, alternative), truth);
        if (!other.hardValid || (other.claimAccuracy ?? 1) !== 1) {
            throw new Error(id + ' 备选方案或事实未通过核验：' + JSON.stringify([other.reasons, other.claimChecks]));
        }
    }
    return { id, query, result, ms, grade, ok: grade.passed && (grade.claimAccuracy ?? 1) === 1 };
}

export function runOffline(flags: Record<string, string>) {
    const check = flags.check !== undefined;
    if (flags.query && flags.tactic) throw new Error('请选择 --query 或 --tactic');
    if (check && (flags.query || flags.tactic)) throw new Error('--check 只核验预设的题面条件，不能覆盖查询');
    if ((flags.query || flags.tactic) && !flags.case) throw new Error('自定义查询需要 --case');
    let total = 0, passed = 0, milliseconds = 0;
    for (const { task, world, viewer } of scenes()) {
        const id = shortId(task.id);
        if (flags.case ? flags.case !== task.id && flags.case !== id
            : check ? !examples[id] : !['P01', 'T01', 'A07'].includes(id)) continue;
        total++;
        if (check) {
            const { ok, ms, result, grade } = gradeExample(task, world, viewer);
            milliseconds += ms;
            if (ok) passed++;
            console.log(ok ? 'OK' : 'FAIL', id, task.title, result.feasible, '组', ms.toFixed(1), 'ms',
                ok ? '' : JSON.stringify([grade.reasons, grade.claimChecks]));
        } else {
            if (!flags.query && !flags.tactic && !examples[id]) throw new Error('该场景没有预设，请用 --query 传入 JSON');
            const query: unknown = flags.query ? JSON.parse(flags.query)
                : { unitId: task.actorId, ...examples[id], ...(id === 'P01' && { risk: 'compare' }) };
            const output = flags.tactic ? runTactic(world, JSON.parse(flags.tactic), viewer)
                : { query, result: search(world, query, viewer) };
            console.log(JSON.stringify({
                id, title: task.title, ...(flags.brief && { brief: perceive(world, viewer) }), ...output,
            }, null, 2));
        }
    }
    if (!total) throw new Error('未知题目：' + flags.case);
    if (check) console.log(`离线查询及事实核对通过 ${passed}/${total}，查询合计 ${milliseconds.toFixed(1)} ms（不含判题，无模型调用）`);
    return check && total !== passed ? 1 : 0;
}
