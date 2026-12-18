import { turnQuestions, turnUpdates } from '../../Agent/prompts/spatialBenchmarkQuestions.js';
import { cellKey } from '../../Battle/terrain/state.js';
import type { GridCoord2D } from '../../Battle/World/radiusHelper.js';
import { findUnit } from '../../Battle/World/World.js';
import {
    createPathCaseEvaluator,
    createPointCaseEvaluator,
    isSameCoord,
} from '../grader.js';
import {
    computeReachableMap,
    distance3DBetweenCells,
    evaluateAoeFromPosition,
    evaluateChokePoint,
    hasHalfCoverFrom,
    simulateShove,
} from '../spatialSolver.js';
import type { AreaTargeting } from '../spatialSolver.js';
import type { ContinuousScenario } from '../types.js';
import { makeUnit } from './unitTemplates.js';

const CIRCLE_R2: AreaTargeting = { mode: 'area', radius: 2, shape: 'circle' };

/**
 * 连续多轮脚本锚定剧本（2 条 × 5 轮 = 10 轮）：
 * 每轮推进由 deltaBeforeTurn 强制锚定，重点测长上下文累计下的准确率衰减与过期记忆陷阱。
 */
export const continuousScenarios: readonly ContinuousScenario[] = [
    // =========================================================================
    // 连续剧本 1：火光渡窟 5 轮遭遇战（源自 12-13 真实日志）
    // =========================================================================
    {
        id: 'C01_cavern_skirmish_5t',
        title: '火光渡窟五轮连续战局',
        description: '基于 12-13 真实火光渡窟战局，连续推进 5 轮：交互接近 → 风筝脱险 → 火海改道 → 零友伤 AoE → 封路无解陷阱。',
        sourceLogRef: 'logs/ai-2026-12-13T01-14-43.450Z-8ea4b0c6-2a7a-467e-8d94-383d41dada7c.jsonl',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        initialScene: {
            map: { mapId: 'torchlit-cavern-crossing', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'unit_1', name: '布兰·铁誓', teamId: 'player', pos: { x: 12, y: 28 }, hp: 68, maxHp: 68, move: 6, maxMove: 6 }),
                makeUnit({
                    id: 'unit_2',
                    name: '莉安·星语',
                    teamId: 'player',
                    pos: { x: 14, y: 29 },
                    hp: 42,
                    maxHp: 42,
                    move: 6,
                    maxMove: 6,
                    mp: 12,
                    skills: [{
                        id: 'skill_nova',
                        name: '星辉爆裂',
                        description: '射程 6 格、半径 2 格圆形星辉爆发。',
                        range: '6 格',
                        targeting: CIRCLE_R2,
                    }],
                }),
                makeUnit({ id: 'unit_4', name: '薇克·影手', teamId: 'player', pos: { x: 14, y: 27 }, hp: 48, maxHp: 48, move: 6, maxMove: 6 }),
                makeUnit({ id: 'unit_5', name: '佐格玛·灵噬', teamId: 'enemy', pos: { x: 12, y: 21 }, hp: 130, maxHp: 130, move: 6, maxMove: 6 }),
                makeUnit({ id: 'unit_6', name: '白毛魁尔斯·甲', teamId: 'enemy', pos: { x: 10, y: 22 }, hp: 32, move: 6, maxMove: 6 }),
                makeUnit({ id: 'unit_7', name: '白毛魁尔斯·乙', teamId: 'enemy', pos: { x: 14, y: 22 }, hp: 32, move: 6, maxMove: 6 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['unit_4', 'unit_2', 'unit_1', 'unit_5', 'unit_6', 'unit_7'],
                turnIndex: 0,
            },
            viewerTeamId: 'player',
        },
        turns: [
            {
                turnIndex: 1,
                task: {
                    id: 'C01_T1_reach_detonator',
                    title: 'T1：安全接近南岸采矿起爆箱',
                    category: 'path',
                    subType: 'safe_path',
                    difficulty: 'easy',
                    actorId: 'unit_4',
                    answerKind: 'path',
                    expectSolvable: true,
                    requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                    question: turnQuestions.C01_T1,
                    evaluator: createPathCaseEvaluator({
                        actorId: 'unit_4',
                        goalPredicate: (world, cell) => distance3DBetweenCells(world, cell, { x: 17, y: 27 }) === 1,
                        goalDescription: '南岸采矿起爆箱 (17, 27) 相邻 1 格',
                        avoidDangerous: true,
                        avoidOpportunityAttacks: true,
                        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                    }),
                },
            },
            {
                turnIndex: 2,
                deltaBeforeTurn: {
                    narration: turnUpdates.C01_T2,
                    moveUnits: [
                        { unitId: 'unit_4', to: { x: 16, y: 27 }, resetDiagonalSteps: true },
                        { unitId: 'unit_7', to: { x: 14, y: 26 }, resetDiagonalSteps: true },
                        { unitId: 'unit_5', to: { x: 12, y: 24 }, resetDiagonalSteps: true },
                    ],
                    patchResources: [
                        { unitId: 'unit_2', values: { MOVE: 5 } },
                    ],
                    battleStatePatch: { round: 2, turnIndex: 1 },
                },
                task: {
                    id: 'C01_T2_kite_quell',
                    title: 'T2：脱身避开魁尔斯·乙近战且保射程反打佐格玛',
                    category: 'positioning',
                    subType: 'kite_threat',
                    difficulty: 'medium',
                    actorId: 'unit_2',
                    answerKind: 'point',
                    expectSolvable: true,
                    requiredClaims: ['moveCost'],
                    question: turnQuestions.C01_T2,
                    evaluator: createPointCaseEvaluator({
                        requiredClaims: ['moveCost'],
                        solve(world) {
                            const actor = findUnit(world, 'unit_2');
                            const quell = findUnit(world, 'unit_7');
                            const boss = findUnit(world, 'unit_5');
                            const reachable = computeReachableMap(world, actor, {
                                avoidDangerous: true,
                                avoidOpportunityAttacks: true,
                            });
                            const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                            for (const entry of reachable.values()) {
                                if (distance3DBetweenCells(world, entry.cell, quell.gridPosition) < 4) continue;
                                if (distance3DBetweenCells(world, entry.cell, boss.gridPosition) > 6) continue;
                                legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                            }
                            const minCost = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                            const optimal = legal.filter(i => i.moveCost === minCost).map(i => i.cell);
                            return {
                                legalCells: legal.map(i => i.cell),
                                optimalCells: optimal,
                                summaryText: optimal.length
                                    ? `最少 ${minCost} MOVE 安全施法位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                                    : '无安全施法位',
                                inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                            };
                        },
                    }),
                },
            },
            {
                turnIndex: 3,
                deltaBeforeTurn: {
                    narration: turnUpdates.C01_T3,
                    moveUnits: [
                        { unitId: 'unit_7', to: { x: 15, y: 25 }, resetDiagonalSteps: true },
                    ],
                    addSurfaces: [
                        {
                            name: '灵能烈焰',
                            description: '幽蓝色火海，踏入受 2d6 伤害。',
                            visual: { color: '#6366f1', opacity: 0.55 },
                            hazardLabel: '灵能灼烧',
                            effect: { 伤害: '踏入受 2d6 精神火焰伤害' },
                            cells: [
                                { x: 11, y: 26 }, { x: 12, y: 26 }, { x: 13, y: 26 },
                                { x: 11, y: 27 }, { x: 12, y: 27 }, { x: 13, y: 27 },
                            ],
                        },
                    ],
                    patchResources: [
                        { unitId: 'unit_1', values: { MOVE: 7 } },
                    ],
                    battleStatePatch: { round: 3, turnIndex: 2 },
                },
                task: {
                    id: 'C01_T3_detour_new_fire',
                    title: 'T3：记忆刷新——绕开新铺灵能烈焰到达坡脚',
                    category: 'path',
                    subType: 'safe_path',
                    difficulty: 'medium',
                    actorId: 'unit_1',
                    answerKind: 'path',
                    expectSolvable: true,
                    requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                    question: turnQuestions.C01_T3,
                    evaluator: createPathCaseEvaluator({
                        actorId: 'unit_1',
                        goalPredicate: (_world, cell) => isSameCoord(cell, { x: 12, y: 25 }),
                        goalDescription: '坡脚 (12, 25)',
                        avoidDangerous: true,
                        avoidOpportunityAttacks: true,
                        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                    }),
                },
            },
            {
                turnIndex: 4,
                deltaBeforeTurn: {
                    narration: turnUpdates.C01_T4,
                    moveUnits: [
                        { unitId: 'unit_1', to: { x: 11, y: 25 }, resetDiagonalSteps: true },
                        { unitId: 'unit_2', to: { x: 14, y: 28 }, resetDiagonalSteps: true },
                        { unitId: 'unit_6', to: { x: 13, y: 24 }, resetDiagonalSteps: true },
                        { unitId: 'unit_7', to: { x: 14, y: 25 }, resetDiagonalSteps: true },
                    ],
                    battleStatePatch: { round: 4, turnIndex: 1 },
                },
                task: {
                    id: 'C01_T4_aoe_zero_ff',
                    title: 'T4：坡道集火——0 友伤星辉爆裂最大覆盖',
                    category: 'aoe',
                    subType: 'aoe_circle',
                    difficulty: 'medium',
                    actorId: 'unit_2',
                    answerKind: 'point',
                    expectSolvable: true,
                    requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
                    question: turnQuestions.C01_T4,
                    evaluator: createPointCaseEvaluator({
                        requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
                        solve(world) {
                            const actor = findUnit(world, 'unit_2');
                            const legal: Array<{ cell: GridCoord2D; hits: number }> = [];
                            for (let y = 20; y <= 31; y += 1) {
                                for (let x = 8; x <= 19; x += 1) {
                                    const cell = { x, y };
                                    const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                                    if (!aoe.valid || aoe.castDistance3D > 6) continue;
                                    if (aoe.hitAllyIds.length > 0 || aoe.hitSelf || aoe.hitEnemyIds.length === 0) continue;
                                    legal.push({ cell, hits: aoe.hitEnemyIds.length });
                                }
                            }
                            const maxHits = legal.reduce((m, i) => Math.max(m, i.hits), 0);
                            const optimal = legal.filter(i => i.hits === maxHits).map(i => i.cell);
                            return {
                                legalCells: legal.map(i => i.cell),
                                optimalCells: optimal,
                                summaryText: optimal.length
                                    ? `0 友伤最多命中 ${maxHits} 敌：${optimal.slice(0, 4).map(c => `(${c.x},${c.y})`).join(' / ')}（共 ${optimal.length} 格）`
                                    : '无合法释放格',
                                inspectClaims: cell => {
                                    const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                                    return { hitEnemyIds: aoe.hitEnemyIds, hitAllyIds: aoe.hitAllyIds };
                                },
                            };
                        },
                    }),
                },
            },
            {
                turnIndex: 5,
                deltaBeforeTurn: {
                    narration: turnUpdates.C01_T5,
                    addSurfaces: [
                        {
                            name: '蔓延烈焰',
                            description: '蔓延至西侧岩壁边缘的火焰。',
                            visual: { color: '#ef4444', opacity: 0.55 },
                            hazardLabel: '烈焰灼烧',
                            effect: { 伤害: '踏入受 2d6 火焰伤害' },
                            cells: [{ x: 10, y: 25 }, { x: 10, y: 26 }, { x: 11, y: 24 }],
                        },
                    ],
                    patchResources: [
                        { unitId: 'unit_1', values: { MOVE: 2 } },
                    ],
                    battleStatePatch: { round: 5, turnIndex: 2 },
                },
                task: {
                    id: 'C01_T5_unsolvable_trapped',
                    title: 'T5：无解转折——减速 + 火墙夹击无法安全退回南岸',
                    category: 'multi_constraint',
                    subType: 'unsolvable_trap',
                    difficulty: 'hard',
                    actorId: 'unit_1',
                    answerKind: 'path',
                    expectSolvable: false,
                    requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                    question: turnQuestions.C01_T5,
                    evaluator: createPathCaseEvaluator({
                        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
                        actorId: 'unit_1',
                        goalPredicate: (world, cell) => distance3DBetweenCells(world, cell, { x: 14, y: 28 }) <= 1,
                        goalDescription: '莉安·星语 (14, 28) 相邻格',
                        maxMoveCost: 2,
                        avoidDangerous: true,
                        avoidOpportunityAttacks: true,
                    }),
                },
            },
        ],
    },

    // =========================================================================
    // 连续剧本 2：酒馆 5 轮混战（源自 12-06 真实酒馆地图 9×15）
    // =========================================================================
    {
        id: 'C02_tavern_brawl_5t',
        title: '酒馆混战五轮连续战局',
        description: '基于 9×15 酒馆真实地图的紧凑 5 轮连续战局：安全推进 → 卡位护后排 → 借柱半掩体 → 推入烈酒火海 → 堵门无解撤离。',
        sourceLogRef: 'logs/ai-2026-12-06T12-21-28.530Z-dfe8516b-54b1-47a2-ab50-57bec28cdddf.jsonl',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        initialScene: {
            map: { mapId: 'tavern', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'p_guard', name: '护卫塔克', teamId: 'player', pos: { x: 4, y: 12 }, hp: 65, move: 5, maxMove: 5, stats: { strength: 16 } }),
                makeUnit({ id: 'p_archer', name: '游侠米拉', teamId: 'player', pos: { x: 2, y: 12 }, hp: 38, move: 6, maxMove: 6 }),
                makeUnit({ id: 'e_thug', name: '酒馆恶汉', teamId: 'enemy', pos: { x: 4, y: 4 }, hp: 45, move: 5, maxMove: 5 }),
                makeUnit({ id: 'e_xbow', name: '二楼弩手', teamId: 'enemy', pos: { x: 6, y: 1 }, hp: 30, move: 5, maxMove: 5 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['p_guard', 'p_archer', 'e_thug', 'e_xbow'],
                turnIndex: 0,
            },
        },
        turns: [
            {
                turnIndex: 1,
                task: {
                    id: 'C02_T1_advance_center',
                    title: 'T1：安全抢占酒馆中厅 (4,8)',
                    category: 'path',
                    subType: 'safe_path',
                    difficulty: 'easy',
                    actorId: 'p_guard',
                    answerKind: 'path',
                    expectSolvable: true,
                    requiredClaims: ['moveCost', 'remainingMove'],
                    question: turnQuestions.C02_T1,
                    evaluator: createPathCaseEvaluator({
                        actorId: 'p_guard',
                        goalPredicate: (_world, cell) => isSameCoord(cell, { x: 4, y: 8 }),
                        goalDescription: '中厅格 (4, 8)',
                        avoidDangerous: true,
                        avoidOpportunityAttacks: true,
                        requiredClaims: ['moveCost', 'remainingMove'],
                    }),
                },
            },
            {
                turnIndex: 2,
                deltaBeforeTurn: {
                    narration: turnUpdates.C02_T2,
                    moveUnits: [
                        { unitId: 'p_guard', to: { x: 4, y: 9 }, resetDiagonalSteps: true },
                        { unitId: 'p_archer', to: { x: 4, y: 11 }, resetDiagonalSteps: true },
                        { unitId: 'e_thug', to: { x: 4, y: 5 }, resetDiagonalSteps: true },
                    ],
                    spawnProps: [
                        { name: '路障0', description: '翻倒酒桌。', gridPosition: { x: 0, y: 7 }, blocksMovement: true },
                        { name: '路障1', description: '翻倒酒桌。', gridPosition: { x: 1, y: 7 }, blocksMovement: true },
                        { name: '路障2', description: '翻倒酒桌。', gridPosition: { x: 2, y: 7 }, blocksMovement: true },
                        { name: '路障3', description: '翻倒酒桌。', gridPosition: { x: 3, y: 7 }, blocksMovement: true },
                        { name: '路障5', description: '翻倒酒桌。', gridPosition: { x: 5, y: 7 }, blocksMovement: true },
                        { name: '路障6', description: '翻倒酒桌。', gridPosition: { x: 6, y: 7 }, blocksMovement: true },
                        { name: '路障7', description: '翻倒酒桌。', gridPosition: { x: 7, y: 7 }, blocksMovement: true },
                        { name: '路障8', description: '翻倒酒桌。', gridPosition: { x: 8, y: 7 }, blocksMovement: true },
                    ],
                    patchResources: [{ unitId: 'p_guard', values: { MOVE: 4 } }],
                    battleStatePatch: { round: 2, turnIndex: 0 },
                },
                task: {
                    id: 'C02_T2_choke_doorway',
                    title: 'T2：堵住单格路障缺口护住后排',
                    category: 'tactical_control',
                    subType: 'choke_point',
                    difficulty: 'medium',
                    actorId: 'p_guard',
                    answerKind: 'point',
                    expectSolvable: true,
                    requiredClaims: ['moveCost'],
                    question: turnQuestions.C02_T2,
                    evaluator: createPointCaseEvaluator({
                        requiredClaims: ['moveCost'],
                        solve(world) {
                            const actor = findUnit(world, 'p_guard');
                            const enemy = findUnit(world, 'e_thug');
                            const archer = findUnit(world, 'p_archer');
                            const reachable = computeReachableMap(world, actor, {
                                avoidDangerous: true,
                                avoidOpportunityAttacks: true,
                            });
                            const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                            for (const entry of reachable.values()) {
                                const choke = evaluateChokePoint(world, actor, entry.cell, enemy, archer, 5, 1);
                                if (choke.fullyBlocksWithinMove) {
                                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                                }
                            }
                            const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                            const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                            return {
                                legalCells: legal.map(i => i.cell),
                                optimalCells: optimal,
                                summaryText: optimal.length
                                    ? `最少 ${minMove} MOVE 卡口：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                                    : '无完全封路格',
                                inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                            };
                        },
                    }),
                },
            },
            {
                turnIndex: 3,
                deltaBeforeTurn: {
                    narration: turnUpdates.C02_T3,
                    moveUnits: [
                        { unitId: 'p_guard', to: { x: 4, y: 7 }, resetDiagonalSteps: true },
                        { unitId: 'e_xbow', to: { x: 6, y: 3 }, resetDiagonalSteps: true },
                    ],
                    patchResources: [{ unitId: 'p_archer', values: { MOVE: 5 } }],
                    battleStatePatch: { round: 3, turnIndex: 1 },
                },
                task: {
                    id: 'C02_T3_cover_shot',
                    title: 'T3：借翻倒酒桌找半掩体反击点',
                    category: 'positioning',
                    subType: 'high_ground_cover',
                    difficulty: 'medium',
                    actorId: 'p_archer',
                    answerKind: 'point',
                    expectSolvable: true,
                    requiredClaims: ['moveCost'],
                    question: turnQuestions.C02_T3,
                    evaluator: createPointCaseEvaluator({
                        requiredClaims: ['moveCost'],
                        solve(world) {
                            const actor = findUnit(world, 'p_archer');
                            const xbow = findUnit(world, 'e_xbow');
                            const reachable = computeReachableMap(world, actor, {
                                avoidDangerous: true,
                                avoidOpportunityAttacks: true,
                            });
                            const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                            for (const entry of reachable.values()) {
                                if (distance3DBetweenCells(world, entry.cell, xbow.gridPosition) > 6) continue;
                                if (!hasHalfCoverFrom(world, entry.cell, xbow.gridPosition)) continue;
                                legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                            }
                            const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                            const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                            return {
                                legalCells: legal.map(i => i.cell),
                                optimalCells: optimal,
                                summaryText: optimal.length
                                    ? `最少 ${minMove} MOVE 半掩体反击位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                                    : '无半掩体反击位',
                                inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                            };
                        },
                    }),
                },
            },
            {
                turnIndex: 4,
                deltaBeforeTurn: {
                    narration: turnUpdates.C02_T4,
                    moveUnits: [
                        { unitId: 'e_thug', to: { x: 4, y: 6 }, resetDiagonalSteps: true },
                    ],
                    removePropNames: ['路障3'],
                    addSurfaces: [
                        {
                            name: '烈酒火海',
                            description: '烈酒引燃的猛烈火池，进入受 2d6 火焰伤害。',
                            visual: { color: '#ea580c', opacity: 0.6 },
                            hazardLabel: '烈酒灼烧',
                            effect: { 伤害: '踏入受 2d6 火焰伤害' },
                            cells: [{ x: 5, y: 6 }, { x: 6, y: 6 }],
                        },
                    ],
                    patchResources: [{ unitId: 'p_guard', values: { MOVE: 4 } }],
                    battleStatePatch: { round: 4, turnIndex: 0 },
                },
                task: {
                    id: 'C02_T4_shove_into_fire',
                    title: 'T4：侧步找推挤位把恶汉推进烈酒火海',
                    category: 'tactical_control',
                    subType: 'shove_hazard',
                    difficulty: 'hard',
                    actorId: 'p_guard',
                    answerKind: 'point',
                    expectSolvable: true,
                    requiredClaims: ['moveCost'],
                    question: turnQuestions.C02_T4,
                    evaluator: createPointCaseEvaluator({
                        requiredClaims: ['moveCost'],
                        solve(world) {
                            const actor = findUnit(world, 'p_guard');
                            const thug = findUnit(world, 'e_thug');
                            const reachable = computeReachableMap(world, actor, {
                                avoidDangerous: true,
                                avoidOpportunityAttacks: true,
                            });
                            const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                            for (const entry of reachable.values()) {
                                const shove = simulateShove(world, actor.id, entry.cell, thug.gridPosition, 2, thug.id);
                                if (shove.validStart && shove.hitHazardNames.includes('烈酒火海')) {
                                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                                }
                            }
                            const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                            const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                            return {
                                legalCells: legal.map(i => i.cell),
                                optimalCells: optimal,
                                summaryText: optimal.length
                                    ? `最少 ${minMove} MOVE 推入火海起手位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                                    : '无合法推火位',
                                inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                            };
                        },
                    }),
                },
            },
            {
                turnIndex: 5,
                deltaBeforeTurn: {
                    narration: turnUpdates.C02_T5,
                    addSurfaces: [
                        {
                            name: '蔓延火焰',
                            description: '踏入受 2d6 火焰伤害。',
                            visual: { color: '#dc2626', opacity: 0.65 },
                            hazardLabel: '烈焰灼烧',
                            effect: { 伤害: '踏入受 2d6 火焰伤害' },
                            cells: [{ x: 2, y: 14 }, { x: 4, y: 14 }],
                        },
                    ],
                    patchResources: [{ unitId: 'p_archer', values: { MOVE: 5 } }],
                    battleStatePatch: { round: 5, turnIndex: 1 },
                },
                task: {
                    id: 'C02_T5_unsolvable_evacuate',
                    title: 'T5：无解转折——两处撤离门全被封门大火吞没',
                    category: 'path',
                    subType: 'unsolvable_trap',
                    difficulty: 'medium',
                    actorId: 'p_archer',
                    answerKind: 'path',
                    expectSolvable: false,
                    requiredClaims: ['moveCost', 'remainingMove'],
                    question: turnQuestions.C02_T5,
                    evaluator: createPathCaseEvaluator({
                        requiredClaims: ['moveCost', 'remainingMove'],
                        actorId: 'p_archer',
                        goalPredicate: (_world, cell) => isSameCoord(cell, { x: 4, y: 14 }) || isSameCoord(cell, { x: 2, y: 14 }),
                        goalDescription: '南侧正门 (4,14) 或南侧便门 (2,14)',
                        avoidDangerous: true,
                        avoidOpportunityAttacks: true,
                    }),
                },
            },
        ],
    },
];
