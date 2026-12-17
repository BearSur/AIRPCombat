import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareAuthoring } from './authoring.js';
import { standaloneCases } from './cases/index.js';
import { makeUnit } from './cases/unitTemplates.js';
import { exportSceneSeedFromLog, mineBattleLogs } from './logMiner.js';
import { restoreMap } from './snapshotTerrain.js';
import { evaluateStepDanger } from './spatialSolver.js';
import { checkCatalogIds, verifySpatialCase } from './verifier.js';
import { buildBenchmarkWorld } from './worldBuilder.js';

function jsonl(events: unknown[]) {
    return events.map(e => JSON.stringify(e)).join('\n');
}

function scratch(t: test.TestContext) {
    const dir = mkdtempSync(join(tmpdir(), 'spatial-authoring-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('混合目录全量建索引，按内容去重，保留同场不同版本、无快照事件、行号、失败与续筛笔记', t => {
    const dir = scratch(t);
    const downloads = join(dir, 'downloads');
    const output = join(dir, 'output');
    mkdirSync(downloads);
    const events = [
        { type: 'battle_start', battleId: 'battle-1' },
        { type: 'tool_result', toolName: 'get_world_state', result: {} },
        { type: 'player_input', text: '跳上高地' },
        { type: 'tool_call', toolName: 'execute_operations', args: { operations: [{ calls: [{ tool: 'move_unit' }] }] } },
        { type: 'tool_progress', toolCallId: 'attempt' },
        { type: 'tool_result', toolCallId: 'attempt', toolName: 'execute_operations', isError: true, result: { status: 'failed' } },
        ...Array.from({ length: 10 }, () => ({ type: 'tool_call', toolName: 'issue_command', args: { instruction: '撤退' } })),
        { type: 'tool_result', toolName: 'query_area_targets', result: { results: [{ enemyCount: 3, allyCount: 0 }] } },
        { type: 'tool_call', toolName: 'submit_encounter', args: { mapId: 'camp', scene: '地形'.repeat(3000) } },
        { type: 'tool_progress', toolCallId: 'interrupted' },
    ];
    const path = join(downloads, 'a.jsonl');
    writeFileSync(path, jsonl(events) + '\n{');
    writeFileSync(join(downloads, 'b.jsonl'), jsonl(events) + '\n{');
    writeFileSync(join(downloads, 'short.jsonl'), jsonl(events.slice(0, 2)));
    writeFileSync(join(dir, 'empty.jsonl'), '');
    const dirs = [dir, downloads];
    const index = prepareAuthoring(dirs, output);
    assert.equal(index.length, 3);
    const log = index.find(row => row.fileName === 'a.jsonl')!;
    assert.equal(log.source.paths.length, 2);
    assert.equal(log.issueCommandCalls, 10);
    assert.deepEqual(log.missingStateLines, [2]);
    assert.deepEqual(log.malformedLines, [20]);
    assert.equal(log.worldStateCount, 0);
    assert.equal(log.status, '待筛');
    const id = log.source.id;
    const rows = readFileSync(join(output, 'timelines', id + '.jsonl'), 'utf8').trim().split('\n').map(row => JSON.parse(row));
    assert.deepEqual(rows.map(row => row.line), Array.from({ length: 20 }, (_, i) => i + 1).filter(i => i !== 5));
    assert.equal(rows.find(row => row.line === 6).error, true);
    assert.equal(rows.find(row => row.line === 17).data.results[0].enemyCount, 3);
    assert.equal(JSON.parse(readFileSync(join(output, rows.find(row => row.line === 18).detail), 'utf8')).scene.length, 6000);
    const review = join(output, 'reviews', id + '.md');
    writeFileSync(review, '进行中\n读到 L16');
    assert.equal(prepareAuthoring(dirs, output).find(row => row.source.id === id)?.status, '进行中');
    writeFileSync(review, '已完成\n改编跳跃题');
    writeFileSync(path, jsonl(events));
    const refreshed = prepareAuthoring(dirs, output);
    assert.equal(refreshed.find(row => row.source.id === id)?.status, '已完成');
    assert.equal(refreshed.find(row => row.fileName === 'a.jsonl')?.status, '待筛');
    assert.equal(readFileSync(review, 'utf8'), '已完成\n改编跳跃题');
});

test('快照索引与导出共用解析，旧高度、地形、回合和基本技能保留，缺失资源明确报错', t => {
    const dir = scratch(t);
    const file = join(dir, 'battle.jsonl');
    const unit = makeUnit({ id: 'hero', name: '战士', teamId: 'red', pos: { x: 0, y: 0 } });
    const state = {
        battleMap: { width: 4, height: 1, grids: [[0, 1, 2, 0].map(height => ({ height }))] },
        battleState: { phase: 'preparing', round: 0, turnIndex: null },
        units: [{ ...unit, skills: [{ id: 'basic_jump', kind: 'jump', name: '跳跃' }] }],
        terrainLegend: [
            { id: 'normal', symbol: '.' }, { id: 'deep_water', symbol: 'W', name: '深水' },
            { id: 'difficult', symbol: 'm', name: '泥地' }, { id: 'lava', symbol: 'l', name: '岩浆' },
        ],
        terrainRegions: [{ minX: 0, maxX: 3, minY: 0, maxY: 0, grid: '.Wml' }],
    };
    function world(text: string) {
        return { type: 'tool_result', toolName: 'get_world_state', result: { content: [{ text }], details: {} } };
    }
    writeFileSync(file, jsonl([world('{'), world(JSON.stringify(state)), world(JSON.stringify({ ...state, units: [{ id: 'hidden' }] }))]));
    const [log] = mineBattleLogs(dir);
    assert.deepEqual(log!.snapshotLines, [2, 3]);
    const rebuilt = buildBenchmarkWorld(exportSceneSeedFromLog(file));
    assert.equal(rebuilt.battleState.turnIndex, null);
    assert.equal(rebuilt.battleState.phase, 'preparing');
    assert.equal(rebuilt.units[0]?.skills[0]?.kind, 'jump');
    assert.deepEqual(rebuilt.battleMap.grids[0]?.map(cell => cell.height), [0, 1, 2, 0]);
    assert.equal(evaluateStepDanger(rebuilt, { x: 1, y: 0 }).blocked, true);
    assert.equal(evaluateStepDanger(rebuilt, { x: 2, y: 0 }).extraMoveCost, 1);
    assert.deepEqual(evaluateStepDanger(rebuilt, { x: 2, y: 0 }).dangerousHazards, []);
    assert.deepEqual(evaluateStepDanger(rebuilt, { x: 3, y: 0 }).dangerousHazards, ['岩浆']);
    assert.throws(() => exportSceneSeedFromLog(file, 1), /缺失属性或资源/);
});

test('局部高度不静默补齐，补图保留原始零高度，完整旧图不被同尺寸正式地图替换', () => {
    const partial = { width: 9, height: 15, heightRegions: [{ minX: 0, maxX: 1, minY: 0, maxY: 0, grid: 'y/x 0 1\n0: 0 3' }] };
    assert.throws(() => restoreMap(partial), /2\/135/);
    assert.throws(() => restoreMap(partial, 'valley'), /尺寸不符/);
    assert.deepEqual(restoreMap(partial, 'tavern'), {
        mapId: 'tavern', includeCatalogTerrain: false, extraElevations: [{ x: 0, y: 0, height: 0 }, { x: 1, y: 0, height: 3 }],
    });
    const grids = Array.from({ length: 15 }, () => Array.from({ length: 9 }, () => ({ height: 0 })));
    assert.deepEqual(restoreMap({ width: 9, height: 15, grids }), { width: 9, height: 15, elevations: [] });
});

test('出题校验拦截重复 ID、题型不符、漏验事实、无解题误收坐标', () => {
    const task = standaloneCases[0]!;
    assert.equal(checkCatalogIds([task, task], []).length, 1);
    assert.match(verifySpatialCase({ ...task, answerKind: 'point_pair' }).errors.join(), /格式/);
    assert.match(verifySpatialCase({ ...task, requiredClaims: ['hitEnemyIds'] }).errors.join(), /未参与判分/);
    const unsolvable = standaloneCases.find(c => !c.expectSolvable)!;
    const evaluator = { ...unsolvable.evaluator, evaluate: () => ({
        passed: true, hardValid: true, optimalHit: true, reasons: [], claimAccuracy: null, claimChecks: [],
    }) };
    assert.match(verifySpatialCase({ ...unsolvable, evaluator }).errors.join(), /越界/);
});
