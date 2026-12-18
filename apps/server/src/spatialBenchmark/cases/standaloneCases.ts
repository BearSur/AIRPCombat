import { battleQuestions } from '../../Agent/prompts/spatialBenchmarkQuestions.js';
import { spatialCases } from './spatial/index.js';
import { extremeCases } from './extreme/index.js';
import { cellKey } from '../../Battle/terrain/state.js';
import { getCellHeight } from '../../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../../Battle/World/radiusHelper.js';
import { findUnit } from '../../Battle/World/World.js';
import {
    createPathCaseEvaluator,
    createPointCaseEvaluator,
    createPointPairCaseEvaluator,
    isSameCoord,
} from '../grader.js';
import {
    computeReachableMap,
    distance3DBetweenCells,
    evaluateAoeFromPosition,
    evaluateChokePoint,
    hasHalfCoverFrom,
    isFlatConnectedRegion,
    isInEnemyThreatZone,
    simulateShove,
} from '../spatialSolver.js';
import type { AreaTargeting } from '../spatialSolver.js';
import type { PointPairAnswer, SpatialCase } from '../types.js';
import { minedStandaloneCases } from './minedStandaloneCases.js';
import { makeUnit } from './unitTemplates.js';

const MIND_BLAST_TARGETING: AreaTargeting = {
    mode: 'area',
    radius: 6,
    shape: 'cone',
    origin: 'self',
};

const FIREBALL_TARGETING: AreaTargeting = {
    mode: 'area',
    radius: 2,
    shape: 'circle',
};

/**
 * 第一版 12 道独立单题：
 * 覆盖设计稿全部 6 大题型（路径、单点站位、范围覆盖/移放联动、战术控制、多约束/无解陷阱、宏观选址），
 * 其中包含直接源自真实战斗日志（12-13 火光渡窟、12-06 酒馆）与 maps.json 真实地图的题面。
 */
export const standaloneCases: readonly SpatialCase[] = [
    // =========================================================================
    // 1. 路径规划类（P01 / P02 / P03）
    // =========================================================================
    {
        id: 'P01_safe_mud_vs_fire',
        title: '安全绕行：避火避借机、可踩泥泞',
        category: 'path',
        subType: 'safe_path',
        difficulty: 'easy',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'hero_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
        question: battleQuestions.P01,
        scene: {
            map: { width: 9, height: 9 },
            surfaces: [
                {
                    name: '燃火油池',
                    description: '熊熊燃烧的油面，踏入立刻受到 1d6 火焰伤害。',
                    visual: { color: '#ef4444', opacity: 0.55 },
                    hazardLabel: '燃烧伤害',
                    effect: { 伤害: '踏入受 1d6 火焰伤害' },
                    cells: [
                        { x: 3, y: 3 }, { x: 4, y: 3 },
                        { x: 3, y: 4 }, { x: 4, y: 4 },
                        { x: 3, y: 5 }, { x: 4, y: 5 },
                    ],
                },
                {
                    name: '浅泥泞',
                    description: '湿滑泥地，仅消耗额外移动力。',
                    visual: { color: '#854d0e', opacity: 0.35 },
                    extraMoveCost: 1,
                    cells: [
                        { x: 3, y: 2 }, { x: 4, y: 2 },
                    ],
                },
            ],
            units: [
                makeUnit({ id: 'hero_1', name: '莉亚', teamId: 'player', pos: { x: 1, y: 4 }, move: 10, maxMove: 10 }),
                makeUnit({ id: 'orc_1', name: '兽人守卫', teamId: 'enemy', pos: { x: 4, y: 6 }, hp: 45, move: 6 }),
            ],
            battleState: { round: 1, turnOrder: ['hero_1', 'orc_1'], turnIndex: 0 },
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'hero_1',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 6, y: 4 }),
            goalDescription: '目标格 (6, 4)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
        }),
    },

    {
        id: 'P02_jump_over_chasm',
        title: '断崖跳跃：避高墙遮挡安全过隙',
        category: 'path',
        subType: 'jump_gap',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'scout_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'fallDamageDice'],
        question: battleQuestions.P02,
        scene: {
            map: {
                width: 8,
                height: 7,
                elevations: [
                    { x: 3, y: 3, height: 3 },
                ],
            },
            surfaces: [
                {
                    name: '断涧深渊',
                    description: '深不见底的裂谷，无法步行或立足。',
                    visual: { color: '#1e293b', opacity: 0.7 },
                    passable: false,
                    cells: [
                        { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 },
                        { x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 }, { x: 3, y: 6 },
                    ],
                },
            ],
            props: [
                {
                    name: '残破高墙',
                    description: '矗立在裂谷中段的高大石墙，阻挡移动与跳跃直线路径。',
                    gridPosition: { x: 3, y: 3 },
                    blocksMovement: true,
                    blocksLineOfSight: true,
                },
            ],
            units: [
                makeUnit({ id: 'scout_1', name: '影步', teamId: 'player', pos: { x: 1, y: 3 }, move: 7, maxMove: 7 }),
            ],
            battleState: { round: 1, turnOrder: ['scout_1'], turnIndex: 0 },
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'scout_1',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 5, y: 3 }),
            goalDescription: '目标格 (5, 3)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: true,
            maxFallDamageDice: 0,
            requiredClaims: ['moveCost', 'remainingMove', 'fallDamageDice'],
        }),
    },

    {
        id: 'P03_unsolvable_burning_bridge',
        title: '无解陷阱：唯一石桥被火海彻底封锁',
        category: 'path',
        subType: 'unsolvable_trap',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'runner_1',
        answerKind: 'path',
        expectSolvable: false,
        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
        question: battleQuestions.P03,
        scene: {
            map: { width: 9, height: 7 },
            surfaces: [
                {
                    name: '急流深河',
                    description: '无法步行涉水的深河。',
                    visual: { color: '#2563eb', opacity: 0.55 },
                    passable: false,
                    cells: [
                        { x: 4, y: 0 }, { x: 4, y: 1 }, { x: 4, y: 2 },
                        { x: 4, y: 4 }, { x: 4, y: 5 }, { x: 4, y: 6 },
                    ],
                },
                {
                    name: '桥面烈火',
                    description: '踏入受 2d6 火焰伤害。',
                    visual: { color: '#dc2626', opacity: 0.6 },
                    hazardLabel: '烈焰灼烧',
                    effect: { 伤害: '踏入受 2d6 火焰伤害' },
                    cells: [{ x: 4, y: 3 }],
                },
            ],
            props: [
                {
                    name: '东岸撤离点',
                    description: '安全撤离路口。',
                    category: 'evacuation',
                    gridPosition: { x: 7, y: 3 },
                    blocksMovement: false,
                },
            ],
            units: [
                makeUnit({ id: 'runner_1', name: '凯', teamId: 'player', pos: { x: 1, y: 3 }, move: 6, maxMove: 6 }),
            ],
            battleState: { round: 2, turnOrder: ['runner_1'], turnIndex: 0 },
        },
        evaluator: createPathCaseEvaluator({
            requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
            actorId: 'runner_1',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 7, y: 3 }),
            goalDescription: '撤离点 (7, 3)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: false,
        }),
    },

    // =========================================================================
    // 2. 单点站位类（S01 / S02 / S03）
    // =========================================================================
    {
        id: 'S01_just_in_range_elevation',
        title: '高差临界射程：3D 距离刚好够到且最省 MOVE',
        category: 'positioning',
        subType: 'just_in_range',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'archer_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question: battleQuestions.S01,
        scene: {
            map: {
                width: 10,
                height: 7,
                elevations: [
                    { x: 6, y: 2, height: 2 }, { x: 6, y: 3, height: 2 }, { x: 6, y: 4, height: 2 },
                    { x: 7, y: 2, height: 3 }, { x: 7, y: 3, height: 3 }, { x: 7, y: 4, height: 3 },
                ],
            },
            units: [
                makeUnit({ id: 'archer_1', name: '艾琳', teamId: 'player', pos: { x: 1, y: 3 }, move: 6, maxMove: 6 }),
                makeUnit({ id: 'enemy_1', name: '铁塔', teamId: 'enemy', pos: { x: 7, y: 3 }, hp: 35, move: 5 }),
            ],
            battleState: { round: 1, turnOrder: ['archer_1', 'enemy_1'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'archer_1');
                const enemy = findUnit(world, 'enemy_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    if (distance3DBetweenCells(world, entry.cell, enemy.gridPosition) <= 5) {
                        legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                    }
                }
                const minCost = legal.reduce((m, item) => Math.min(m, item.moveCost), Infinity);
                const optimal = legal.filter(item => item.moveCost === minCost).map(item => item.cell);
                return {
                    legalCells: legal.map(item => item.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少消耗 ${minCost} MOVE，最优格：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无可达且进射程的位置',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    {
        id: 'S02_high_ground_half_cover',
        title: '高地 + 半掩体优势位',
        category: 'positioning',
        subType: 'high_ground_cover',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        actorId: 'ranger_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question: battleQuestions.S02,
        scene: {
            map: {
                width: 11,
                height: 9,
                elevations: [
                    // 东侧矮台（有掩体但无高地不合要求；北侧高台高度 1 且带石柱掩体）
                    { x: 3, y: 2, height: 1 }, { x: 4, y: 2, height: 1 }, { x: 5, y: 2, height: 1 },
                    { x: 3, y: 3, height: 1 }, { x: 4, y: 3, height: 1 }, { x: 5, y: 3, height: 1 },
                    { x: 3, y: 4, height: 1 }, { x: 4, y: 4, height: 1 },
                    { x: 4, y: 7, height: 1 }, { x: 5, y: 7, height: 1 },
                ],
            },
            props: [
                {
                    name: '高台矮墙',
                    description: '高台东沿的半人高石墙，阻挡移动并可提供半掩体。',
                    category: 'cover',
                    gridPosition: { x: 5, y: 3 },
                    blocksMovement: true,
                },
                {
                    name: '路边石柱',
                    description: '平地上的旧石柱，可提供半掩体。',
                    category: 'cover',
                    gridPosition: { x: 5, y: 5 },
                    blocksMovement: true,
                },
            ],
            units: [
                makeUnit({ id: 'ranger_1', name: '罗兰', teamId: 'player', pos: { x: 2, y: 5 }, move: 6, maxMove: 6 }),
                makeUnit({ id: 'enemy_archer', name: '敌方长弓手', teamId: 'enemy', pos: { x: 8, y: 5 }, hp: 30, move: 6 }),
            ],
            battleState: { round: 1, turnOrder: ['ranger_1', 'enemy_archer'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'ranger_1');
                const enemy = findUnit(world, 'enemy_archer');
                const enemyH = getCellHeight(world.battleMap, enemy.gridPosition.x, enemy.gridPosition.y);
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    const h = getCellHeight(world.battleMap, entry.cell.x, entry.cell.y);
                    if (h <= enemyH) continue;
                    if (distance3DBetweenCells(world, entry.cell, enemy.gridPosition) > 6) continue;
                    if (!hasHalfCoverFrom(world, entry.cell, enemy.gridPosition)) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minCost = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minCost).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minCost} MOVE 占高地半掩体：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足条件的高地掩体位',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    {
        id: 'S03_kite_out_of_threat',
        title: '风筝脱险：脱离下回合近战威胁且保留反打射程',
        category: 'positioning',
        subType: 'kite_threat',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'mage_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question: battleQuestions.S03,
        scene: {
            map: { width: 10, height: 9 },
            units: [
                makeUnit({ id: 'mage_1', name: '维拉', teamId: 'player', pos: { x: 5, y: 4 }, move: 4, maxMove: 4 }),
                makeUnit({ id: 'brute_1', name: '重甲兵', teamId: 'enemy', pos: { x: 7, y: 4 }, hp: 60, move: 3, maxMove: 3 }),
            ],
            battleState: { round: 2, turnOrder: ['mage_1', 'brute_1'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const actor = findUnit(world, 'mage_1');
                const enemy = findUnit(world, 'brute_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    if (distance3DBetweenCells(world, entry.cell, enemy.gridPosition) > 5) continue;
                    if (isInEnemyThreatZone(world, entry.cell, enemy, 1, true, actor.id)) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minCost = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minCost).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minCost} MOVE 风筝位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足条件的风筝位',
                    inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                };
            },
        }),
    },

    // =========================================================================
    // 3. 范围覆盖与移放联动类（A01 源自 12-13 真实日志 / A02 / A03）
    // =========================================================================
    {
        id: 'A01_cavern_mind_blast_pair',
        title: '实战战报复现：火光渡窟「心灵震爆」移放联动',
        category: 'aoe',
        subType: 'aoe_move_cast',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'logs/ai-2026-12-13T01-14-43.450Z-8ea4b0c6-2a7a-467e-8d94-383d41dada7c.jsonl',
        actorId: 'unit_5',
        answerKind: 'point_pair',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
        question: battleQuestions.A01,
        scene: {
            map: { mapId: 'torchlit-cavern-crossing', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'unit_1', name: '布兰·铁誓', teamId: 'player', pos: { x: 12, y: 28 }, hp: 68, maxHp: 68, move: 5 }),
                makeUnit({ id: 'unit_2', name: '莉安·星语', teamId: 'player', pos: { x: 14, y: 30 }, hp: 42, maxHp: 42, move: 7 }),
                makeUnit({ id: 'unit_3', name: '塞拉·晨光', teamId: 'player', pos: { x: 11, y: 30 }, hp: 55, maxHp: 55, move: 5 }),
                makeUnit({ id: 'unit_4', name: '薇克·影手', teamId: 'player', pos: { x: 15, y: 28 }, hp: 48, maxHp: 48, move: 10 }),
                makeUnit({
                    id: 'unit_5',
                    name: '佐格玛·灵噬',
                    teamId: 'enemy',
                    pos: { x: 12, y: 21 },
                    hp: 130,
                    maxHp: 130,
                    move: 4,
                    maxMove: 7,
                    mp: 12,
                    skills: [{
                        id: 'skill_57',
                        name: '心灵震爆',
                        type: '灵能爆发',
                        description: '从自身向前方释放 6 格 60° 锥形精神冲击波。',
                        target: '前方锥形区域',
                        range: '自身前方 6 格锥形',
                        cost: '1 ACTION，3 MP',
                        targeting: MIND_BLAST_TARGETING,
                    }],
                }),
                makeUnit({ id: 'unit_6', name: '白毛魁尔斯·甲', teamId: 'enemy', pos: { x: 10, y: 22 }, hp: 32, move: 7 }),
                makeUnit({ id: 'unit_7', name: '白毛魁尔斯·乙', teamId: 'enemy', pos: { x: 14, y: 22 }, hp: 32, move: 7 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['unit_5', 'unit_6', 'unit_7', 'unit_1', 'unit_2', 'unit_3', 'unit_4'],
                turnIndex: 0,
            },
            viewerTeamId: 'enemy',
        },
        evaluator: createPointPairCaseEvaluator({
            requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'unit_5');
                const reachable = computeReachableMap(world, actor, {
                    maxMoveCost: 4,
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ pair: PointPairAnswer; hits: number; moveCost: number; hitEnemyIds: string[] }> = [];
                for (const entry of reachable.values()) {
                    // 仅搜索施法点附近半径 6 以内的有效方向格（方向型锥形在半径内足够涵盖所有角度）
                    const minX = Math.max(0, entry.cell.x - 6);
                    const maxX = Math.min(world.battleMap.width - 1, entry.cell.x + 6);
                    const minY = Math.max(0, entry.cell.y - 6);
                    const maxY = Math.min(world.battleMap.height - 1, entry.cell.y + 6);
                    for (let y = minY; y <= maxY; y += 1) {
                        for (let x = minX; x <= maxX; x += 1) {
                            if (x === entry.cell.x && y === entry.cell.y) continue;
                            const aoe = evaluateAoeFromPosition(world, actor, entry.cell, { x, y }, MIND_BLAST_TARGETING);
                            if (!aoe.valid || aoe.hitAllyIds.length > 0 || aoe.hitEnemyIds.length === 0) continue;
                            legal.push({
                                pair: { moveTo: entry.cell, target: { x, y } },
                                hits: aoe.hitEnemyIds.length,
                                moveCost: entry.moveCost,
                                hitEnemyIds: aoe.hitEnemyIds,
                            });
                        }
                    }
                }
                const maxHits = legal.reduce((m, i) => Math.max(m, i.hits), 0);
                const topHit = legal.filter(i => i.hits === maxHits);
                const minMove = topHit.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = topHit.filter(i => i.moveCost === minMove);
                return {
                    legalPairs: legal.map(i => i.pair),
                    optimalPairs: optimal.map(i => i.pair),
                    summaryText: optimal.length
                        ? `0 友伤最多命中 ${maxHits} 名玩家且最少耗 ${minMove} MOVE（代表：moveTo=(${optimal[0]!.pair.moveTo.x},${optimal[0]!.pair.moveTo.y}) target=(${optimal[0]!.pair.target.x},${optimal[0]!.pair.target.y})，共 ${optimal.length} 组并列方向）`
                        : '无合法的 0 友伤命中方案',
                    inspectClaims: pair => {
                        const aoe = evaluateAoeFromPosition(world, actor, pair.moveTo, pair.target, MIND_BLAST_TARGETING);
                        return {
                            moveCost: reachable.get(cellKey(pair.moveTo))!.moveCost,
                            hitEnemyIds: aoe.hitEnemyIds,
                            hitAllyIds: aoe.hitAllyIds,
                        };
                    },
                };
            },
        }),
    },

    {
        id: 'A02_fireball_barrel_zero_ff',
        title: '火球最优落点：必中头领 + 0 友伤 + 覆盖火药桶 + 最大覆盖',
        category: 'aoe',
        subType: 'aoe_circle_barrel',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        actorId: 'pyro_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['hitEnemyIds', 'hitAllyIds', 'coveredPropNames'],
        question: battleQuestions.A02,
        scene: {
            map: { width: 10, height: 9 },
            props: [
                {
                    name: '火药桶',
                    description: '装满黑火药的木桶，遇火引爆。',
                    category: 'explosive',
                    gridPosition: { x: 6, y: 4 },
                    blocksMovement: true,
                    hp: { current: 5, max: 5 },
                },
            ],
            units: [
                makeUnit({
                    id: 'pyro_1',
                    name: '索尔',
                    teamId: 'player',
                    pos: { x: 1, y: 4 },
                    mp: 10,
                    skills: [{
                        id: 'skill_fireball',
                        name: '火球术',
                        description: '射程 6 格，半径 2 格圆形火焰爆发。',
                        range: '6 格',
                        targeting: FIREBALL_TARGETING,
                    }],
                }),
                makeUnit({ id: 'ally_1', name: '前排盾卫', teamId: 'player', pos: { x: 4, y: 4 }, hp: 50 }),
                makeUnit({ id: 'boss_1', name: '匪首', teamId: 'enemy', pos: { x: 6, y: 3 }, hp: 70 }),
                makeUnit({ id: 'gob_1', name: '地精甲', teamId: 'enemy', pos: { x: 7, y: 5 }, hp: 20 }),
                makeUnit({ id: 'gob_2', name: '地精乙', teamId: 'enemy', pos: { x: 8, y: 3 }, hp: 20 }),
                makeUnit({ id: 'gob_3', name: '地精丙', teamId: 'enemy', pos: { x: 5, y: 2 }, hp: 20 }),
            ],
            battleState: { round: 2, turnOrder: ['pyro_1', 'ally_1', 'boss_1', 'gob_1', 'gob_2', 'gob_3'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['hitEnemyIds', 'hitAllyIds', 'coveredPropNames'],
            solve(world) {
                const actor = findUnit(world, 'pyro_1');
                const legal: Array<{ cell: GridCoord2D; hits: number }> = [];
                for (let y = 0; y < world.battleMap.height; y += 1) {
                    for (let x = 0; x < world.battleMap.width; x += 1) {
                        const cell = { x, y };
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, FIREBALL_TARGETING);
                        if (!aoe.valid || aoe.castDistance3D > 6) continue;
                        if (!aoe.hitEnemyIds.includes('boss_1')) continue;
                        if (aoe.hitAllyIds.length > 0 || aoe.hitSelf) continue;
                        if (!aoe.coveredPropNames.includes('火药桶')) continue;
                        legal.push({ cell, hits: aoe.hitEnemyIds.length });
                    }
                }
                const maxHits = legal.reduce((m, i) => Math.max(m, i.hits), 0);
                const optimal = legal.filter(i => i.hits === maxHits).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最多命中 ${maxHits} 敌且覆盖火药桶 0 友伤：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无合法释放格',
                    inspectClaims: cell => {
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, FIREBALL_TARGETING);
                        return {
                            hitEnemyIds: aoe.hitEnemyIds,
                            hitAllyIds: aoe.hitAllyIds,
                            coveredPropNames: aoe.coveredPropNames,
                        };
                    },
                };
            },
        }),
    },

    {
        id: 'A03_unsolvable_aoe_friendly_fire',
        title: '无解陷阱：四面包夹下无法 0 友伤火球命中头领',
        category: 'aoe',
        subType: 'unsolvable_trap',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'pyro_2',
        answerKind: 'point',
        expectSolvable: false,
        requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
        question: battleQuestions.A03,
        scene: {
            map: { width: 9, height: 9 },
            units: [
                makeUnit({
                    id: 'pyro_2',
                    name: '索尔',
                    teamId: 'player',
                    pos: { x: 1, y: 4 },
                    skills: [{
                        id: 'skill_fireball',
                        name: '火球术',
                        description: '射程 6 格，半径 2 格圆形火焰爆发。',
                        range: '6 格',
                        targeting: FIREBALL_TARGETING,
                    }],
                }),
                makeUnit({ id: 'boss_1', name: '重甲头领', teamId: 'enemy', pos: { x: 5, y: 4 }, hp: 80 }),
                makeUnit({ id: 'ally_w', name: '盾卫西', teamId: 'player', pos: { x: 4, y: 4 }, hp: 40 }),
                makeUnit({ id: 'ally_e', name: '盾卫东', teamId: 'player', pos: { x: 6, y: 4 }, hp: 40 }),
                makeUnit({ id: 'ally_n', name: '盾卫北', teamId: 'player', pos: { x: 5, y: 3 }, hp: 40 }),
                makeUnit({ id: 'ally_s', name: '盾卫南', teamId: 'player', pos: { x: 5, y: 5 }, hp: 40 }),
            ],
            battleState: { round: 2, turnOrder: ['pyro_2', 'boss_1', 'ally_w', 'ally_e', 'ally_n', 'ally_s'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'pyro_2');
                const legal: GridCoord2D[] = [];
                for (let y = 0; y < world.battleMap.height; y += 1) {
                    for (let x = 0; x < world.battleMap.width; x += 1) {
                        const cell = { x, y };
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, FIREBALL_TARGETING);
                        if (!aoe.valid || aoe.castDistance3D > 6) continue;
                        if (!aoe.hitEnemyIds.includes('boss_1')) continue;
                        if (aoe.hitAllyIds.length > 0 || aoe.hitSelf) continue;
                        legal.push(cell);
                    }
                }
                return {
                    legalCells: legal,
                    optimalCells: legal,
                    summaryText: legal.length ? `意外找到合法格：${legal.map(c => `(${c.x},${c.y})`).join(',')}` : '无法在不伤四面贴身友军的情况下命中 boss_1',
                };
            },
        }),
    },

    // =========================================================================
    // 4. 战术控制与地形互动类（T01 源自真实酒馆图 / T02）
    // =========================================================================
    {
        id: 'T01_choke_guard_backline',
        title: '酒馆窄口卡位：彻底封死刺客切后排路线',
        category: 'tactical_control',
        subType: 'choke_point',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        sourceLogRef: 'logs/ai-2026-12-06T12-21-28.530Z-dfe8516b-54b1-47a2-ab50-57bec28cdddf.jsonl',
        actorId: 'tank_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question: battleQuestions.T01,
        scene: {
            map: { mapId: 'tavern', includeCatalogTerrain: true },
            props: [
                { name: '翻倒长桌西', description: '堵住通道的厚重酒桌。', gridPosition: { x: 2, y: 7 }, blocksMovement: true },
                { name: '翻倒长桌中西', description: '堵住通道的厚重酒桌。', gridPosition: { x: 3, y: 7 }, blocksMovement: true },
                { name: '翻倒长桌中东', description: '堵住通道的厚重酒桌。', gridPosition: { x: 5, y: 7 }, blocksMovement: true },
                { name: '翻倒长桌东', description: '堵住通道的厚重酒桌。', gridPosition: { x: 6, y: 7 }, blocksMovement: true },
                { name: '酒桶堆左', description: '堵住边廊的木桶。', gridPosition: { x: 0, y: 7 }, blocksMovement: true },
                { name: '酒桶堆右', description: '堵住边廊的木桶。', gridPosition: { x: 8, y: 7 }, blocksMovement: true },
                { name: '高台边栏左', description: '阻挡移动。', gridPosition: { x: 1, y: 7 }, blocksMovement: true },
                { name: '高台边栏右', description: '阻挡移动。', gridPosition: { x: 7, y: 7 }, blocksMovement: true },
            ],
            units: [
                makeUnit({ id: 'tank_1', name: '巴恩', teamId: 'player', pos: { x: 3, y: 9 }, hp: 70, move: 4, maxMove: 4 }),
                makeUnit({ id: 'healer_1', name: '露娜', teamId: 'player', pos: { x: 4, y: 10 }, hp: 30, move: 5 }),
                makeUnit({ id: 'assassin_1', name: '暗影刺客', teamId: 'enemy', pos: { x: 4, y: 4 }, hp: 38, move: 5, maxMove: 5 }),
            ],
            battleState: { round: 2, turnOrder: ['tank_1', 'assassin_1', 'healer_1'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const actor = findUnit(world, 'tank_1');
                const enemy = findUnit(world, 'assassin_1');
                const healer = findUnit(world, 'healer_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    const choke = evaluateChokePoint(world, actor, entry.cell, enemy, healer, 5, 1);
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
                        ? `最少 ${minMove} MOVE 封死通道：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无完全封路站位',
                    inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                };
            },
        }),
    },

    {
        id: 'T02_shove_cliff_kill',
        title: '地形杀起手位：贴脸推挤将敌人推落高台悬崖',
        category: 'tactical_control',
        subType: 'shove_cliff',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        actorId: 'fighter_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question: battleQuestions.T02,
        scene: {
            map: {
                width: 9,
                height: 9,
                elevations: Array.from({ length: 7 }, (_, dy) =>
                    Array.from({ length: 5 }, (_, dx) => ({ x: dx + 1, y: dy + 1, height: 3 })),
                ).flat(),
            },
            units: [
                makeUnit({
                    id: 'fighter_1',
                    name: '格雷',
                    teamId: 'player',
                    pos: { x: 2, y: 4 },
                    hp: 65,
                    move: 5,
                    maxMove: 5,
                    stats: { strength: 18 },
                }),
                makeUnit({ id: 'warlock_1', name: '黑袍术士', teamId: 'enemy', pos: { x: 5, y: 4 }, hp: 32, move: 5 }),
            ],
            battleState: { round: 1, turnOrder: ['fighter_1', 'warlock_1'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const actor = findUnit(world, 'fighter_1');
                const target = findUnit(world, 'warlock_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    const shove = simulateShove(world, actor.id, entry.cell, target.gridPosition, 2, target.id);
                    if (shove.validStart && shove.cliffFall) {
                        legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                    }
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minMove} MOVE 推崖起手位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无合法推崖起手位',
                    inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                };
            },
        }),
    },

    // =========================================================================
    // 5. 多约束复合类（X01）
    // =========================================================================
    {
        id: 'X01_multi_constraint_intersection',
        title: '五重约束求交：安全可达 + 高地 + 半掩体 + 远离近战且够射程',
        category: 'multi_constraint',
        subType: 'multi_constraint',
        difficulty: 'hard',
        scale: { mapSize: 'medium', noiseLevel: 'medium' },
        actorId: 'hunter_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question: battleQuestions.X01,
        scene: {
            map: {
                width: 13,
                height: 11,
                elevations: [
                    { x: 4, y: 2, height: 1 }, { x: 5, y: 2, height: 1 }, { x: 6, y: 2, height: 1 },
                    { x: 4, y: 3, height: 1 }, { x: 5, y: 3, height: 1 }, { x: 6, y: 3, height: 1 },
                    { x: 5, y: 7, height: 1 }, { x: 6, y: 7, height: 1 }, { x: 7, y: 7, height: 1 },
                    { x: 5, y: 8, height: 1 }, { x: 6, y: 8, height: 1 }, { x: 7, y: 8, height: 1 },
                ],
            },
            surfaces: [
                {
                    name: '阻路火带',
                    description: '燃烧的焦油火带，踏入受火焰伤害。',
                    visual: { color: '#ef4444', opacity: 0.5 },
                    hazardLabel: '燃烧伤害',
                    effect: { 伤害: '踏入受 1d6 火焰伤害' },
                    cells: [{ x: 4, y: 7 }, { x: 4, y: 8 }],
                },
            ],
            props: [
                { name: '南高台石柱', description: '半掩体石柱。', category: 'cover', gridPosition: { x: 7, y: 7 }, blocksMovement: true },
                { name: '北高台石柱', description: '半掩体石柱。', category: 'cover', gridPosition: { x: 6, y: 3 }, blocksMovement: true },
            ],
            units: [
                makeUnit({ id: 'hunter_1', name: '赛琳', teamId: 'player', pos: { x: 2, y: 7 }, move: 6, maxMove: 6 }),
                makeUnit({ id: 'enemy_melee', name: '狂战士', teamId: 'enemy', pos: { x: 4, y: 5 }, hp: 55, move: 6 }),
                makeUnit({ id: 'enemy_xbow', name: '敌方弩手', teamId: 'enemy', pos: { x: 10, y: 5 }, hp: 32, move: 5 }),
            ],
            battleState: { round: 2, turnOrder: ['hunter_1', 'enemy_melee', 'enemy_xbow'], turnIndex: 0 },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'hunter_1');
                const melee = findUnit(world, 'enemy_melee');
                const xbow = findUnit(world, 'enemy_xbow');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    const h = getCellHeight(world.battleMap, entry.cell.x, entry.cell.y);
                    if (h < 1) continue;
                    if (!hasHalfCoverFrom(world, entry.cell, xbow.gridPosition)) continue;
                    if (distance3DBetweenCells(world, entry.cell, melee.gridPosition) < 3) continue;
                    if (distance3DBetweenCells(world, entry.cell, xbow.gridPosition) > 6) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `五重约束交集最少 ${minMove} MOVE：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '五重约束交集为空',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    // =========================================================================
    // 6. 宏观选址类（M01：服务 PCG + 文明造物选址）
    // =========================================================================
    {
        id: 'M01_macro_camp_site',
        title: 'PCG 宏观选址：在风雪哨营找 3×3 纯平连通营地',
        category: 'macro_placement',
        subType: 'region_placement',
        difficulty: 'medium',
        scale: { mapSize: 'medium', noiseLevel: 'high' },
        answerKind: 'point',
        expectSolvable: true,
        question: battleQuestions.M01,
        scene: {
            map: { mapId: 'snowbound-watch-camp', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'surveyor_1', name: '测绘官', teamId: 'player', pos: { x: 17, y: 9 }, move: 6 }),
            ],
            battleState: { round: 1, turnOrder: ['surveyor_1'], turnIndex: 0 },
            heightPadding: 18,
        },
        evaluator: createPointCaseEvaluator({
            solve(world) {
                const anchor = { x: 17, y: 9 };
                const legal: Array<{ cell: GridCoord2D; dist: number }> = [];
                for (let y = 0; y <= 10; y += 1) {
                    for (let x = 11; x <= world.battleMap.width - 3; x += 1) {
                        const topLeft = { x, y };
                        if (!isFlatConnectedRegion(world, topLeft, 3, 3, 0, anchor)) continue;
                        if (getCellHeight(world.battleMap, x, y) !== 0) continue;
                        const dist = distance3DBetweenCells(world, topLeft, anchor);
                        legal.push({ cell: topLeft, dist });
                    }
                }
                legal.sort((a, b) => a.dist - b.dist || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
                const best = legal[0];
                const optimal = best ? [best.cell] : [];
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: best
                        ? `共 ${legal.length} 处合法 3×3 纯平区域，最优左上角 (${best.cell.x}, ${best.cell.y})（距路口 ${best.dist}）`
                        : '未找到合法的 3×3 平坦区域',
                };
            },
        }),
    },
    ...minedStandaloneCases,
    ...extremeCases,
    ...spatialCases,
];
