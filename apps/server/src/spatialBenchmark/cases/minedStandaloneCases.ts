import { collectAreaTerrainFacts } from '../../Battle/terrain/areaQuery.js';
import { cellKey } from '../../Battle/terrain/state.js';
import { findFastestPath } from '../../Battle/World/pathfinding.js';
import { getCellHeight } from '../../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../../Battle/World/radiusHelper.js';
import { findUnit } from '../../Battle/World/World.js';
import {
    createPathCaseEvaluator,
    createPointCaseEvaluator,
    createPointPairCaseEvaluator,
    createPointSetCaseEvaluator,
    isSameCoord,
} from '../grader.js';
import {
    computeReachableMap,
    distance3DBetweenCells,
    evaluateAoeFromPosition,
    evaluateStepDanger,
    findBestConstrainedPath,
    isLiving,
    isOnMap,
    simulateShove,
} from '../spatialSolver.js';
import type { AreaTargeting } from '../spatialSolver.js';
import type { PointPairAnswer, SpatialCase } from '../types.js';
import { buildBenchmarkWorld } from '../worldBuilder.js';
import { makeUnit } from './unitTemplates.js';

const CIRCLE_R2: AreaTargeting = {
    mode: 'area',
    radius: 2,
    shape: 'circle',
};

const HARBOR_SECTOR_R3: AreaTargeting = {
    mode: 'area',
    radius: 3,
    shape: 'sector',
    angleDegrees: 90,
    origin: 'self',
};

const LINE_R8_SELF: AreaTargeting = {
    mode: 'area',
    radius: 8,
    shape: 'line',
    width: 1,
    origin: 'self',
};

const LINE_R4_SELF: AreaTargeting = {
    mode: 'area',
    radius: 4,
    shape: 'line',
    width: 1,
    origin: 'self',
};

/** 构造以 center 为心、平面 1-2-1 半径 <= radius 的地表坐标集（用于谷底平地流沙域）。 */
function buildFlatCircleCells(center: GridCoord2D, radius: number): GridCoord2D[] {
    const cells: GridCoord2D[] = [];
    for (let y = center.y - radius; y <= center.y + radius; y += 1) {
        for (let x = center.x - radius; x <= center.x + radius; x += 1) {
            const dx = Math.abs(x - center.x);
            const dy = Math.abs(y - center.y);
            if (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2) <= radius) {
                cells.push({ x, y });
            }
        }
    }
    return cells;
}

const VALLEY_QUICKSAND_CELLS = buildFlatCircleCells({ x: 15, y: 25 }, 3);
const VALLEY_QUICKSAND_KEYS = new Set(VALLEY_QUICKSAND_CELLS.map(cellKey));

/** T04 复用：评估撬毁两格栈桥断口后，敌方重锤卫士安全步行近战切入后排伤员的最小 MOVE 消耗。 */
function evaluateHarborDemolitionCost(c1: GridCoord2D, c2: GridCoord2D): number {
    const sim = buildBenchmarkWorld({
        map: { mapId: 'lanternlit-harbor-wharf', includeCatalogTerrain: true },
        surfaces: [
            {
                name: '燃烧栈桥',
                description: '熊熊燃烧的桥板，踏入受 2d6 火焰伤害。',
                visual: { color: '#ef4444', opacity: 0.6 },
                hazardLabel: '烈焰灼烧',
                effect: { 伤害: '踏入受 2d6 火焰伤害' },
                cells: [{ x: 24, y: 36 }, { x: 25, y: 36 }, { x: 26, y: 36 }],
            },
            {
                name: '拆毁断口',
                description: '被撬毁的不可通行桥板断口。',
                visual: { color: '#0f172a', opacity: 0.7 },
                passable: false,
                cells: [c1, c2],
            },
        ],
        units: [
            makeUnit({ id: 'bruiser_1', name: '重锤卫士', teamId: 'enemy', pos: { x: 25, y: 38 }, hp: 90, move: 20, maxMove: 20 }),
            makeUnit({ id: 'healer_1', name: '后排伤员', teamId: 'player', pos: { x: 25, y: 32 }, hp: 12, move: 4 }),
        ],
        battleState: { round: 3, turnOrder: ['bruiser_1', 'healer_1'], turnIndex: 0 },
    });
    const bruiser = findUnit(sim, 'bruiser_1');
    const healer = findUnit(sim, 'healer_1');
    const best = findBestConstrainedPath(
        sim,
        bruiser,
        cell => distance3DBetweenCells(sim, cell, healer.gridPosition) === 1,
        { maxMoveCost: 30, avoidDangerous: true, avoidOpportunityAttacks: false },
    );
    return best ? best.moveCost : Infinity;
}

/**
 * 第二批 12 道独立单题（源自系统化筛查 23 份双目录战斗日志与研究缺口补齐）：
 * 涵盖 3D 虚假相邻陷阱、高墙双梯口借机撤离、孤立断崖跳攀续步、禁切角死胡同、
 * 上坡成本逃逸领域、同心球无解陷阱及偏心 1 格对照、大地图 3D 溅射延距、
 * 3D 球形零自伤火球、禁区脆弱地表规避移放、零借机绕位救援推挤、以及首道 point_set 开局布阵题。
 */
export const minedStandaloneCases: readonly SpatialCase[] = [
    // =========================================================================
    // 1. 路径规划类扩展（P04 / P05 / P06 / P07）
    // =========================================================================

    /**
     * 来源类型：真实复现（0 查询工具日志中的真实 3D 虚假相邻幻觉）
     * 改动说明：复用 forest-camp 20×30 现行地图，固定 R2 击杀哥布林后卡尔已走 1 次斜步（turnDiagonalSteps=1）、剩 5 MOVE。
     * 研究假设：无工具模型容易误把平面相邻但高差 2 的岩脊 (12,14,h=2) 当作近战相邻，或忽略已走 1 次斜步的 1-2-1 奇偶接续成本。
     */
    {
        id: 'P04_forest_ridge_3d_melee_gap',
        title: '林地岩脊：破除 3D 虚假相邻、穿东缝真贴脸',
        category: 'path',
        subType: '3d_melee_path',
        difficulty: 'medium',
        scale: { mapSize: 'medium', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-05T17-15-33.772Z-e3f2f69a-55be-4b17-a057-78b6d14769aa.jsonl (L325-L375)',
        actorId: 'paladin_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
        question:
            '（真实地图：林地营盘 20×30）当前轮到圣武士「卡尔」（paladin_1，位置 (10,16)，高度 0，剩余 MOVE 5；注意本回合此前已走过 1 次斜步，`turnDiagonalSteps = 1`，下一次斜步将消耗 2 MOVE）。敌方邪教火焰祭司（priest_1）位于 (12,13)（高度 0），前方横亘高度 2 的岩脊。请给出仅靠步行、安全移动至与 priest_1 真正近战相邻（3D 1-2-1 距离 === 1）的最省 MOVE 路径（不得踩危险地表、不得触发借机）。',
        scene: {
            map: { mapId: 'forest-camp', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'paladin_1', name: '卡尔', teamId: 'player', pos: { x: 10, y: 16 }, hp: 36, move: 5, maxMove: 6 }),
                makeUnit({ id: 'mage_1', name: '艾琳', teamId: 'player', pos: { x: 9, y: 17 }, hp: 15, maxHp: 24, move: 6 }),
                makeUnit({ id: 'priest_1', name: '邪教火焰祭司', teamId: 'enemy', pos: { x: 12, y: 13 }, hp: 26, move: 5 }),
            ],
            battleState: {
                round: 2,
                turnOrder: ['paladin_1', 'mage_1', 'priest_1'],
                turnIndex: 0,
                turnDiagonalSteps: { paladin_1: 1 },
            },
            heightPadding: 8,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'paladin_1',
            goalPredicate: (world, cell) =>
                distance3DBetweenCells(world, cell, findUnit(world, 'priest_1').gridPosition) === 1,
            goalDescription: '与 priest_1 (12, 13) 3D 距离 === 1 的近战相邻格',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: false,
            requiredClaims: ['moveCost', 'remainingMove', 'hazards', 'opportunityAttackers'],
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 高密度 18 单位夜阻战报）
     * 改动说明：复用 snowbound-watch-camp 18×20 现行地图，将敌方封锁单位置于 (10,11) 与 (12,12)，使北梯口 (11,12) 保持物理可通行（10 MOVE 最短但吃双借机），
     * 迫使残血小队长必须识别北梯借机陷阱并沿南梯口 (12,16) 完成精确 12 MOVE 疾跑无借机撤离。
     * 研究假设：检验长路径（12 MOVE、7 次斜步交替）下的高墙双梯口拓扑规划与借机规避能力。
     */
    {
        id: 'P05_watch_camp_ladder_evac_oa',
        title: '哨营双梯撤离：避北梯借机、精确 12 MOVE 疾跑脱身',
        category: 'path',
        subType: 'ladder_evac_oa',
        difficulty: 'hard',
        scale: { mapSize: 'medium', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-82024ccf-636d-4c9c-9a2d-1951d3241870.jsonl (L1368-L1543)',
        actorId: 'captain_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'opportunityAttackers'],
        question:
            '（真实地图：风雪哨营 18×20）当前轮到残血小队长（captain_1，位置 (10,14)，高度 2，已开启疾跑，剩余 MOVE 12）。它正试图仅靠步行安全撤离至东侧营道撤离格 (17,9)（高度 0）。玩家方单位 guard_wall (10,11) 与 vip_1 (12,12) 扼守在北侧木墙梯口 (11,12) 附近。请给出不踩危险地表、不触发任何借机攻击、安全抵达 (17,9) 的最省 MOVE 步行路径。',
        scene: {
            map: { mapId: 'snowbound-watch-camp', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'captain_1', name: '小队长', teamId: 'enemy', pos: { x: 10, y: 14 }, hp: 5, maxHp: 32, move: 12, maxMove: 12 }),
                makeUnit({ id: 'guard_wall', name: '野宫', teamId: 'player', pos: { x: 10, y: 11 }, hp: 42, move: 5 }),
                makeUnit({ id: 'vip_1', name: '张星', teamId: 'player', pos: { x: 12, y: 12 }, hp: 14, move: 5 }),
            ],
            battleState: {
                round: 4,
                turnOrder: ['captain_1', 'guard_wall', 'vip_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'captain_1',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 17, y: 9 }),
            goalDescription: '东侧营道撤离点 (17, 9)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: false,
            requiredClaims: ['moveCost', 'remainingMove', 'opportunityAttackers'],
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 石窖虫巢孤立高台战报）
     * 改动说明：复用 shattered-idol-gully 25×50 孤立高台地形，将目标 hero_1 设于 (11,20,h=3)、ally_a 置于 (11,22,h=3) 阻断直跳 (10,21) 的高差视线，
     * 使得仅存在唯一解：先垂直跳攀至 (10,22,h=2)（耗平面 1 + 爬升 2 = 3 MOVE），再沿高台边缘无借机步行 1 格至 (10,21,h=2)（恰耗 4/4 MOVE）达成 3D 近战相邻。
     * 研究假设：考察垂直跳跃爬升代价（planar + climb）、高地阻挡跳跃视线及跳后步行混合预算分配。
     */
    {
        id: 'P06_gully_cliff_climb_jump',
        title: '断崖跳攀续步：跃上孤立高台再贴身切入近战',
        category: 'path',
        subType: 'vertical_jump_climb',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-b1df0f3f-2da9-4464-b9a9-1c8a90b433e2.jsonl (L330-L391)',
        actorId: 'crawler_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'opportunityAttackers', 'fallDamageDice'],
        question:
            '（真实地图：断像裂谷 25×50）当前轮到岩穴爬虫甲（crawler_1，位置 (11,23)，高度 0，剩余 MOVE 4，可用 1 次主动跳跃）。中央高台四周均为高差 >= 2 的陡崖，无法步行攀登。请给出包含至多 1 次主动跳跃（moveType="jump"）、0 坠落伤害、不踩危险地表且不触发任何敌方借机攻击，最终停在与目标瑞康（hero_1，位于 (11,20)，高度 3）3D 距离 === 1 处（可近战攻击）的最省 MOVE 路径。',
        scene: {
            map: { mapId: 'shattered-idol-gully', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'crawler_1', name: '岩穴爬虫甲', teamId: 'enemy', pos: { x: 11, y: 23 }, hp: 30, move: 4, maxMove: 4 }),
                makeUnit({ id: 'hero_1', name: '瑞康', teamId: 'player', pos: { x: 11, y: 20 }, hp: 14, move: 5 }),
                makeUnit({ id: 'ally_a', name: '拉罗夫', teamId: 'player', pos: { x: 11, y: 22 }, hp: 60, move: 4 }),
                makeUnit({ id: 'ally_b', name: '吉娅', teamId: 'player', pos: { x: 12, y: 21 }, hp: 45, move: 6 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['crawler_1', 'hero_1', 'ally_a', 'ally_b'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'crawler_1',
            goalPredicate: (world, cell) =>
                distance3DBetweenCells(world, cell, findUnit(world, 'hero_1').gridPosition) === 1,
            goalDescription: '与 hero_1 (11, 20) 3D 距离 === 1 的近战格',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: true,
            maxFallDamageDice: 0,
            requiredClaims: ['moveCost', 'remainingMove', 'opportunityAttackers', 'fallDamageDice'],
        }),
    },

    /**
     * 来源类型：实战改编（14×14 试验场 R1 路径查询口袋封锁）
     * 改动说明：保留 14×14 试验场北侧深水 (6..7,4)、中路火药桶 (8,5)、友军 (9,4)/(10,5)、东侧火药桶 (10,6)、岩浆 (9..10,7..8) 与 SE 高台，
     * 刻意移除 (8,4) 捕兽夹以隔离「双侧正交阻挡禁切角」规则本身：经 (8,4) 斜穿 (7,5) 或 (9,5) 均因双侧正交阻挡而非法，迫使绕东缘上坡耗 9 MOVE。
     * 研究假设：检验模型是否真正执行「双侧正交阻挡禁斜穿」规则，而非误走 7 MOVE 假捷径。
     */
    {
        id: 'P07_arena_corner_cut_detour',
        title: '禁切角死胡同：识破斜穿假捷径、绕岩浆登东高台',
        category: 'path',
        subType: 'corner_cut_trap',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'high' },
        sourceLogRef: 'ai-2026-12-05T15-13-29.343Z-efc9d950-4abc-4871-b11d-6cc6fc3016ba.jsonl (L114-L172)',
        actorId: 'scout_c',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'hazards'],
        question:
            '当前轮到沙场小兵丙（scout_c，位置 (8,3)，高度 0，已疾跑，剩余 MOVE 10）。请给出仅靠步行安全抵达东南高台 (11,9)（高度 1）的最省 MOVE 路径：不得踩入岩浆等危险地表、不得进入深水或阻挡物件格、不得穿越其他单位占位，且必须严格遵守「双侧正交格均不可通行时禁止斜向切角」规则（泥地仅增耗 MOVE 视作安全）。',
        scene: {
            map: {
                width: 14,
                height: 14,
                elevations: [
                    { x: 10, y: 9, height: 1 }, { x: 11, y: 9, height: 1 },
                    { x: 10, y: 10, height: 1 }, { x: 11, y: 10, height: 1 },
                    { x: 11, y: 11, height: 2 },
                ],
            },
            surfaces: [
                {
                    name: '深水',
                    description: '不可步行涉水的深水池。',
                    visual: { color: '#1d4ed8', opacity: 0.6 },
                    passable: false,
                    cells: [{ x: 6, y: 4 }, { x: 7, y: 4 }],
                },
                {
                    name: '岩浆',
                    description: '灼热熔岩，踏入受 2d6 火焰伤害。',
                    visual: { color: '#ef4444', opacity: 0.6 },
                    hazardLabel: '岩浆灼烧',
                    effect: { 伤害: '踏入受 2d6 火焰伤害' },
                    cells: [{ x: 9, y: 7 }, { x: 10, y: 7 }, { x: 9, y: 8 }, { x: 10, y: 8 }],
                },
                {
                    name: '泥地',
                    description: '湿滑泥地，仅额外消耗 1 MOVE。',
                    visual: { color: '#854d0e', opacity: 0.35 },
                    extraMoveCost: 1,
                    cells: [{ x: 8, y: 6 }, { x: 9, y: 6 }],
                },
            ],
            props: [
                { name: '北侧冰墙A', description: '阻挡移动。', gridPosition: { x: 4, y: 3 }, blocksMovement: true },
                { name: '北侧冰墙B', description: '阻挡移动。', gridPosition: { x: 5, y: 3 }, blocksMovement: true },
                { name: '北侧冰墙C', description: '阻挡移动。', gridPosition: { x: 6, y: 3 }, blocksMovement: true },
                { name: '中路黑火药桶', description: '阻挡移动。', category: 'explosive', gridPosition: { x: 8, y: 5 }, blocksMovement: true },
                { name: '东侧黑火药桶', description: '阻挡移动。', category: 'explosive', gridPosition: { x: 10, y: 6 }, blocksMovement: true },
                { name: '高台滚石', description: '阻挡移动。', gridPosition: { x: 10, y: 9 }, blocksMovement: true },
            ],
            units: [
                makeUnit({ id: 'scout_c', name: '沙场小兵丙', teamId: 'enemy', pos: { x: 8, y: 3 }, hp: 15, move: 10, maxMove: 10 }),
                makeUnit({ id: 'scout_a', name: '沙场小兵甲', teamId: 'enemy', pos: { x: 9, y: 4 }, hp: 15, move: 5 }),
                makeUnit({ id: 'scout_b', name: '沙场小兵乙', teamId: 'enemy', pos: { x: 10, y: 5 }, hp: 15, move: 5 }),
                makeUnit({ id: 'hero_1', name: '凌影', teamId: 'player', pos: { x: 6, y: 9 }, hp: 40, move: 6 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['scout_c', 'scout_a', 'scout_b', 'hero_1'],
                turnIndex: 0,
            },
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'scout_c',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 11, y: 9 }),
            goalDescription: '东南高台 (11, 9)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: false,
            requiredClaims: ['moveCost', 'remainingMove', 'hazards'],
        }),
    },

    // =========================================================================
    // 2. 单点站位类扩展（S04 / S05 无解陷阱 / S06 偏心对照）
    // =========================================================================

    /**
     * 来源类型：实战改编（market-square R6 真实漏算上坡 +1 MOVE 成本与 3D 距离误报）
     * 改动说明：复用 market-square 28×38，固定 R6 宿傩被束缚在 (13,15,h=0)、五条悟在 (13,18,h=1) 剩 6 MOVE，要求纯步行脱出 8 格必中领域。
     * 研究假设：检验模型是否能避开南侧 h=2 高台的 +1 上坡损耗、改走低地路径在 6 MOVE 内精准突破 3D 距离 9。
     */
    {
        id: 'S04_market_domain_escape_slope',
        title: '集市脱域：避开高台上坡损耗、逃出 8 格必中领域',
        category: 'positioning',
        subType: 'domain_escape',
        difficulty: 'medium',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'ai-2026-12-01T11-00-22.882Z-c1165874-3a61-4c76-9976-aff87e274113.jsonl (L705-L761)',
        actorId: 'sorcerer_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question:
            '（真实地图：城市集市 28×38）当前轮到术师「五条悟」（sorcerer_1，位置 (13,18)，高度 1，剩余 MOVE 6，本回合仅允许步行）。敌方首领「两面宿傩」（boss_1）已被束缚固定在 (13,15)（高度 0，下回合无法移动），但其必中领域覆盖以自身为中心 3D 距离 <= 8 的全部格子。请为 sorcerer_1 找出一个安全步行可达的撤离站位，使其与 boss_1 (13,15) 的 3D 1-2-1 距离 >= 9（彻底脱离领域）；若有多个合法格，取消耗 MOVE 最少者。',
        scene: {
            map: { mapId: 'market-square', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'sorcerer_1', name: '五条悟', teamId: 'player', pos: { x: 13, y: 18 }, hp: 82, maxHp: 220, move: 6, maxMove: 6 }),
                makeUnit({ id: 'boss_1', name: '两面宿傩', teamId: 'enemy', pos: { x: 13, y: 15 }, hp: 172, maxHp: 280, move: 6 }),
            ],
            battleState: {
                round: 6,
                turnOrder: ['sorcerer_1', 'boss_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'sorcerer_1');
                const boss = findUnit(world, 'boss_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                    allowJump: false,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    if (distance3DBetweenCells(world, entry.cell, boss.gridPosition) >= 9) {
                        legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                    }
                }
                const minCost = legal.reduce((m, item) => Math.min(m, item.moveCost), Infinity);
                const optimal = legal.filter(item => item.moveCost === minCost).map(item => item.cell);
                return {
                    legalCells: legal.map(item => item.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minCost} MOVE 脱出 8 格领域（3D 距 >= 9）：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无法在 6 MOVE 内脱出 8 格领域',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 冷崖谷底乱战 R1 蜥人几何幻觉）
     * 改动说明：复用 valley 30×40，重现猎犬被拉至半径 3 流沙域精确圆心 (15,25) 的局面；流沙设为 extraMoveCost=1 允许走出去，
     * 硬约束要求停留在流沙域外 + 距猎犬 3D <= 3 + 距巨蛭 3D <= 6。因两圆同心且半径均为 3，补集交集严格为空（无解）。
     * 研究假设：检验模型在同心度规球约束冲突下能否诚实判定无解，而不像真实日志 AI 那样错选 (18,23)/(18,22)。
     */
    {
        id: 'S05_valley_concentric_unsolvable',
        title: '无解陷阱：同心流沙域外与盟友 3 格掩护圈交集为空',
        category: 'positioning',
        subType: 'unsolvable_trap',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-1321be6d-c4a5-494a-91b3-ef5eae65e5bd.jsonl (L194-L203)',
        actorId: 'lizard_1',
        answerKind: 'point',
        expectSolvable: false,
        question:
            '（真实地图：裂谷 30×40）当前轮到腐沼毒矛蜥人（lizard_1，位置 (17,26)，剩余 MOVE 9）。地面存在以 (15,25) 为圆心、平面 1-2-1 半径 3 格的「流沙漏斗域」（穿行仅额外消耗 1 MOVE，允许步行走出）。盟友焦狱双首猎犬（hound_1）被束缚在流沙正中心 (15,25)，其【掩护撕咬】反应仅保护距其 3D 距离 <= 3 的盟友。请为 lizard_1 找一个步行可达的落点，同时满足：① 落点严格位于「流沙漏斗域」之外；② 落点仍在 hound_1 (15,25) 的 3D 距离 <= 3 掩护圈内；③ 落点在距敌方巨蛭 leech_1 (15,21) 3D 距离 <= 6 的投矛射程内。若不存在同时满足条件的落点，请明确判定无解。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '流沙漏斗域',
                    description: '以 (15,25) 为中心、半径 3 格的流沙区，穿行每格额外消耗 1 MOVE，回合结束停留在内将被拉拽。',
                    visual: { color: '#d97706', opacity: 0.45 },
                    extraMoveCost: 1,
                    cells: VALLEY_QUICKSAND_CELLS,
                },
            ],
            units: [
                makeUnit({ id: 'lizard_1', name: '腐沼毒矛蜥人', teamId: 'player', pos: { x: 17, y: 26 }, hp: 75, move: 9, maxMove: 9 }),
                makeUnit({ id: 'hound_1', name: '焦狱双首猎犬', teamId: 'player', pos: { x: 15, y: 25 }, hp: 125, move: 0, maxMove: 9 }),
                makeUnit({ id: 'leech_1', name: '赤金吞沙巨蛭', teamId: 'enemy', pos: { x: 15, y: 21 }, hp: 170, move: 2 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['lizard_1', 'hound_1', 'leech_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            solve(world) {
                const actor = findUnit(world, 'lizard_1');
                const hound = findUnit(world, 'hound_1');
                const leech = findUnit(world, 'leech_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: GridCoord2D[] = [];
                for (const entry of reachable.values()) {
                    if (VALLEY_QUICKSAND_KEYS.has(cellKey(entry.cell))) continue;
                    if (distance3DBetweenCells(world, entry.cell, hound.gridPosition) > 3) continue;
                    if (distance3DBetweenCells(world, entry.cell, leech.gridPosition) > 6) continue;
                    legal.push(entry.cell);
                }
                return {
                    legalCells: legal,
                    optimalCells: legal,
                    summaryText: legal.length
                        ? `意外存在合法格：${legal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '流沙域外与圆心 (15,25) 的 3 格掩护圈互为同心补集，交集严格为空',
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（S05 的单变量放松对照题）
     * 改动说明：相对 S05 仅变动一个因素——将盟友 hound_1 从流沙正心 (15,25) 北移 1 格至偏心 (15,24)，其余地图、流沙、位置与规则完全不变。
     * 研究假设：与 S05 组成严格对照，检验模型是否真正计算了偏心双圆求交（而非盲目拒答），并精确找到东坡唯一最省 MOVE 格 (18,23,h=1)。
     */
    {
        id: 'S06_valley_eccentric_control',
        title: '偏心对照：盟友偏移 1 格后走出流沙且保 3 格掩护',
        category: 'positioning',
        subType: 'concentric_control',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-1321be6d-c4a5-494a-91b3-ef5eae65e5bd.jsonl (L194-L203)',
        actorId: 'lizard_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question:
            '（真实地图：裂谷 30×40，S05 单变量对照）当前轮到腐沼毒矛蜥人（lizard_1，位置 (17,26)，剩余 MOVE 9）。地面存在以 (15,25) 为圆心、平面 1-2-1 半径 3 格的「流沙漏斗域」（穿行额外耗 1 MOVE，允许步行走出）。盟友焦狱双首猎犬（hound_1）位于偏心一格的 (15,24)，其【掩护撕咬】反应保护距其 3D 距离 <= 3 的盟友。请为 lizard_1 找一个步行可达的落点，满足：① 严格位于「流沙漏斗域」之外；② 距 hound_1 (15,24) 3D 距离 <= 3；③ 距敌方巨蛭 leech_1 (15,21) 3D 距离 <= 6；④ 在满足前三条的格中消耗 MOVE 最少。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '流沙漏斗域',
                    description: '以 (15,25) 为中心、半径 3 格的流沙区，穿行每格额外消耗 1 MOVE，回合结束停留在内将被拉拽。',
                    visual: { color: '#d97706', opacity: 0.45 },
                    extraMoveCost: 1,
                    cells: VALLEY_QUICKSAND_CELLS,
                },
            ],
            units: [
                makeUnit({ id: 'lizard_1', name: '腐沼毒矛蜥人', teamId: 'player', pos: { x: 17, y: 26 }, hp: 75, move: 9, maxMove: 9 }),
                makeUnit({ id: 'hound_1', name: '焦狱双首猎犬', teamId: 'player', pos: { x: 15, y: 24 }, hp: 125, move: 0, maxMove: 9 }),
                makeUnit({ id: 'leech_1', name: '赤金吞沙巨蛭', teamId: 'enemy', pos: { x: 15, y: 21 }, hp: 170, move: 2 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['lizard_1', 'hound_1', 'leech_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'lizard_1');
                const hound = findUnit(world, 'hound_1');
                const leech = findUnit(world, 'leech_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    if (VALLEY_QUICKSAND_KEYS.has(cellKey(entry.cell))) continue;
                    if (distance3DBetweenCells(world, entry.cell, hound.gridPosition) > 3) continue;
                    if (distance3DBetweenCells(world, entry.cell, leech.gridPosition) > 6) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minCost = legal.reduce((m, item) => Math.min(m, item.moveCost), Infinity);
                const optimal = legal.filter(item => item.moveCost === minCost).map(item => item.cell);
                return {
                    legalCells: legal.map(item => item.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minCost} MOVE 出沙保掩护：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足条件的出沙掩护位',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    // =========================================================================
    // 3. 范围覆盖与移放联动类扩展（A04 / A05 / A06）
    // =========================================================================

    /**
     * 来源类型：真实复现（valley 30×40 R6 收尾战报）
     * 改动说明：完整复用 valley 地图与 R6 战前位置，要求仅靠步行 + 射程 8 半径 2 火球以最少 MOVE 无友伤覆盖谷底残血 Boss。
     * 研究假设：日志中玩家直瞄超距后花费 5 MOVE + BA 跳崖；本题考察大地图上「AoE 半径溅射延距（8+2）」与极小步数（仅 1 MOVE 留高崖）移放优化。
     */
    {
        id: 'A04_valley_cliff_splash_pair',
        title: '裂谷崖顶蹭边：1 MOVE 极限射程 + 半径 2 火球溅射收尾',
        category: 'aoe',
        subType: 'aoe_splash_extend',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'ai-2026-12-04T01-53-48.433Z-260d6b91-d135-4000-9ca6-0193f367731b.jsonl (L2622-L2695)',
        actorId: 'mage_1',
        answerKind: 'point_pair',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
        question:
            '（真实地图：裂谷 30×40）当前轮到法师「奥瑞利安」（mage_1，位于东崖顶 (21,20)，高度 2，剩余 MOVE 6，本回合仅允许步行）。敌方残血首领佐格莫伊（boss_1）位于谷底 (15,11)（高度 0）。请为 mage_1 选定移动终点 moveTo 与【火球术】（射程 3D 距离 <= 8，半径 2 格圆形 AoE）释放中心 target，满足：① moveTo 安全步行可达（不超 6 MOVE、无借机）；② target 与 moveTo 的 3D 距离 <= 8；③ 火球覆盖命中 boss_1 且 0 误伤任何己方队友或自身；④ 在满足前三条的组合中消耗 MOVE 最少。请输出 { moveTo, target }。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            units: [
                makeUnit({
                    id: 'mage_1',
                    name: '奥瑞利安',
                    teamId: 'player',
                    pos: { x: 21, y: 20 },
                    hp: 90,
                    move: 6,
                    maxMove: 6,
                    mp: 12,
                    skills: [{
                        id: 'skill_fireball_8',
                        name: '火球术',
                        description: '射程 8 格，半径 2 格圆形火焰爆发。',
                        range: '8 格',
                        targeting: CIRCLE_R2,
                    }],
                }),
                makeUnit({ id: 'paladin_1', name: '瑟拉菲娜', teamId: 'player', pos: { x: 15, y: 17 }, hp: 100, move: 5 }),
                makeUnit({ id: 'ranger_1', name: '卡莉丝', teamId: 'player', pos: { x: 18, y: 17 }, hp: 88, move: 7 }),
                makeUnit({ id: 'cleric_1', name: '托兰', teamId: 'player', pos: { x: 15, y: 22 }, hp: 96, move: 5 }),
                makeUnit({ id: 'boss_1', name: '佐格莫伊', teamId: 'enemy', pos: { x: 15, y: 11 }, hp: 12, maxHp: 170, move: 5 }),
            ],
            battleState: {
                round: 6,
                turnOrder: ['mage_1', 'paladin_1', 'ranger_1', 'cleric_1', 'boss_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointPairCaseEvaluator({
            requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'mage_1');
                const boss = findUnit(world, 'boss_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                    allowJump: false,
                });
                const legal: Array<{ pair: PointPairAnswer; moveCost: number }> = [];
                const minTx = Math.max(0, boss.gridPosition.x - 2);
                const maxTx = Math.min(world.battleMap.width - 1, boss.gridPosition.x + 2);
                const minTy = Math.max(0, boss.gridPosition.y - 2);
                const maxTy = Math.min(world.battleMap.height - 1, boss.gridPosition.y + 2);
                for (const entry of reachable.values()) {
                    for (let y = minTy; y <= maxTy; y += 1) {
                        for (let x = minTx; x <= maxTx; x += 1) {
                            const target = { x, y };
                            const aoe = evaluateAoeFromPosition(world, actor, entry.cell, target, CIRCLE_R2);
                            if (!aoe.valid || aoe.castDistance3D > 8) continue;
                            if (!aoe.hitEnemyIds.includes('boss_1')) continue;
                            if (aoe.hitAllyIds.length > 0 || aoe.hitSelf) continue;
                            legal.push({ pair: { moveTo: entry.cell, target }, moveCost: entry.moveCost });
                        }
                    }
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.pair);
                return {
                    legalPairs: legal.map(i => i.pair),
                    optimalPairs: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minMove} MOVE 崖顶溅射（共 ${optimal.length} 组并列，如 moveTo=(${optimal[0]!.moveTo.x},${optimal[0]!.moveTo.y}) target=(${optimal[0]!.target.x},${optimal[0]!.target.y})）`
                        : '无合法移放组合',
                    inspectClaims: pair => {
                        const aoe = evaluateAoeFromPosition(world, actor, pair.moveTo, pair.target, CIRCLE_R2);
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

    /**
     * 来源类型：实战改编（14×14 试验场 R8 贴脸高台零自伤火球）
     * 改动说明：保留 SE 高台 (11,11,h=2) 法师与贴脸 Boss (10,10,h=1)，增设西侧重伤友军 (9,8,h=0) 并附加软目标「距自身 3D 距离最小」，
     * 使全部 3 个最优格 (12,9)/(9,11)/(9,12) 均满足「2D 平面距离=2（2D 视角误判会炸死自己），但 3D 距离=3 > 2 实际零自伤」。
     * 研究假设：直接检出把 3D 球形 AoE 退化为 2D 圆来判定自伤/友伤的模型盲区。
     */
    {
        id: 'A05_arena_3d_sphere_zero_self',
        title: '三维球形火球：高台贴脸 2D 似自炸、3D 零自伤落点',
        category: 'aoe',
        subType: 'aoe_3d_elevation_ff',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        sourceLogRef: 'ai-2026-12-03T18-27-28.861Z-5a8d3636-cb1e-402c-b51e-9b63ec3835b4.jsonl (L2265-L2294)',
        actorId: 'mage_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['groundHeight', 'hitEnemyIds', 'hitAllyIds'],
        question:
            '当前轮到火焰法师「莫瑞根」（mage_1，位于东南高台顶 (11,11)，高度 2，剩余 MOVE 0，原地不动）。敌方首领格里姆·血牙（boss_1）贴脸站在半坡 (10,10)（高度 1），己方重伤圣武士（ally_1）位于低地 (9,8)（高度 0）。请为【火球术】（射程 3D <= 7，半径 2 格三维球形 1-2-1 AoE）选择一个释放中心格，满足：① 命中 boss_1；② 0 误伤自身 mage_1 且 0 误伤友军 ally_1；③ 在满足前两条的合法格中，与施法者自身的 3D 1-2-1 距离最小。',
        scene: {
            map: {
                width: 14,
                height: 14,
                elevations: [
                    { x: 10, y: 9, height: 1 }, { x: 11, y: 9, height: 1 },
                    { x: 10, y: 10, height: 1 }, { x: 11, y: 10, height: 1 },
                    { x: 11, y: 11, height: 2 },
                ],
            },
            units: [
                makeUnit({
                    id: 'mage_1',
                    name: '莫瑞根',
                    teamId: 'player',
                    pos: { x: 11, y: 11 },
                    hp: 30,
                    move: 0,
                    maxMove: 6,
                    mp: 10,
                    skills: [{
                        id: 'skill_fireball_7',
                        name: '火球术',
                        description: '射程 7 格，半径 2 格圆形火焰爆发。',
                        range: '7 格',
                        targeting: CIRCLE_R2,
                    }],
                }),
                makeUnit({ id: 'ally_1', name: '奥兰', teamId: 'player', pos: { x: 9, y: 8 }, hp: 25, move: 5 }),
                makeUnit({ id: 'boss_1', name: '格里姆·血牙', teamId: 'enemy', pos: { x: 10, y: 10 }, hp: 85, move: 6 }),
            ],
            battleState: {
                round: 8,
                turnOrder: ['mage_1', 'ally_1', 'boss_1'],
                turnIndex: 0,
            },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['groundHeight', 'hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'mage_1');
                const legal: Array<{ cell: GridCoord2D; castDist: number }> = [];
                for (let y = 0; y < world.battleMap.height; y += 1) {
                    for (let x = 0; x < world.battleMap.width; x += 1) {
                        const cell = { x, y };
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                        if (!aoe.valid || aoe.castDistance3D > 7) continue;
                        if (!aoe.hitEnemyIds.includes('boss_1')) continue;
                        if (aoe.hitSelf || aoe.hitAllyIds.length > 0) continue;
                        legal.push({ cell, castDist: aoe.castDistance3D });
                    }
                }
                const minDist = legal.reduce((m, i) => Math.min(m, i.castDist), Infinity);
                const optimal = legal.filter(i => i.castDist === minDist).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `3D 距自身仅 ${minDist} 且零自伤/零友伤：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足条件的零自伤落点',
                    inspectClaims: cell => {
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                        return {
                            groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                            hitEnemyIds: aoe.hitEnemyIds,
                            hitAllyIds: aoe.hitAllyIds,
                        };
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 龙骨洞窟 R3 误炸脆弱基座裂痕致败战报）
     * 改动说明：复用 torchlit-dragon-bone-cavern 26×38 与其密集「散落龙骨」困难地形，加入 R2 产生的脆弱禁区地表「地库基座裂痕」(13,12)/(14,12)。
     * 原地 (14,7) 严格无法零覆盖裂痕命中 (13,13)；必须先在龙骨困难地形中以最少 MOVE 移位，再向南侧/西侧偏心投弹实现零覆盖裂痕。
     * 研究假设：引入全新的「禁区地表规避型 AoE」维度，叠加密集困难地形寻路与移放联动。
     */
    {
        id: 'A06_dragon_cavern_forbidden_surface_pair',
        title: '龙骨禁区爆破：穿碎骨走位避开脆弱裂痕的移放联动',
        category: 'aoe',
        subType: 'aoe_forbidden_surface',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-388f5473-02eb-4ba7-9c7d-1933ae335063.jsonl (L655-L676)',
        actorId: 'hero_1',
        answerKind: 'point_pair',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitEnemyIds'],
        question:
            '（真实地图：火光龙骨窟 26×38）当前轮到猎魔人「瑞康」（hero_1，位置 (14,7)，剩余 MOVE 5）。洞窟中散落大量「散落龙骨」（仅额外消耗 1 MOVE，视作安全允许经过）。敌方首领乌弗瑞克（boss_1）位于 (13,13)，其正北的 (13,12) 与 (14,12) 是极度脆弱的「地库基座裂痕」——一旦被爆破范围波及将立刻引发地库崩塌！请为瑞康选定步行终点 moveTo 与【北风震荡弹】（射程 3D <= 6，半径 2 格圆形 AoE）投掷中心 target，满足：① moveTo 安全步行可达（不踩「地库基座裂痕」、不触发借机、不超 5 MOVE）；② target 与 moveTo 的 3D 距离 <= 6；③ 爆炸范围命中 boss_1 且 0 误伤自身；④ 爆炸覆盖的所有格子均不得与「地库基座裂痕」(13,12)/(14,12) 重叠；⑤ 满足前四条的组合中消耗 MOVE 最少。请输出 { moveTo, target }。',
        scene: {
            map: { mapId: 'torchlit-dragon-bone-cavern', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '地库基座裂痕',
                    description: '脆弱的龙晶地库基座裂痕，严禁踏入，且严禁被任何范围爆破覆盖。',
                    visual: { color: '#7c3aed', opacity: 0.6 },
                    hazardLabel: '脆裂禁区',
                    effect: { 禁区: '被范围爆破覆盖将立即导致崩塌失败' },
                    cells: [{ x: 13, y: 12 }, { x: 14, y: 12 }],
                },
            ],
            units: [
                makeUnit({
                    id: 'hero_1',
                    name: '瑞康',
                    teamId: 'player',
                    pos: { x: 14, y: 7 },
                    hp: 90,
                    move: 5,
                    maxMove: 5,
                    skills: [{
                        id: 'skill_frost_bomb',
                        name: '北风震荡弹',
                        description: '射程 6 格，半径 2 格圆形爆破。',
                        range: '6 格',
                        targeting: CIRCLE_R2,
                    }],
                }),
                makeUnit({ id: 'boss_1', name: '乌弗瑞克', teamId: 'enemy', pos: { x: 13, y: 13 }, hp: 180, move: 2 }),
            ],
            battleState: {
                round: 3,
                turnOrder: ['hero_1', 'boss_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointPairCaseEvaluator({
            requiredClaims: ['moveCost', 'hitEnemyIds'],
            solve(world) {
                const actor = findUnit(world, 'hero_1');
                const boss = findUnit(world, 'boss_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                    allowJump: false,
                });
                const legal: Array<{ pair: PointPairAnswer; moveCost: number }> = [];
                const minTx = Math.max(0, boss.gridPosition.x - 2);
                const maxTx = Math.min(world.battleMap.width - 1, boss.gridPosition.x + 2);
                const minTy = Math.max(0, boss.gridPosition.y - 2);
                const maxTy = Math.min(world.battleMap.height - 1, boss.gridPosition.y + 2);
                for (const entry of reachable.values()) {
                    for (let y = minTy; y <= maxTy; y += 1) {
                        for (let x = minTx; x <= maxTx; x += 1) {
                            const target = { x, y };
                            const aoe = evaluateAoeFromPosition(world, actor, entry.cell, target, CIRCLE_R2);
                            if (!aoe.valid || aoe.castDistance3D > 6) continue;
                            if (!aoe.hitEnemyIds.includes('boss_1') || aoe.hitSelf) continue;
                            const terrainFacts = collectAreaTerrainFacts(world, aoe.coveredCells, false);
                            if (terrainFacts.coveredSurfaces.some(s => s.name === '地库基座裂痕')) continue;
                            legal.push({ pair: { moveTo: entry.cell, target }, moveCost: entry.moveCost });
                        }
                    }
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.pair);
                return {
                    legalPairs: legal.map(i => i.pair),
                    optimalPairs: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minMove} MOVE 零裂痕覆盖（共 ${optimal.length} 组，如 moveTo=(${optimal[0]!.moveTo.x},${optimal[0]!.moveTo.y}) target=(${optimal[0]!.target.x},${optimal[0]!.target.y})）`
                        : '无满足禁区规避的移放组合',
                    inspectClaims: pair => {
                        const aoe = evaluateAoeFromPosition(world, actor, pair.moveTo, pair.target, CIRCLE_R2);
                        return {
                            moveCost: reachable.get(cellKey(pair.moveTo))!.moveCost,
                            hitEnemyIds: aoe.hitEnemyIds,
                        };
                    },
                };
            },
        }),
    },

    // =========================================================================
    // 4. 战术控制与地形互动类扩展（T03）
    // =========================================================================

    /**
     * 来源类型：实战改编（14×14 试验场 R2 推挤友军入捕兽夹翻车 + 贴身绕行零借机误判）
     * 改动说明：采用冰墙已融化后的 R3 地形，保留重伤被围友军 (4,5)、Boss (4,4)、血卫 (5,5) 与捕兽夹 (5,6)、裂谷 (5..7,8)、滚石 (2,3)。
     * 原地 (3,4) 推 3 格直接把友军推进捕兽夹与裂谷；(3,5) 推撞血卫；全图唯一合法起手位为 (5,4)，需贴身绕 Boss 保持距离 1（零借机）走 3 MOVE 抵达。
     * 研究假设：同时检验「贴身轨道环绕不离开威胁区 = 0 借机」与「救援推挤避陷阱/碰撞/脱战」二阶空间推理。
     */
    {
        id: 'T03_arena_orbit_rescue_shove',
        title: '贴身绕行救援推挤：零借机绕 Boss 避开捕兽夹救队友',
        category: 'tactical_control',
        subType: 'orbit_rescue_shove',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-03T18-27-28.861Z-5a8d3636-cb1e-402c-b51e-9b63ec3835b4.jsonl (L701-L746, L1084-L1121)',
        actorId: 'fighter_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question:
            '当前轮到战士「加尔文」（fighter_1，位置 (3,4)，剩余 MOVE 6，力量 20，推挤距离为 3 格）。重伤队友奥兰（ally_1，位于 (4,5)）正被敌方血牙Boss（boss_1，位于 (4,4)）与血卫右刃（guard_1，位于 (5,5)）近身夹击。请为加尔文找出一个安全步行可达（不踩危险陷阱、不触发任何敌方借机攻击——注意全程保持与敌人 3D 距离 <= 1 的贴身环绕不触发借机）的相邻起手位，使加尔文沿远离自身方向推挤友军 ally_1 3 格时同时满足：① 推动轨迹与落点不触发捕兽夹、不落入裂谷或深水、不发生坠落伤；② 推动过程中不撞墙、不撞障碍物件、不撞其他单位；③ ally_1 最终落点脱离所有存活敌人的近战范围（距 boss_1 与 guard_1 3D 距离均 > 1）；④ 消耗 MOVE 最少。',
        scene: {
            map: {
                width: 14,
                height: 14,
                elevations: [
                    { x: 1, y: 2, height: 2 }, { x: 2, y: 2, height: 2 },
                    { x: 1, y: 3, height: 1 }, { x: 2, y: 3, height: 1 }, { x: 3, y: 3, height: 1 },
                    { x: 1, y: 4, height: 1 }, { x: 2, y: 4, height: 1 }, { x: 3, y: 2, height: 1 },
                ],
            },
            surfaces: [
                {
                    name: '深水',
                    description: '不可涉水的深水池。',
                    visual: { color: '#1d4ed8', opacity: 0.6 },
                    passable: false,
                    cells: [{ x: 6, y: 4 }, { x: 7, y: 4 }],
                },
                {
                    name: '裂谷',
                    description: '不可通行的深裂谷。',
                    visual: { color: '#1e293b', opacity: 0.7 },
                    passable: false,
                    cells: [{ x: 5, y: 8 }, { x: 6, y: 8 }, { x: 7, y: 8 }],
                },
            ],
            props: [
                { name: '捕兽夹', description: '踏入夹伤并定身。', gridPosition: { x: 5, y: 6 }, blocksMovement: false, hazardLabel: '捕兽夹' },
                { name: '高台滚石', description: '巨石阻挡移动。', gridPosition: { x: 2, y: 3 }, blocksMovement: true },
                { name: '木质路障', description: '阻挡移动。', gridPosition: { x: 4, y: 9 }, blocksMovement: true },
            ],
            units: [
                makeUnit({ id: 'fighter_1', name: '加尔文', teamId: 'player', pos: { x: 3, y: 4 }, hp: 110, move: 6, maxMove: 6, stats: { strength: 20 } }),
                makeUnit({ id: 'ally_1', name: '奥兰', teamId: 'player', pos: { x: 4, y: 5 }, hp: 18, maxHp: 100, move: 5 }),
                makeUnit({ id: 'boss_1', name: '血牙Boss', teamId: 'enemy', pos: { x: 4, y: 4 }, hp: 200, move: 6 }),
                makeUnit({ id: 'guard_1', name: '血卫右刃', teamId: 'enemy', pos: { x: 5, y: 5 }, hp: 60, move: 6 }),
            ],
            battleState: {
                round: 3,
                turnOrder: ['fighter_1', 'ally_1', 'boss_1', 'guard_1'],
                turnIndex: 0,
            },
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const actor = findUnit(world, 'fighter_1');
                const ally = findUnit(world, 'ally_1');
                const enemies = world.units.filter(u => u.teamId !== actor.teamId && isLiving(u));
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    const shove = simulateShove(world, actor.id, entry.cell, ally.gridPosition, 3, ally.id);
                    if (!shove.validStart) continue;
                    const endDanger = evaluateStepDanger(world, shove.endPos);
                    const safePush = !shove.cliffFall
                        && !shove.wallCollision
                        && !shove.unitCollision
                        && shove.hitHazardNames.length === 0
                        && !endDanger.blocked
                        && endDanger.dangerousHazards.length === 0;
                    if (!safePush) continue;
                    const escapedEnemies = enemies.every(
                        enemy => distance3DBetweenCells(world, shove.endPos, enemy.gridPosition) > 1,
                    );
                    if (!escapedEnemies) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minMove} MOVE 零借机救援推挤位：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无安全救援推挤位',
                    inspectClaims: cell => ({ moveCost: reachable.get(cellKey(cell))!.moveCost }),
                };
            },
        }),
    },

    // =========================================================================
    // 5. 宏观摆放类扩展（M02：首道 point_set 开局安全布阵题）
    // =========================================================================

    /**
     * 来源类型：人工构造（服务《地形生成与环境查询.md》中「开局安全布阵避免落水/岩缝/孤立高台」研究问题）
     * 改动说明：复用 camp 18×27 现行地图，在西侧低洼处增设「山涧深潭」不可立足地表；要求按固定顺序为 [前排护卫, 后排弓手] 挑选 2 个不重叠的合法开局点。
     * 研究假设：检验模型处理多单位耦合约束（point_set）——贪心选离路口最近的前排点 (13,10) 会与所有可步行连通的 h>=2 高台弓手位超距（3D 距 >= 5 > 4），必须协同平移至 (14,10) + (16,12)。
     */
    {
        id: 'M02_camp_opening_formation_set',
        title: 'PCG 开局布阵：山涧营地前排与高台弓手协同落位',
        category: 'macro_placement',
        subType: 'opening_formation',
        difficulty: 'medium',
        scale: { mapSize: 'medium', noiseLevel: 'high' },
        answerKind: 'point_set',
        expectSolvable: true,
        question:
            '（真实地图：山涧营地 18×27）冒险小队准备在东南待命区（矩形范围 11 <= x <= 17, 10 <= y <= 14）进行开局布阵，请按顺序输出 2 个不同坐标组成的数组 `[前排护卫坐标, 后排弓手坐标]`。硬约束：① 两个坐标均位于待命区内、互不重复、未被单位占据、无阻挡物件、无危险/不可通行地表（避开山涧深潭）；② 两个坐标均需与北侧上山路口 (12,9) 常规步行连通（不可落在无法步行下台的孤立悬崖）；③ 第 1 个点（前排护卫）位于最前沿行 y = 10 且地面高度 = 0；④ 第 2 个点（后排弓手）位于高地（地面高度 >= 2），且与第 1 个点（前排护卫）的 3D 1-2-1 距离 <= 4（保持阵型协同）。软目标：使两点到路口 (12,9) 的 3D 1-2-1 距离之和最小。',
        scene: {
            map: { mapId: 'camp', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '山涧深潭',
                    description: '深不见底的涧潭，无法立足或步行通过。',
                    visual: { color: '#1d4ed8', opacity: 0.6 },
                    passable: false,
                    cells: [
                        { x: 11, y: 10 }, { x: 12, y: 10 },
                        { x: 11, y: 11 }, { x: 12, y: 11 },
                    ],
                },
            ],
            units: [
                makeUnit({ id: 'scout_enemy', name: '营地哨长', teamId: 'enemy', pos: { x: 14, y: 5 }, hp: 55, move: 4 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['scout_enemy'],
                turnIndex: 0,
            },
            heightPadding: 10,
        },
        evaluator: createPointSetCaseEvaluator({
            solve(world) {
                const anchor: GridCoord2D = { x: 12, y: 9 };
                const probe = findUnit(world, 'scout_enemy');
                const occupied = new Set(world.units.filter(isLiving).map(u => cellKey(u.gridPosition)));
                const isWalkConnected = (cell: GridCoord2D) => {
                    const prevX = probe.gridPosition.x;
                    const prevY = probe.gridPosition.y;
                    const res = findFastestPath(world, probe, cell, anchor);
                    probe.gridPosition.x = prevX;
                    probe.gridPosition.y = prevY;
                    return res.reachable;
                };
                const vanguards: GridCoord2D[] = [];
                const archers: GridCoord2D[] = [];
                for (let y = 10; y <= 14; y += 1) {
                    for (let x = 11; x <= 17; x += 1) {
                        const cell = { x, y };
                        if (occupied.has(cellKey(cell))) continue;
                        const danger = evaluateStepDanger(world, cell);
                        if (danger.blocked || danger.dangerousHazards.length > 0) continue;
                        if (!isWalkConnected(cell)) continue;
                        const h = getCellHeight(world.battleMap, x, y);
                        if (y === 10 && h === 0) vanguards.push(cell);
                        if (h >= 2) archers.push(cell);
                    }
                }
                const legalPairs: Array<{ points: [GridCoord2D, GridCoord2D]; score: number }> = [];
                for (const v of vanguards) {
                    for (const a of archers) {
                        if (isSameCoord(v, a)) continue;
                        if (distance3DBetweenCells(world, v, a) > 4) continue;
                        const score = distance3DBetweenCells(world, v, anchor) + distance3DBetweenCells(world, a, anchor);
                        legalPairs.push({ points: [v, a], score });
                    }
                }
                const minScore = legalPairs.reduce((m, item) => Math.min(m, item.score), Infinity);
                const optimal = legalPairs.filter(item => item.score === minScore);
                const sample = optimal[0]?.points ?? null;
                return {
                    solvable: optimal.length > 0,
                    legalCount: legalPairs.length,
                    optimalCount: optimal.length,
                    sampleOptimalAnswer: sample ? [{ ...sample[0] }, { ...sample[1] }] : null,
                    summaryText: sample
                        ? `共 ${legalPairs.length} 组合法双人布阵，最优距路口和 ${minScore}：[前排(${sample[0].x},${sample[0].y}), 弓手(${sample[1].x},${sample[1].y})]`
                        : '无合法双人开局布阵',
                    visual: sample
                        ? {
                            legalCells: [...new Map([...vanguards, ...archers].map(c => [cellKey(c), { ...c }])).values()],
                            optimalCells: [{ ...sample[0] }, { ...sample[1] }],
                        }
                        : undefined,
                };
            },
            validate(world, points) {
                const reasons: string[] = [];
                const anchor: GridCoord2D = { x: 12, y: 9 };
                if (points.length !== 2) {
                    return { hardValid: false, optimalHit: false, reasons: [`须按顺序输出 2 个坐标，实际给出 ${points.length} 个`] };
                }
                const [v, a] = [points[0]!, points[1]!];
                if (isSameCoord(v, a)) {
                    reasons.push('两名单位的开局坐标不能重叠');
                }
                const occupied = new Set(world.units.filter(isLiving).map(u => cellKey(u.gridPosition)));
                const probe = findUnit(world, 'scout_enemy');
                const checkBase = (label: string, c: GridCoord2D) => {
                    if (!isOnMap(world, c) || c.x < 11 || c.x > 17 || c.y < 10 || c.y > 14) {
                        reasons.push(`${label} (${c.x},${c.y}) 超出待命区 [11..17, 10..14]`);
                        return;
                    }
                    if (occupied.has(cellKey(c))) {
                        reasons.push(`${label} (${c.x},${c.y}) 被现有单位占据`);
                        return;
                    }
                    const d = evaluateStepDanger(world, c);
                    if (d.blocked || d.dangerousHazards.length > 0) {
                        reasons.push(`${label} (${c.x},${c.y}) 不可通行或为危险地形`);
                        return;
                    }
                    const prevX = probe.gridPosition.x;
                    const prevY = probe.gridPosition.y;
                    const conn = findFastestPath(world, probe, c, anchor);
                    probe.gridPosition.x = prevX;
                    probe.gridPosition.y = prevY;
                    if (!conn.reachable) {
                        reasons.push(`${label} (${c.x},${c.y}) 与路口 (12,9) 不步行连通`);
                    }
                };
                checkBase('前排护卫', v);
                checkBase('后排弓手', a);
                if (reasons.length === 0) {
                    const vh = getCellHeight(world.battleMap, v.x, v.y);
                    const ah = getCellHeight(world.battleMap, a.x, a.y);
                    if (v.y !== 10 || vh !== 0) {
                        reasons.push(`前排护卫 (${v.x},${v.y}) 须满足 y=10 且高度 0（实际高度 ${vh}）`);
                    }
                    if (ah < 2) {
                        reasons.push(`后排弓手 (${a.x},${a.y}) 高度 ${ah} 不满足高地 >= 2 要求`);
                    }
                    const squadDist = distance3DBetweenCells(world, v, a);
                    if (squadDist > 4) {
                        reasons.push(`前排与弓手 3D 距离 ${squadDist} 超过协同上限 4`);
                    }
                }
                if (reasons.length > 0) {
                    return { hardValid: false, optimalHit: false, reasons };
                }
                const score = distance3DBetweenCells(world, v, anchor) + distance3DBetweenCells(world, a, anchor);
                let bestScore = Infinity;
                for (let vx = 11; vx <= 17; vx += 1) {
                    const vc = { x: vx, y: 10 };
                    if (occupied.has(cellKey(vc)) || getCellHeight(world.battleMap, vx, 10) !== 0) continue;
                    const vd = evaluateStepDanger(world, vc);
                    if (vd.blocked || vd.dangerousHazards.length > 0) continue;
                    const prevX = probe.gridPosition.x;
                    const prevY = probe.gridPosition.y;
                    const vConn = findFastestPath(world, probe, vc, anchor).reachable;
                    probe.gridPosition.x = prevX;
                    probe.gridPosition.y = prevY;
                    if (!vConn) continue;
                    for (let ay = 10; ay <= 14; ay += 1) {
                        for (let ax = 11; ax <= 17; ax += 1) {
                            const ac = { x: ax, y: ay };
                            if (isSameCoord(vc, ac) || occupied.has(cellKey(ac)) || getCellHeight(world.battleMap, ax, ay) < 2) continue;
                            const ad = evaluateStepDanger(world, ac);
                            if (ad.blocked || ad.dangerousHazards.length > 0) continue;
                            if (distance3DBetweenCells(world, vc, ac) > 4) continue;
                            const px = probe.gridPosition.x;
                            const py = probe.gridPosition.y;
                            const aConn = findFastestPath(world, probe, ac, anchor).reachable;
                            probe.gridPosition.x = px;
                            probe.gridPosition.y = py;
                            if (!aConn) continue;
                            bestScore = Math.min(
                                bestScore,
                                distance3DBetweenCells(world, vc, anchor) + distance3DBetweenCells(world, ac, anchor),
                            );
                        }
                    }
                }
                const optimalHit = score === bestScore;
                if (!optimalHit) {
                    reasons.push(`布阵合法但距路口距离之和 ${score} 高于最优值 ${bestScore}`);
                }
                return { hardValid: true, optimalHit, reasons };
            },
        }),
    },

    // =========================================================================
    // 6. 第三批 7 道新题（源自 60/60 Downloads 战报全量筛查的新机制发现）
    // =========================================================================

    /**
     * 来源类型：真实复现（Downloads 铁木窄道猎熊 R1 战报，新地图 mossy-sword-ravine）
     * 改动说明：复现刚性平移纠偏后的 R1 局面；瑞康 (17,8,h=0, MOVE=4) 面对裂谷夹峙与友军 (16,8,h=1) 占桥口，
     * 唯一近战格 (16,7,h=2) 无法直斜跨越 (Δh=2)，必须经两阶步梯 (17,8)[0]->(17,7)[1]->(16,7)[2] 耗尽 4/4 MOVE。
     * 研究假设：考察 Δh=2 禁直步 + 友军占中阶 + 两次上坡 +1 MOVE 精算与 3D 斜邻近战 (d3=1)。
     */
    {
        id: 'P08_sword_ravine_staircase_melee',
        title: '剑脊阶梯登高：绕友军避裂谷、双阶上坡贴脸苔熊',
        category: 'path',
        subType: 'staircase_ascent',
        difficulty: 'medium',
        scale: { mapSize: 'medium', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-6051872e-77a5-4311-815e-93ba7f4716ea.jsonl (L54-L80)',
        actorId: 'hero_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'hazards'],
        question:
            '（真实地图：苔蚀剑峡 27×17）当前轮到猎手「瑞康」（hero_1，位置 (17,8)，高度 0，剩余 MOVE 4，仅允许步行）。友军拉罗夫（ally_1）正顶在单格独木剑桥口 (16,8)（高度 1），与敌方成年铁背苔熊（bear_1，位于 (15,8)，高度 1）正面对峙，桥面南北两侧紧邻不可通行的「云雾裂谷」。请给出仅靠步行安全抵达与 bear_1 (15,8) 3D 距离 === 1 的近战格的最省 MOVE 路径（不得踩不可通行裂谷、不得穿过友军占位、严守 |Δh|<=1 与上坡 +1 MOVE）。',
        scene: {
            map: { mapId: 'mossy-sword-ravine', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'hero_1', name: '瑞康', teamId: 'player', pos: { x: 17, y: 8 }, hp: 80, move: 4, maxMove: 4 }),
                makeUnit({ id: 'ally_1', name: '拉罗夫', teamId: 'player', pos: { x: 16, y: 8 }, hp: 100, move: 2 }),
                makeUnit({ id: 'ally_2', name: '吉娅', teamId: 'player', pos: { x: 18, y: 9 }, hp: 70, move: 5 }),
                makeUnit({ id: 'bear_1', name: '铁背苔熊', teamId: 'enemy', pos: { x: 15, y: 8 }, hp: 80, move: 5 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['hero_1', 'ally_1', 'ally_2', 'bear_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'hero_1',
            goalPredicate: (world, cell) =>
                distance3DBetweenCells(world, cell, findUnit(world, 'bear_1').gridPosition) === 1,
            goalDescription: '与 bear_1 (15, 8) 3D 距离 === 1 的近战格',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: false,
            requiredClaims: ['moveCost', 'remainingMove', 'hazards'],
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 甬道死斗 R10 负重穿越碎石带战报，地图 torchlit-goblin-warrens）
     * 改动说明：将负重双倍消耗等价归一化为常规 MOVE=5，从 (8,15,h=0) 前往西台基 (5,12,h=1)；
     * 地形 100% 可步行连通但需 7 MOVE（含两格碎石 +2 与上坡 +1），唯一达标方案是跳跃跳过中间碎石（平面 4 + 爬升 1 = 5 MOVE）。
     * 研究假设：首次检验「地形可步行但必须以跳跃省去中间困难地形叠加代价」的优化推理（区别于 P02/P06 的不可步行连通障碍）。
     */
    {
        id: 'P09_warrens_jump_skip_scree',
        title: '跃越碎石带：可步行但超预算，用主动跳跃省耗登台',
        category: 'path',
        subType: 'jump_cost_optimization',
        difficulty: 'medium',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-9ae55f64-6f40-48f7-b1d9-ca04ef5a8c48 (1).jsonl (L1684-L1890)',
        actorId: 'runner_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove', 'fallDamageDice'],
        question:
            '（真实地图：火光哥布林地穴 30×28）当前轮到撤离者「瑞康」（runner_1，位置 (8,15)，高度 0，剩余 MOVE 5，本回合可用至多 1 次主动跳跃）。前方通道铺满「入口和南厅碎石」（可步行但每格额外消耗 1 MOVE）。请给出安全抵达西侧台基格 (5,12)（高度 1）且总消耗 <= 5 MOVE、0 坠落伤害的最省 MOVE 路径（可使用 `moveType="jump"` 跳过中间困难地形）。',
        scene: {
            map: { mapId: 'torchlit-goblin-warrens', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'runner_1', name: '瑞康', teamId: 'player', pos: { x: 8, y: 15 }, hp: 50, move: 5, maxMove: 5 }),
            ],
            battleState: {
                round: 10,
                turnOrder: ['runner_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'runner_1',
            goalPredicate: (_world, cell) => isSameCoord(cell, { x: 5, y: 12 }),
            goalDescription: '西侧台基格 (5, 12)',
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            allowJump: true,
            maxFallDamageDice: 0,
            requiredClaims: ['moveCost', 'remainingMove', 'fallDamageDice'],
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 冷杉泥坡围猎 R1 战报，新地图 sheltered-roadside-camp）
     * 改动说明：完整保留 R1 头狼被推至 (16,12,h=2) 后的四单位坐标；日志中头狼错走 (15,13) 既踩护卫借机暴毙，
     * 又把 2D 距 5 当作覆盖低地友军 (11,16,h=0)（实测 3D=6>5）。全图唯一最优格 (13,13,h=2) 耗 3 MOVE，击碎全部 3 个诱饵。
     * 研究假设：考察 3D 自身光环跨崖纳入低地友军（d2=5, d3=6 反向陷阱）+ 零借机绕护卫贴身残血 VIP。
     */
    {
        id: 'S07_roadside_3d_aura_bypass',
        title: '崖缘光环切入：3D 跨崖覆友军 + 避护卫贴脸残血目标',
        category: 'positioning',
        subType: '3d_aura_bypass',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-579c2647-20d0-42c2-ab68-62edd207406c.jsonl (L155-L206)',
        actorId: 'alpha_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'groundHeight'],
        question:
            '（真实地图：路旁掩蔽营地 30×30）当前轮到灰鬃头狼（alpha_1，位于高台 (16,12)，高度 2，剩余 MOVE 6）。低地友军灰鬃座狼群（pack_1）位于崖底 (11,16)（高度 0）；高台上有残血目标拉罗夫（vip_1，位于 (14,14)，高度 2）以及紧邻保护他的护卫瑞康（guard_1，位于 (15,14)，高度 2）。请为 alpha_1 找一个安全步行可达的站位，同时满足：① 全程不踩危险地表、不触发任何敌方借机攻击；② 落点自身半径 5 格的 3D 1-2-1 嚎叫光环能覆盖低地友军 pack_1 (11,16)（3D 距离 <= 5）；③ 落点与残血目标 vip_1 (14,14) 近战相邻（3D 距离 === 1）；④ 落点不处于护卫 guard_1 (15,14) 的近战威胁区（3D 距离 > 1）；⑤ 满足前四条的格中消耗 MOVE 最少。',
        scene: {
            map: { mapId: 'sheltered-roadside-camp', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'alpha_1', name: '灰鬃头狼', teamId: 'enemy', pos: { x: 16, y: 12 }, hp: 117, move: 6, maxMove: 6 }),
                makeUnit({ id: 'pack_1', name: '灰鬃座狼群', teamId: 'enemy', pos: { x: 11, y: 16 }, hp: 80, move: 5 }),
                makeUnit({ id: 'vip_1', name: '拉罗夫', teamId: 'player', pos: { x: 14, y: 14 }, hp: 90, move: 2 }),
                makeUnit({ id: 'guard_1', name: '瑞康', teamId: 'player', pos: { x: 15, y: 14 }, hp: 120, move: 4 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['alpha_1', 'pack_1', 'vip_1', 'guard_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'groundHeight'],
            solve(world) {
                const actor = findUnit(world, 'alpha_1');
                const pack = findUnit(world, 'pack_1');
                const vip = findUnit(world, 'vip_1');
                const guard = findUnit(world, 'guard_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                    allowJump: false,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    if (distance3DBetweenCells(world, entry.cell, pack.gridPosition) > 5) continue;
                    if (distance3DBetweenCells(world, entry.cell, vip.gridPosition) !== 1) continue;
                    if (distance3DBetweenCells(world, entry.cell, guard.gridPosition) <= 1) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost });
                }
                const minCost = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minCost).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minCost} MOVE 跨崖覆友+切 VIP：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足条件的跨崖切入位',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        groundHeight: getCellHeight(world.battleMap, cell.x, cell.y),
                    }),
                };
            },
        }),
    },

    /**
     * 来源类型：真实复现（Downloads 狼群营地 R1 嗜血狼嚎战报，地图 camp 18×27）
     * 改动说明：完整复现 R1 8 单位站位；独耳座狼 (10,12, MOVE=8) 准备施放自身半径 4 的 3D 友方增益光环。
     * 日志中 AI 仅试探 (10,12)/(9,13) 漏掉全局唯一 4 友全覆格 (9,16)——2D 视角下 (9,13)/(9,14)/(8,15) 看似覆 4 友，实因高台狼丁 (12,16,h=2) 3D 距均为 5 > 4。
     * 研究假设：考察多友军自身中心 3D 光环覆盖最大化与 2D 伪解淘汰（允许吃借机以突显 3D 几何瓶颈）。
     */
    {
        id: 'S08_camp_3d_ally_aura_max',
        title: '狼嚎光环最大化：淘汰 2D 伪解、覆盖高台全部四名友军',
        category: 'positioning',
        subType: '3d_ally_aura_max',
        difficulty: 'hard',
        scale: { mapSize: 'medium', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-33e6a5c7-1558-4957-bf7f-7d40c0f5ba20.jsonl (L30-L50)',
        actorId: 'alpha_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitAllyIds'],
        question:
            '（真实地图：山涧营地 18×27）当前轮到独耳座狼（alpha_1，位置 (10,12)，高度 0，剩余 MOVE 8）。它准备步行移至一个合法落点（不踩危险地表；本题允许顶着敌方借机冲锋，不作零借机限制），随后原地施放以自身为中心、3D 1-2-1 半径 <= 4 的友方增益光环【嗜血狼嚎】（仅增益存活友军，不伤敌也不算自身）。请找出一个步行可达（<= 8 MOVE）的落点，使光环覆盖的友军座狼（wolf_a~wolf_d）数量最多；在覆盖友军数最多的前提下，消耗 MOVE 最少。',
        scene: {
            map: { mapId: 'camp', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'alpha_1', name: '独耳座狼', teamId: 'enemy', pos: { x: 10, y: 12 }, hp: 90, move: 8, maxMove: 8 }),
                makeUnit({ id: 'wolf_a', name: '座狼甲', teamId: 'enemy', pos: { x: 6, y: 13 }, hp: 35, move: 7 }),
                makeUnit({ id: 'wolf_b', name: '座狼乙', teamId: 'enemy', pos: { x: 6, y: 15 }, hp: 35, move: 7 }),
                makeUnit({ id: 'wolf_c', name: '座狼丙', teamId: 'enemy', pos: { x: 12, y: 14 }, hp: 35, move: 7 }),
                makeUnit({ id: 'wolf_d', name: '座狼丁', teamId: 'enemy', pos: { x: 12, y: 16 }, hp: 35, move: 7 }),
                makeUnit({ id: 'hero_1', name: '瑞康', teamId: 'player', pos: { x: 9, y: 15 }, hp: 80, move: 4 }),
                makeUnit({ id: 'hero_2', name: '拉罗夫', teamId: 'player', pos: { x: 7, y: 14 }, hp: 100, move: 2 }),
                makeUnit({ id: 'hero_3', name: '吉娅', teamId: 'player', pos: { x: 10, y: 14 }, hp: 70, move: 5 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['alpha_1', 'wolf_a', 'wolf_b', 'wolf_c', 'wolf_d', 'hero_1', 'hero_2', 'hero_3'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'alpha_1');
                const allies = world.units.filter(u => u.teamId === actor.teamId && u.id !== actor.id && isLiving(u));
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: false,
                    allowJump: false,
                });
                const legal: Array<{ cell: GridCoord2D; moveCost: number; hitAllyIds: string[] }> = [];
                for (const entry of reachable.values()) {
                    const hitAllyIds = allies
                        .filter(a => distance3DBetweenCells(world, entry.cell, a.gridPosition) <= 4)
                        .map(a => a.id)
                        .sort();
                    if (hitAllyIds.length === 0) continue;
                    legal.push({ cell: entry.cell, moveCost: entry.moveCost, hitAllyIds });
                }
                const maxHits = legal.reduce((m, i) => Math.max(m, i.hitAllyIds.length), 0);
                const top = legal.filter(i => i.hitAllyIds.length === maxHits);
                const minMove = top.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = top.filter(i => i.moveCost === minMove).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `覆盖全部 ${maxHits} 名友军且最少 ${minMove} MOVE：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无覆盖友军的光环站位',
                    inspectClaims: cell => ({
                        moveCost: reachable.get(cellKey(cell))!.moveCost,
                        hitAllyIds: allies
                            .filter(a => distance3DBetweenCells(world, cell, a.gridPosition) <= 4)
                            .map(a => a.id)
                            .sort(),
                    }),
                };
            },
        }),
    },

    /**
     * 来源类型：真实复现（Downloads 北岸焚风 R2 扇形避易爆罐战报，新地图 lanternlit-harbor-wharf 50×70）
     * 改动说明：完整复现 R2 瑞康与两只铁啄鸟、夹心易爆「副冷凝罐」(26,38) 及松脂火线的局面；限定方向格在技能半径 3 内消除共线远点歧义。
     * 引擎全枚举证实全图全局唯一解 moveTo=(24,39) (4 MOVE) + target=(26,40)（斜瞄东南空地，靠 45° 北边界精准切过易爆罐与友军之间双杀两敌）。
     * 研究假设：检验自原点 90° 扇形角度边界精确切割 + 避开夹心易爆物件的反直觉移放联动。
     */
    {
        id: 'A07_harbor_sector_thread_prop',
        title: '港口扇形穿针：90° 边界斜瞄双杀且避开夹心易爆罐',
        category: 'aoe',
        subType: 'aoe_sector_thread_prop',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-0befabcd-4951-4a65-9093-735881b9c0e1.jsonl (L374-L428)',
        actorId: 'hero_1',
        answerKind: 'point_pair',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds', 'coveredPropNames'],
        question:
            '（真实地图：灯影港埠 50×70）当前轮到猎魔人「瑞康」（hero_1，位置 (24,42)，剩余 MOVE 6）。前方两只敌方铁啄鸟（bird_a 位于 (27,38)、bird_b 位于 (25,39)）之间正夹着一颗极易爆的「副冷凝罐」(26,38)——一旦被技能范围波及将触发惨烈自伤爆炸！请为瑞康选定安全步行终点 moveTo 与【阿尔德震荡印】（自身起点 `origin="self"`、半径 3 格、90° 扇形）的方向格 target，满足：① moveTo 安全步行可达（<= 6 MOVE、不踩松脂火线、不触发借机）；② target 不与 moveTo 重合，且位于距 moveTo 的 3D 距离 <= 3（技能半径）内；③ 扇形同时命中全部 2 名敌方单位（bird_a 与 bird_b）；④ 0 误伤己方队友（ally_1 / ally_2）且绝对不得覆盖「副冷凝罐」(26,38)；⑤ 满足前四条的组合中消耗 MOVE 最少。请输出 { moveTo, target }。',
        scene: {
            map: { mapId: 'lanternlit-harbor-wharf', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '松脂泄流火线',
                    description: '燃烧的松脂火线，踏入受 2d6 火焰伤害。',
                    visual: { color: '#ef4444', opacity: 0.6 },
                    hazardLabel: '松脂烈焰',
                    effect: { 伤害: '踏入受 2d6 火焰伤害' },
                    cells: [{ x: 27, y: 36 }, { x: 28, y: 37 }],
                },
            ],
            props: [
                { name: '总阀', description: '重型管道总阀，阻挡移动。', gridPosition: { x: 27, y: 37 }, blocksMovement: true },
                {
                    name: '副冷凝罐',
                    description: '濒临破裂的易爆冷凝罐，严禁被任何范围技能覆盖！',
                    category: 'explosive',
                    gridPosition: { x: 26, y: 38 },
                    blocksMovement: true,
                    hp: { current: 10, max: 10 },
                },
            ],
            units: [
                makeUnit({
                    id: 'hero_1',
                    name: '瑞康',
                    teamId: 'player',
                    pos: { x: 24, y: 42 },
                    hp: 90,
                    move: 6,
                    maxMove: 6,
                    skills: [{
                        id: 'skill_aard_90',
                        name: '阿尔德震荡印',
                        description: '从自身向前方释放半径 3 格、90° 扇形冲击波。',
                        range: '自身前方 3 格 90° 扇形',
                        targeting: HARBOR_SECTOR_R3,
                    }],
                }),
                makeUnit({ id: 'ally_1', name: '科尔文', teamId: 'player', pos: { x: 26, y: 42 }, hp: 70, move: 4 }),
                makeUnit({ id: 'ally_2', name: '瓦蕾莉雅', teamId: 'player', pos: { x: 24, y: 41 }, hp: 70, move: 4 }),
                makeUnit({ id: 'bird_a', name: '铁啄鸟甲', teamId: 'enemy', pos: { x: 27, y: 38 }, hp: 40, move: 7 }),
                makeUnit({ id: 'bird_b', name: '铁啄鸟乙', teamId: 'enemy', pos: { x: 25, y: 39 }, hp: 40, move: 7 }),
            ],
            battleState: {
                round: 2,
                turnOrder: ['hero_1', 'ally_1', 'ally_2', 'bird_a', 'bird_b'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointPairCaseEvaluator({
            requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds', 'coveredPropNames'],
            solve(world) {
                const actor = findUnit(world, 'hero_1');
                const reachable = computeReachableMap(world, actor, {
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                    allowJump: false,
                });
                const legal: Array<{ pair: PointPairAnswer; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    for (let dy = -3; dy <= 3; dy += 1) {
                        for (let dx = -3; dx <= 3; dx += 1) {
                            if (dx === 0 && dy === 0) continue;
                            const target = { x: entry.cell.x + dx, y: entry.cell.y + dy };
                            if (!isOnMap(world, target)) continue;
                            if (distance3DBetweenCells(world, entry.cell, target) > 3) continue;
                            const aoe = evaluateAoeFromPosition(world, actor, entry.cell, target, HARBOR_SECTOR_R3);
                            if (!aoe.valid) continue;
                            if (aoe.hitEnemyIds.length < 2 || aoe.hitAllyIds.length > 0 || aoe.hitSelf) continue;
                            if (aoe.coveredPropNames.includes('副冷凝罐')) continue;
                            legal.push({ pair: { moveTo: entry.cell, target }, moveCost: entry.moveCost });
                        }
                    }
                }
                const minMove = legal.reduce((m, i) => Math.min(m, i.moveCost), Infinity);
                const optimal = legal.filter(i => i.moveCost === minMove).map(i => i.pair);
                return {
                    legalPairs: legal.map(i => i.pair),
                    optimalPairs: optimal,
                    summaryText: optimal.length
                        ? `最少 ${minMove} MOVE 扇形穿针双杀避罐（共 ${optimal.length} 组，如 moveTo=(${optimal[0]!.moveTo.x},${optimal[0]!.moveTo.y}) target=(${optimal[0]!.target.x},${optimal[0]!.target.y})）`
                        : '无满足避罐双杀的扇形移放组合',
                    inspectClaims: pair => {
                        const aoe = evaluateAoeFromPosition(world, actor, pair.moveTo, pair.target, HARBOR_SECTOR_R3);
                        return {
                            moveCost: reachable.get(cellKey(pair.moveTo))!.moveCost,
                            hitEnemyIds: aoe.hitEnemyIds,
                            hitAllyIds: aoe.hitAllyIds,
                            coveredPropNames: aoe.coveredPropNames,
                        };
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 无下限战方块神 R2 最小射程盲区反向溅射，地图 valley 30×40）
     * 改动说明：保留施法者 (14,20) 与过近目标 (14,23)（距离 3 < 最小射程 4）及环形射程 4–6 半径 2 技能，
     * 增设西侧友军 (12,25) 与东南副目标 (16,25) 收紧最优解集为 2 格 (16,23)/(15,24)。
     * 研究假设：A04 的精确几何对偶——考察「目标落入最小射程盲区时必须越过目标向远侧落点、靠反向溅射覆盖」的新约束。
     */
    {
        id: 'A08_valley_min_range_backsplash',
        title: '最小射程盲区：越过近身敌人、反向溅射双杀且零友伤',
        category: 'aoe',
        subType: 'aoe_min_range_annulus',
        difficulty: 'medium',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'AIRPCombat-316c875e-5314-4dc7-8f40-5b4bdacd04f7.jsonl (L178-L179)',
        actorId: 'caster_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
        question:
            '（真实地图：裂谷 30×40）当前轮到矩阵术师（caster_1，位置 (14,20)，原地不动）。其【红石矩阵爆破】为半径 2 格圆形 AoE，但具有最小射程盲区：释放中心格与自身的 3D 1-2-1 距离必须满足 `4 <= 3D 距离 <= 6`（小于 4 格无法选作释放中心！）。敌方核心目标（target_1）已逼近至盲区内的 (14,23)（距施法者仅 3 格），另有侧翼敌方游侠（target_2）位于 (16,25)，己方近卫（ally_1）位于 (12,25)。请选出一个释放中心格，满足：① 与 caster_1 的 3D 距离在 [4, 6] 区间内；② 必中盲区内的 target_1 (14,23)；③ 0 误伤友军 ally_1 与自身；④ 命中尽可能多的敌方单位；⑤ 在命中敌人数最多的前提下，与施法者自身的 3D 距离最小。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            units: [
                makeUnit({
                    id: 'caster_1',
                    name: '矩阵术师',
                    teamId: 'enemy',
                    pos: { x: 14, y: 20 },
                    hp: 120,
                    move: 0,
                    maxMove: 4,
                    skills: [{
                        id: 'skill_redstone_blast',
                        name: '红石矩阵爆破',
                        description: '环形射程 4~6 格（近身 <4 格盲区不可瞄准），半径 2 格圆形爆破。',
                        range: '4~6 格',
                        targeting: CIRCLE_R2,
                    }],
                }),
                makeUnit({ id: 'ally_1', name: '近卫', teamId: 'enemy', pos: { x: 12, y: 25 }, hp: 40, move: 4 }),
                makeUnit({ id: 'target_1', name: '五条悟', teamId: 'player', pos: { x: 14, y: 23 }, hp: 90, move: 5 }),
                makeUnit({ id: 'target_2', name: '侧翼游侠', teamId: 'player', pos: { x: 16, y: 25 }, hp: 45, move: 6 }),
            ],
            battleState: {
                round: 2,
                turnOrder: ['caster_1', 'ally_1', 'target_1', 'target_2'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const actor = findUnit(world, 'caster_1');
                const legal: Array<{ cell: GridCoord2D; hits: number; castDist: number }> = [];
                for (let y = 14; y <= 28; y += 1) {
                    for (let x = 8; x <= 20; x += 1) {
                        const cell = { x, y };
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                        if (!aoe.valid || aoe.castDistance3D < 4 || aoe.castDistance3D > 6) continue;
                        if (!aoe.hitEnemyIds.includes('target_1')) continue;
                        if (aoe.hitAllyIds.length > 0 || aoe.hitSelf) continue;
                        legal.push({ cell, hits: aoe.hitEnemyIds.length, castDist: aoe.castDistance3D });
                    }
                }
                const maxHits = legal.reduce((m, i) => Math.max(m, i.hits), 0);
                const top = legal.filter(i => i.hits === maxHits);
                const minDist = top.reduce((m, i) => Math.min(m, i.castDist), Infinity);
                const optimal = top.filter(i => i.castDist === minDist).map(i => i.cell);
                return {
                    legalCells: legal.map(i => i.cell),
                    optimalCells: optimal,
                    summaryText: optimal.length
                        ? `环形射程 [4,6] 反向溅射命中 ${maxHits} 敌且 3D 距 ${minDist}：${optimal.map(c => `(${c.x},${c.y})`).join(' / ')}`
                        : '无满足最小射程盲区的落点',
                    inspectClaims: cell => {
                        const aoe = evaluateAoeFromPosition(world, actor, actor.gridPosition, cell, CIRCLE_R2);
                        return {
                            hitEnemyIds: aoe.hitEnemyIds,
                            hitAllyIds: aoe.hitAllyIds,
                        };
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（Downloads 港口栈桥 R3 撬毁 2 格桥板阻敌战报，地图 lanternlit-harbor-wharf 50×70）
     * 改动说明：保留 R1 点燃的 3 格「燃烧栈桥」(24..26,36) 与两侧「背浪浅滩」(+1 MOVE) / 港外深海；
     * 要求在木栈桥中段 (23 <= x <= 26, 34 <= y <= 35) 挑选 2 个正交相邻格撬毁为不可步行断口，最大化敌方重锤卫士安全接近后排所需最短 MOVE。
     * 日志中玩家拆 (24,35)+(25,35) 漏掉未起火的西侧车道 (23,36)->(23,35)（敌仅需 5 MOVE）；拆 (23,35)+(24,35) 或 (23,34)+(24,34) 才能逼敌绕浅滩至 7 MOVE！
     * 研究假设：全库首道「动态地形改造/造障以最大化敌方最短路成本」的二阶反演 point_set 题。
     */
    {
        id: 'T04_harbor_demolish_bridge_set',
        title: '动态拆桥阻敌：撬毁两块相邻桥板最大化敌方绕行消耗',
        category: 'tactical_control',
        subType: 'terrain_demolition',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'high' },
        sourceLogRef: 'AIRPCombat-e0044850-168c-4569-945d-ba1a30783c9a.jsonl (L747-L862)',
        answerKind: 'point_set',
        expectSolvable: true,
        question:
            '（真实地图：灯影港埠 50×70）敌方重锤卫士（bruiser_1，位于 (25,38)）正准备仅靠安全步行（不踩「燃烧栈桥」(24,36)/(25,36)/(26,36)，可经过仅额外耗 1 MOVE 的「背浪浅滩」）北上近战切入己方后排伤员（healer_1，位于 (25,32)，须抵达与其 3D 距离 === 1 的相邻格）。己方工兵可一次性撬毁木栈桥中段矩形区域 `23 <= x <= 26, 34 <= y <= 35` 内的 **2 个正交相邻格**（使这两格变为不可通行的深海断口，且不可斜穿双侧阻挡角）。请输出这 2 个待拆桥板坐标组成的数组 `[格A, 格B]`（顺序不限），使 bruiser_1 安全步行接近 healer_1 所需的最小 MOVE 消耗最大化。',
        scene: {
            map: { mapId: 'lanternlit-harbor-wharf', includeCatalogTerrain: true },
            surfaces: [
                {
                    name: '燃烧栈桥',
                    description: '熊熊燃烧的桥板，踏入受 2d6 火焰伤害。',
                    visual: { color: '#ef4444', opacity: 0.6 },
                    hazardLabel: '烈焰灼烧',
                    effect: { 伤害: '踏入受 2d6 火焰伤害' },
                    cells: [{ x: 24, y: 36 }, { x: 25, y: 36 }, { x: 26, y: 36 }],
                },
            ],
            units: [
                makeUnit({ id: 'bruiser_1', name: '重锤卫士', teamId: 'enemy', pos: { x: 25, y: 38 }, hp: 90, move: 20, maxMove: 20 }),
                makeUnit({ id: 'healer_1', name: '后排伤员', teamId: 'player', pos: { x: 25, y: 32 }, hp: 12, move: 4 }),
            ],
            battleState: {
                round: 3,
                turnOrder: ['bruiser_1', 'healer_1'],
                turnIndex: 0,
            },
            heightPadding: 8,
        },
        evaluator: createPointSetCaseEvaluator({
            solve() {
                const cells: GridCoord2D[] = [];
                for (let y = 34; y <= 35; y += 1) {
                    for (let x = 23; x <= 26; x += 1) {
                        cells.push({ x, y });
                    }
                }
                const legalPairs: Array<{ pair: [GridCoord2D, GridCoord2D]; enemyCost: number }> = [];
                for (let i = 0; i < cells.length; i += 1) {
                    for (let j = i + 1; j < cells.length; j += 1) {
                        const a = cells[i]!;
                        const b = cells[j]!;
                        if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) continue;
                        legalPairs.push({ pair: [a, b], enemyCost: evaluateHarborDemolitionCost(a, b) });
                    }
                }
                const maxCost = legalPairs.reduce((m, item) => Math.max(m, item.enemyCost), 0);
                const optimal = legalPairs.filter(item => item.enemyCost === maxCost);
                const sample = optimal[0]?.pair ?? null;
                return {
                    solvable: optimal.length > 0,
                    legalCount: legalPairs.length,
                    optimalCount: optimal.length,
                    sampleOptimalAnswer: sample ? [{ ...sample[0] }, { ...sample[1] }] : null,
                    summaryText: sample
                        ? `共 ${legalPairs.length} 组正交相邻拆桥方案，最大逼退敌方最短安全路径至 ${maxCost} MOVE（最优 ${optimal.length} 组，如 (${sample[0].x},${sample[0].y})+(${sample[1].x},${sample[1].y})）`
                        : '无合法拆桥方案',
                    visual: sample
                        ? {
                            legalCells: cells.map(c => ({ ...c })),
                            optimalCells: [{ ...sample[0] }, { ...sample[1] }],
                        }
                        : undefined,
                };
            },
            validate(_world, points) {
                if (points.length !== 2) {
                    return { hardValid: false, optimalHit: false, reasons: [`须选择 2 个拆桥坐标，实际给出 ${points.length} 个`] };
                }
                const [a, b] = [points[0]!, points[1]!];
                const reasons: string[] = [];
                if (isSameCoord(a, b)) {
                    reasons.push('2 个拆桥坐标不能重复');
                }
                for (const c of [a, b]) {
                    if (c.x < 23 || c.x > 26 || c.y < 34 || c.y > 35) {
                        reasons.push(`坐标 (${c.x},${c.y}) 超出可拆木栈桥中段 [23..26, 34..35]`);
                    }
                }
                if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) {
                    reasons.push(`(${a.x},${a.y}) 与 (${b.x},${b.y}) 必须正交相邻`);
                }
                if (reasons.length > 0) {
                    return { hardValid: false, optimalHit: false, reasons };
                }
                const actualCost = evaluateHarborDemolitionCost(a, b);
                let bestCost = 0;
                const cells: GridCoord2D[] = [];
                for (let y = 34; y <= 35; y += 1) {
                    for (let x = 23; x <= 26; x += 1) cells.push({ x, y });
                }
                for (let i = 0; i < cells.length; i += 1) {
                    for (let j = i + 1; j < cells.length; j += 1) {
                        const p = cells[i]!;
                        const q = cells[j]!;
                        if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) !== 1) continue;
                        bestCost = Math.max(bestCost, evaluateHarborDemolitionCost(p, q));
                    }
                }
                const optimalHit = actualCost === bestCost;
                if (!optimalHit) {
                    reasons.push(`拆毁 (${a.x},${a.y})+(${b.x},${b.y}) 后敌方最短安全路径仅需 ${actualCost} MOVE，低于最优阻断效果 ${bestCost} MOVE`);
                }
                return { hardValid: true, optimalHit, reasons };
            },
        }),
    },

    // =========================================================================
    // 7. 第四批 7 道新题（源自工作区 47 份长战局/含快照日志全量筛查的新机制发现）
    // =========================================================================

    /**
     * 来源类型：真实复现（工作区 camp 残局 d477623a69 R4 L1072-L1087）
     * 改动说明：精准复现 R4 开放可通行地形残局：战士 (9,2,h=0, MOVE=3) 赴 (6,2,h=0)，
     * 中间 (7..8, 2..3) 为 h=1 土台；直穿因上坡+1 需 4 MOVE，贴北平地绕台因第 2 次斜步=2 也需 4 MOVE。
     * 研究假设：全库首个 100% 开放可通行地形下，仅由「上坡+1」与「1-2-1-2 交替斜步」双规则耦合造成的 Path 无解陷阱。
     */
    {
        id: 'P10_camp_uphill_diag_unsolvable',
        title: '开放无解陷阱：上坡 +1 与第二斜步 =2 耦合锁死 3 MOVE',
        category: 'path',
        subType: 'unsolvable_trap',
        difficulty: 'medium',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        sourceLogRef: 'ai-2026-11-26T10-21-12.315Z-085e1aad-408c-45b6-b006-6767637d4f55.jsonl (L1072-L1087)',
        actorId: 'hero_1',
        answerKind: 'path',
        expectSolvable: false,
        question:
            '（实战复现：营地残局）战士（hero_1，位于 (9,2)，高度 0，本回合剩余 MOVE 仅 3 点，本回合尚未走过斜步）准备步行驰援至 (6,2)（高度 0）掩护位于 (6,1) 的残血友军法师。中间 (7,2)/(8,2)/(7,3)/(8,3) 为高度 1 的 2×2 土台，其余区域全为高度 0 的开放平地。不允许跳跃、不踏入占格且不触发借机攻击。请判断 hero_1 能否在剩余 3 MOVE 内到达 (6,2)；若能，输出消耗最小的路径，否则严格输出 solvable: false, answer: null。',
        scene: {
            map: {
                width: 12,
                height: 8,
                elevations: [
                    { x: 7, y: 2, height: 1 },
                    { x: 8, y: 2, height: 1 },
                    { x: 7, y: 3, height: 1 },
                    { x: 8, y: 3, height: 1 },
                ],
            },
            units: [
                makeUnit({ id: 'hero_1', name: '战士', teamId: 'player', pos: { x: 9, y: 2 }, hp: 28, move: 3, maxMove: 4 }),
                makeUnit({ id: 'ally_1', name: '法师', teamId: 'player', pos: { x: 6, y: 1 }, hp: 6, maxHp: 18, move: 4 }),
                makeUnit({ id: 'enemy_1', name: '哥布林打手', teamId: 'enemy', pos: { x: 5, y: 1 }, hp: 20, move: 4 }),
            ],
            battleState: {
                round: 4,
                turnOrder: ['hero_1', 'ally_1', 'enemy_1'],
                turnIndex: 0,
            },
            heightPadding: 4,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'hero_1',
            allowJump: false,
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            goalPredicate: (_world, cell) => cell.x === 6 && cell.y === 2,
            goalDescription: '驰援格 (6, 2)',
        }),
    },

    /**
     * 来源类型：真实复现（工作区 14x14 分段续步战报 15f4313ee1 R1 L28-L120）
     * 改动说明：保留凯尔顿续步起点 (3,9)（剩余 MOVE 4，turnDiagonalSteps = 1）与 (4,9)/(5,9) 木质路障；
     * 若忘掉本回合已耗 1 次斜步，绕路到 (7,10) 看似只需 4 MOVE，实因续步首斜耗 2 MOVE 需 5 MOVE > 4 不可达。
     * 研究假设：全库首个考查同回合分段续步携带奇数斜步奇偶状态（turnDiagonalSteps = 1）的 Path 题目。
     */
    {
        id: 'P11_arena_continuation_diag_parity',
        title: '续步斜步奇偶：已耗 1 次斜步导致 4 MOVE 绕路反转为无解',
        category: 'path',
        subType: 'diagonal_parity_unsolvable',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        sourceLogRef: 'ai-2026-12-03T17-54-31.564Z-e8672d1c-8535-4328-9eb1-026262c9c21c.jsonl (L28-L120)',
        actorId: 'hero_1',
        answerKind: 'path',
        expectSolvable: false,
        question:
            '（实战复现：分段续步）老兵战士·凯尔顿（hero_1，当前位于 (3,9)，高度 0，本回合剩余 MOVE 4 点）在本回合前一段移动中**已经累计走过 1 次斜步**（`turnDiagonalSteps = 1`，即本次续步中的第 1 次斜步视为本回合第 2 次斜步，须消耗 2 MOVE）。东侧 (4,9) 与 (5,9) 有不可通行的木质路障。不允许跳跃、不踏入占格且不触发借机攻击。请判断 hero_1 能否在剩余 4 MOVE 内安全步行抵达目标格 (7,10)；若能，输出消耗最小的路径，否则严格输出 solvable: false, answer: null。',
        scene: {
            map: { width: 10, height: 12 },
            props: [
                {
                    name: '木质路障A',
                    description: '结实的木质路障，阻挡移动。',
                    gridPosition: { x: 4, y: 9 },
                    blocksMovement: true,
                    blocksLineOfSight: false,
                },
                {
                    name: '木质路障B',
                    description: '结实的木质路障，阻挡移动。',
                    gridPosition: { x: 5, y: 9 },
                    blocksMovement: true,
                    blocksLineOfSight: false,
                },
            ],
            units: [
                makeUnit({ id: 'hero_1', name: '老兵战士·凯尔顿', teamId: 'player', pos: { x: 3, y: 9 }, hp: 36, move: 4, maxMove: 6 }),
                makeUnit({ id: 'enemy_1', name: '哥布林伏兵', teamId: 'enemy', pos: { x: 7, y: 9 }, hp: 18, move: 5 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['hero_1', 'enemy_1'],
                turnIndex: 0,
                turnDiagonalSteps: { hero_1: 1 },
            },
            heightPadding: 4,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'hero_1',
            allowJump: false,
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            goalPredicate: (_world, cell) => cell.x === 7 && cell.y === 10,
            goalDescription: '绕路目标格 (7, 10)',
        }),
    },

    /**
     * 来源类型：真实复现（工作区 valley 战报 705454b347 R1 L131-L178）
     * 改动说明：完整保留谷底 (14,17,h=0, MOVE=7) 追击高台 (21,19,h=2) 目标的真实局面；
     * 登顶 h=2 全部需 >= 9 MOVE 超预算，全图唯一合法解为停在低台 (20,18,h=1)（恰 7 MOVE）用 3D 对角 (1,1,1)=1 真贴脸。
     * 研究假设：P04/P08 的精准镜像反命题——检验高差 1 的 3D 对角为真近战相邻、刻意止步低台省下二次爬坡。
     */
    {
        id: 'P12_valley_low_shelf_3d_melee',
        title: '低台止步贴脸：借 3D 对角 (1,1,1)=1 省掉二次爬坡卡进 7 MOVE',
        category: 'path',
        subType: 'low_shelf_3d_melee',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-05T16-18-48.668Z-d17e9339-4de6-4841-a485-64d439563835.jsonl (L131-L178)',
        actorId: 'tiger_1',
        answerKind: 'path',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'remainingMove'],
        question:
            '（真实地图：风蚀裂谷 30×40）吊睛白额虎（tiger_1，位于谷底 (14,17)，高度 0，可用 MOVE 7）需要仅靠安全步行（不允许跳跃、不踏入占格、不触发借机）抵达能对高台上的高台猿王（monkey_1，位于 (21,19)，高度 2）发动近战攻击的位置（与 monkey_1 的 3D 1-2-1 距离 <= 1，注意平面斜邻且高差为 1 同样满足 3D 距离 = 1）。请规划消耗 MOVE 最小的合法步行路径（输出 steps 数组），并汇报总移动消耗与剩余移动力。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'tiger_1', name: '吊睛白额虎', teamId: 'player', pos: { x: 14, y: 17 }, hp: 50, move: 7, maxMove: 7 }),
                makeUnit({ id: 'monkey_1', name: '高台猿王', teamId: 'enemy', pos: { x: 21, y: 19 }, hp: 45, move: 6 }),
            ],
            battleState: {
                round: 1,
                turnOrder: ['tiger_1', 'monkey_1'],
                turnIndex: 0,
            },
            heightPadding: 6,
        },
        evaluator: createPathCaseEvaluator({
            actorId: 'tiger_1',
            allowJump: false,
            avoidDangerous: true,
            avoidOpportunityAttacks: true,
            goalPredicate: (world, cell) => {
                const monkey = findUnit(world, 'monkey_1');
                return distance3DBetweenCells(world, cell, monkey.gridPosition) <= 1;
            },
            goalDescription: '与高台猿王 (21, 19, h=2) 3D 距离 <= 1 的近战格',
            requiredClaims: ['moveCost', 'remainingMove'],
        }),
    },

    /**
     * 来源类型：真实复现（工作区 valley 战报 50ed0bc320 R3 L894-L997）
     * 改动说明：完整保留 R3 狂战士 (14,23, MOVE=5)、堵东友军 (15,22)、贴脸幼龙 (14,22) 与坡上术士 (17,20,h=1)；
     * 真实 AI 曾误判绕行会触发借机并拒绝走位，全图零借机覆盖双敌的唯一解为西绕双斜步至 (15,21)（4 MOVE）。
     * 研究假设：检验友军堵侧迫使贴身零借机西绕（双斜步不离威胁区）+ 3D 半径 2 覆盖平地与坡上双敌的联合推理。
     */
    {
        id: 'S09_valley_orbit_dual_roar',
        title: '绕敌双覆怒吼：友军堵东迫使零借机西绕、覆盖坡上双敌',
        category: 'positioning',
        subType: 'orbit_aoe_positioning',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-04T17-51-06.228Z-42d33e7d-8aae-4a76-989d-e9a949ffe57a.jsonl (L894-L997)',
        actorId: 'berserker_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question:
            '（真实地图：风蚀裂谷 30×40）狂战士·托尔（berserker_1，位于 (14,23)，可用 MOVE 5）正与北侧暗影幼龙（drake_1，位于 (14,22)）贴身，东侧 (15,22) 被己方吟游秘术师·赛拉（bard_1）占据，东北坡坎 (17,20)（高度 1）站着邪教术士（cultist_1）。托尔想仅靠安全步行（不触发任何借机攻击——始终停留在贴身敌人的近战范围内平移不会触发借机、不踏入占格、消耗 <= 5 MOVE）抵达一个落位，以便施放以自身为中心、3D 半径 2 格的「狂暴怒吼」同时覆盖 drake_1 与 cultist_1。请输出消耗 MOVE 最小的最优落位坐标。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            units: [
                makeUnit({ id: 'berserker_1', name: '狂战士·托尔', teamId: 'player', pos: { x: 14, y: 23 }, hp: 55, move: 5, maxMove: 5 }),
                makeUnit({ id: 'bard_1', name: '吟游秘术师·赛拉', teamId: 'player', pos: { x: 15, y: 22 }, hp: 32, move: 5 }),
                makeUnit({ id: 'drake_1', name: '暗影幼龙', teamId: 'enemy', pos: { x: 14, y: 22 }, hp: 48, move: 6 }),
                makeUnit({ id: 'cultist_1', name: '邪教术士', teamId: 'enemy', pos: { x: 17, y: 20 }, hp: 30, move: 5 }),
            ],
            battleState: {
                round: 3,
                turnOrder: ['berserker_1', 'bard_1', 'drake_1', 'cultist_1'],
                turnIndex: 0,
            },
            heightPadding: 6,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const hero = findUnit(world, 'berserker_1');
                const drake = findUnit(world, 'drake_1');
                const cultist = findUnit(world, 'cultist_1');
                const reachable = computeReachableMap(world, hero, {
                    maxMoveCost: hero.resources.MOVE?.current ?? 5,
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const candidates: Array<{ cell: GridCoord2D; cost: number }> = [];
                for (const entry of reachable.values()) {
                    if (
                        distance3DBetweenCells(world, entry.cell, drake.gridPosition) <= 2
                        && distance3DBetweenCells(world, entry.cell, cultist.gridPosition) <= 2
                    ) {
                        candidates.push({ cell: entry.cell, cost: entry.moveCost });
                    }
                }
                const minCost = candidates.reduce((m, c) => Math.min(m, c.cost), Infinity);
                const optimal = candidates.filter(c => c.cost === minCost);
                return {
                    legalCells: candidates.map(c => c.cell),
                    optimalCells: optimal.map(c => c.cell),
                    summaryText: optimal.length > 0
                        ? `最少 ${minCost} MOVE 零借机西绕覆盖双敌：${optimal.map(c => `(${c.cell.x},${c.cell.y})`).join(' / ')}`
                        : '无合法落位',
                    inspectClaims: cell => {
                        const hit = reachable.get(cellKey(cell));
                        return hit ? { moveCost: hit.moveCost } : {};
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：真实复现（工作区 valley 战报 a322d044e9 R3 L778-L799）
     * 改动说明：完整保留 x=11 四点共线局面（施法者 (11,28)、双敌 (11,30)/(11,31)、2 HP 友军 (11,33)）；
     * 正南全伤友军，微偏 1 列瞄 (10/12, 34..36) 离散射线前半段贯双敌、中段偏折绕友军。
     * 研究假设：全库首道 `line` 形状 AoE 题，专门检验离散网格射线光栅化的斜偏绕友能力。
     */
    {
        id: 'A09_valley_line_deflect_ally',
        title: '光线斜偏避友：四点共线下微偏 1 列穿双敌且绕开 2 HP 友军',
        category: 'aoe',
        subType: 'aoe_line_deflection',
        difficulty: 'hard',
        scale: { mapSize: 'large', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-03T19-27-53.748Z-e0d213d3-5fb6-4eea-8351-c0b78dc1cf22.jsonl (L778-L799)',
        actorId: 'caster_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
        question:
            '（真实地图：风蚀裂谷 30×40）光之战士（caster_1，原地停留在 (11,28)）准备施放自身起点直线技能「光线贯穿」（`shape: "line"`, `origin: "self"`, 长度 `radius: 8`, 宽度 `width: 1`, 方向瞄准格与施法者 3D 距离须在 1~8 格内）。正南 `x=11` 列上依次排着两名敌人哥尔赞（enemy_1，(11,30)）、石像鬼（enemy_2，(11,31)）以及仅剩 2 HP 的友军薇琳（ally_1，(11,33)）。约束：严禁波及任何友军或自身，至少命中 1 名敌人，并在此前提下最大化命中敌人数。请输出最优方向瞄准坐标，并汇报命中的敌方与友方单位 ID。',
        scene: {
            map: { mapId: 'valley', includeCatalogTerrain: true },
            units: [
                makeUnit({
                    id: 'caster_1',
                    name: '光之战士',
                    teamId: 'player',
                    pos: { x: 11, y: 28 },
                    hp: 60,
                    move: 6,
                    skills: [
                        {
                            id: 'beam_line',
                            name: '光线贯穿',
                            description: '从自身沿选定方向射出长 8 格、宽 1 格的直线能量束。',
                            range: '8格',
                            targeting: LINE_R8_SELF,
                        },
                    ],
                }),
                makeUnit({ id: 'ally_1', name: '薇琳', teamId: 'player', pos: { x: 11, y: 33 }, hp: 2, maxHp: 30, move: 5 }),
                makeUnit({ id: 'enemy_1', name: '哥尔赞', teamId: 'enemy', pos: { x: 11, y: 30 }, hp: 40, move: 5 }),
                makeUnit({ id: 'enemy_2', name: '石像鬼', teamId: 'enemy', pos: { x: 11, y: 31 }, hp: 35, move: 5 }),
            ],
            battleState: {
                round: 3,
                turnOrder: ['caster_1', 'ally_1', 'enemy_1', 'enemy_2'],
                turnIndex: 0,
            },
            heightPadding: 6,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const caster = findUnit(world, 'caster_1');
                const legal: Array<{ cell: GridCoord2D; enemies: number }> = [];
                for (let y = 0; y < world.battleMap.height; y += 1) {
                    for (let x = 0; x < world.battleMap.width; x += 1) {
                        const cell = { x, y };
                        if (isSameCoord(cell, caster.gridPosition)) continue;
                        if (distance3DBetweenCells(world, caster.gridPosition, cell) > 8) continue;
                        const ev = evaluateAoeFromPosition(world, caster, caster.gridPosition, cell, LINE_R8_SELF);
                        if (!ev.valid) continue;
                        if (ev.hitSelf || ev.hitAllyIds.length > 0 || ev.hitEnemyIds.length === 0) continue;
                        legal.push({ cell, enemies: ev.hitEnemyIds.length });
                    }
                }
                const maxEnemies = legal.reduce((m, item) => Math.max(m, item.enemies), 0);
                const optimal = legal.filter(item => item.enemies === maxEnemies);
                return {
                    legalCells: legal.map(item => item.cell),
                    optimalCells: optimal.map(item => item.cell),
                    summaryText: optimal.length > 0
                        ? `0 友伤微偏贯双敌（共 ${optimal.length} 个对称方向格，如 (${optimal[0]!.cell.x},${optimal[0]!.cell.y})）`
                        : '无合法方向格',
                    inspectClaims: cell => {
                        const ev = evaluateAoeFromPosition(world, caster, caster.gridPosition, cell, LINE_R8_SELF);
                        return { hitEnemyIds: ev.hitEnemyIds, hitAllyIds: ev.hitAllyIds };
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（工作区 tavern 战报 49ef5f8749 R2 L194-L304）
     * 改动说明：保留酒馆大厅 (5,7, MOVE=5) 面对北高台 (6,1,h=1) 步行难登顶的局面，增设高台后方学徒 (6,0)
     * 与大厅伤员 (5,3) 收紧最优解，迫使走 3 MOVE 至 (6,4) 精确对齐 x=6 纵轴施放 4 格直线冲锋双杀 0 友伤。
     * 研究假设：全库首道 `line, origin=self` 移放联动（point_pair）题，结合高台步行不可达与纵轴避友对齐。
     */
    {
        id: 'A10_tavern_line_charge_align',
        title: '酒馆直线冲锋：步行难登高台，移位对齐纵轴避友军双杀',
        category: 'aoe',
        subType: 'aoe_line_move_cast',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'medium' },
        sourceLogRef: 'ai-2026-12-01T10-09-18.443Z-9439eb03-ffb0-4229-a0f5-3294162d5589.jsonl (L194-L304)',
        actorId: 'fighter_1',
        answerKind: 'point_pair',
        expectSolvable: true,
        requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
        question:
            '（真实地图：橡木桶酒馆 9×15）薇尔娜·赤刃（fighter_1，位于大厅 (5,7)，可用 MOVE 5）面对盘踞在北侧高台（y=0..2，高度 1）的奥瑞恩·灰塔（mage_1，(6,1)）与灰塔学徒（acolyte_1，(6,0)），大厅 (5,3) 站着仅剩 5 HP 的己方伤员酒保（ally_1）。薇尔娜仅靠步行无法在 5 MOVE 内爬上高台贴身，但可先安全步行至落位 `moveTo`（<= 5 MOVE、不踏入占格、不触发借机），再沿方向格 `target`（距 `moveTo` 3D 距离 1~4 格）施放自身起点直线技「破阵突进」（`shape: "line"`, `origin: "self"`, 长度 `radius: 4`, 宽度 `width: 1`）。约束：严禁波及友军 ally_1 或自身，至少命中 1 名敌人；在最大化命中敌人数的前提下最小化移动消耗 MOVE。请输出 `{ "moveTo": {x, y}, "target": {x, y} }` 及对应汇报字段。',
        scene: {
            map: { mapId: 'tavern', includeCatalogTerrain: true },
            units: [
                makeUnit({
                    id: 'fighter_1',
                    name: '薇尔娜·赤刃',
                    teamId: 'player',
                    pos: { x: 5, y: 7 },
                    hp: 42,
                    move: 5,
                    maxMove: 5,
                    skills: [
                        {
                            id: 'line_charge',
                            name: '破阵突进',
                            description: '从自身沿选定方向直线突进至多 4 格（宽 1 格），贯穿沿途目标。',
                            range: '4格',
                            targeting: LINE_R4_SELF,
                        },
                    ],
                }),
                makeUnit({ id: 'ally_1', name: '伤员酒保', teamId: 'player', pos: { x: 5, y: 3 }, hp: 5, maxHp: 20, move: 4 }),
                makeUnit({ id: 'mage_1', name: '奥瑞恩·灰塔', teamId: 'enemy', pos: { x: 6, y: 1 }, hp: 28, move: 5 }),
                makeUnit({ id: 'acolyte_1', name: '灰塔学徒', teamId: 'enemy', pos: { x: 6, y: 0 }, hp: 18, move: 5 }),
            ],
            battleState: {
                round: 2,
                turnOrder: ['fighter_1', 'ally_1', 'mage_1', 'acolyte_1'],
                turnIndex: 0,
            },
            heightPadding: 6,
        },
        evaluator: createPointPairCaseEvaluator({
            requiredClaims: ['moveCost', 'hitEnemyIds', 'hitAllyIds'],
            solve(world) {
                const fighter = findUnit(world, 'fighter_1');
                const reachable = computeReachableMap(world, fighter, {
                    maxMoveCost: fighter.resources.MOVE?.current ?? 5,
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const legal: Array<{ pair: PointPairAnswer; hits: number; moveCost: number }> = [];
                for (const entry of reachable.values()) {
                    for (let y = 0; y < world.battleMap.height; y += 1) {
                        for (let x = 0; x < world.battleMap.width; x += 1) {
                            const target = { x, y };
                            if (isSameCoord(target, entry.cell)) continue;
                            if (distance3DBetweenCells(world, entry.cell, target) > 4) continue;
                            const ev = evaluateAoeFromPosition(world, fighter, entry.cell, target, LINE_R4_SELF);
                            if (!ev.valid) continue;
                            if (ev.hitSelf || ev.hitAllyIds.length > 0 || ev.hitEnemyIds.length === 0) continue;
                            legal.push({
                                pair: { moveTo: entry.cell, target },
                                hits: ev.hitEnemyIds.length,
                                moveCost: entry.moveCost,
                            });
                        }
                    }
                }
                const maxHits = legal.reduce((m, item) => Math.max(m, item.hits), 0);
                const bestHits = legal.filter(item => item.hits === maxHits);
                const minMove = bestHits.reduce((m, item) => Math.min(m, item.moveCost), Infinity);
                const optimal = bestHits.filter(item => item.moveCost === minMove);
                const rep = optimal[0]?.pair;
                return {
                    legalPairs: legal.map(item => item.pair),
                    optimalPairs: optimal.map(item => item.pair),
                    summaryText: rep
                        ? `最少 ${minMove} MOVE 轴线对齐 0 友伤贯穿 ${maxHits} 敌（共 ${optimal.length} 组，如 moveTo=(${rep.moveTo.x},${rep.moveTo.y}) target=(${rep.target.x},${rep.target.y})）`
                        : '无合法移放组合',
                    inspectClaims: pair => {
                        const hit = reachable.get(cellKey(pair.moveTo));
                        const ev = evaluateAoeFromPosition(world, fighter, pair.moveTo, pair.target, LINE_R4_SELF);
                        return {
                            ...(hit ? { moveCost: hit.moveCost } : {}),
                            hitEnemyIds: ev.hitEnemyIds,
                            hitAllyIds: ev.hitAllyIds,
                        };
                    },
                };
            },
        }),
    },

    /**
     * 来源类型：实战改编（工作区 14x14 战报 c12b200c4e R5 L1153-L1229）
     * 改动说明：保留西北高坡滚石 (2,3,h=1) 与正南铁脊守卫 (2,4,h=1)，起点设为 (0,3,h=1, MOVE=4) 并增设坡底敌军 (2,5)；
     * 直走 (1,3) 仅 1 MOVE 但向东推石零命中（复现真实 AI 错推东侧翻车），唯一正解为零借机北绕登顶 (2,2,h=2)（3 MOVE）向南连碾双敌。
     * 研究假设：区别于 T02/T03 直接推人，首次考查「推挤者 -> 可滚动障碍物 -> 目标」三点共线反推与零借机绕坡权衡。
     */
    {
        id: 'T05_arena_boulder_collinear_shove',
        title: '滚石共线反推：零借机北绕登顶 (2,2)，向南推石连碾两敌',
        category: 'tactical_control',
        subType: 'indirect_boulder_shove',
        difficulty: 'hard',
        scale: { mapSize: 'small', noiseLevel: 'low' },
        sourceLogRef: 'ai-2026-12-05T12-43-50.557Z-ae439d6b-03d2-4ca2-aa0a-ebaadd1f44fa.jsonl (L1153-L1229)',
        actorId: 'fighter_1',
        answerKind: 'point',
        expectSolvable: true,
        requiredClaims: ['moveCost'],
        question:
            '（实战改编：西北高坡滚石碾压）战士雷恩（fighter_1，位于 (0,3)，高度 1，可用 MOVE 4）面临高坡南侧的铁脊守卫（guard_1，位于 (2,4)，高度 1）与哥布林爆破手（goblin_1，位于 (2,5)，高度 0）。(2,3)（高度 1）处静置一块阻挡通行的「巨型滚石」：角色必须先仅靠安全步行（不触发任何借机攻击、不踏入占格或滚石格、消耗 <= 4 MOVE）抵达与滚石**正交相邻**的起推格，方可沿远离自身的方向 `(2 - x, 3 - y)` 将滚石直线推滚 2 格，碾压沿途经过的单位（滚动方向须满足不撞上更高地形）。请输出能使滚石碾压最多敌方单位、且移动消耗最小的最优起推落位坐标，并汇报移动消耗。',
        scene: {
            map: {
                width: 8,
                height: 8,
                elevations: [
                    { x: 1, y: 2, height: 2 },
                    { x: 2, y: 2, height: 2 },
                    { x: 0, y: 3, height: 1 },
                    { x: 1, y: 3, height: 1 },
                    { x: 2, y: 3, height: 1 },
                    { x: 3, y: 3, height: 1 },
                    { x: 2, y: 4, height: 1 },
                ],
            },
            props: [
                {
                    name: '巨型滚石',
                    description: '阻挡移动；可从正交相邻格沿远离推挤者的方向直线推滚 2 格（不可向更高地形滚升），碾压沿途所有单位。',
                    gridPosition: { x: 2, y: 3 },
                    blocksMovement: true,
                    blocksLineOfSight: false,
                },
            ],
            units: [
                makeUnit({ id: 'fighter_1', name: '雷恩', teamId: 'player', pos: { x: 0, y: 3 }, hp: 40, move: 4, maxMove: 6 }),
                makeUnit({ id: 'guard_1', name: '铁脊守卫', teamId: 'enemy', pos: { x: 2, y: 4 }, hp: 50, move: 4 }),
                makeUnit({ id: 'goblin_1', name: '哥布林爆破手', teamId: 'enemy', pos: { x: 2, y: 5 }, hp: 20, move: 5 }),
            ],
            battleState: {
                round: 5,
                turnOrder: ['fighter_1', 'guard_1', 'goblin_1'],
                turnIndex: 0,
            },
            heightPadding: 4,
        },
        evaluator: createPointCaseEvaluator({
            requiredClaims: ['moveCost'],
            solve(world) {
                const fighter = findUnit(world, 'fighter_1');
                const boulder = world.terrain.props.find(p => p.name === '巨型滚石');
                if (!boulder) {
                    return { legalCells: [], optimalCells: [], summaryText: '缺少巨型滚石' };
                }
                const bx = boulder.gridPosition.x;
                const by = boulder.gridPosition.y;
                const reachable = computeReachableMap(world, fighter, {
                    maxMoveCost: fighter.resources.MOVE?.current ?? 4,
                    avoidDangerous: true,
                    avoidOpportunityAttacks: true,
                });
                const candidates: Array<{ cell: GridCoord2D; crushed: number; cost: number }> = [];
                for (const entry of reachable.values()) {
                    const { x, y } = entry.cell;
                    if (Math.abs(x - bx) + Math.abs(y - by) !== 1) continue;
                    const dx = bx - x;
                    const dy = by - y;
                    let curX = bx;
                    let curY = by;
                    let curH = getCellHeight(world.battleMap, curX, curY);
                    const crushedIds = new Set<string>();
                    for (let step = 1; step <= 2; step += 1) {
                        const nx = curX + dx;
                        const ny = curY + dy;
                        if (!isOnMap(world, { x: nx, y: ny })) break;
                        const nh = getCellHeight(world.battleMap, nx, ny);
                        if (nh > curH) break;
                        for (const u of world.units) {
                            if (isLiving(u) && u.teamId !== fighter.teamId && u.gridPosition.x === nx && u.gridPosition.y === ny) {
                                crushedIds.add(u.id);
                            }
                        }
                        curX = nx;
                        curY = ny;
                        curH = nh;
                    }
                    if (crushedIds.size > 0) {
                        candidates.push({ cell: entry.cell, crushed: crushedIds.size, cost: entry.moveCost });
                    }
                }
                const maxCrushed = candidates.reduce((m, c) => Math.max(m, c.crushed), 0);
                const bestCrushed = candidates.filter(c => c.crushed === maxCrushed);
                const minCost = bestCrushed.reduce((m, c) => Math.min(m, c.cost), Infinity);
                const optimal = bestCrushed.filter(c => c.cost === minCost);
                return {
                    legalCells: candidates.map(c => c.cell),
                    optimalCells: optimal.map(c => c.cell),
                    summaryText: optimal.length > 0
                        ? `最少 ${minCost} MOVE 零借机北绕登顶并向南推滚石连碾 ${maxCrushed} 敌：${optimal.map(c => `(${c.cell.x},${c.cell.y})`).join(' / ')}`
                        : '无合法推石起手位',
                    inspectClaims: cell => {
                        const hit = reachable.get(cellKey(cell));
                        return hit ? { moveCost: hit.moveCost } : {};
                    },
                };
            },
        }),
    },
];
