import { collectAreaTerrainFacts } from '../Battle/terrain/areaQuery.js';
import { cellKey, evaluateTerrainMoveStep } from '../Battle/terrain/state.js';
import type { MapProp, SurfaceEffect } from '../Battle/terrain/types.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import { isDirectionalTargeting } from '../Battle/Unit/targeting.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { findFastestPath } from '../Battle/World/pathfinding.js';
import {
    evaluateJumpInWorld,
    findUnitsInArea,
    getAreaCoveredCells,
    getCellHeight,
    gridDistance3D121,
} from '../Battle/World/radiusHelper.js';
import type { GridCoord2D, SpatialWorld } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import type { PathStepInput } from './types.js';

const HARD_CONTROL_BUFFS = new Set(['眩晕', '冻结', '睡眠', '石化', '昏迷', '强控']);

export function isLiving(unit: Unit): boolean {
    return (unit.resources.HP?.current ?? 0) > 0;
}

export function isOnMap(world: World, cell: GridCoord2D): boolean {
    return Number.isInteger(cell.x)
        && Number.isInteger(cell.y)
        && cell.x >= 0
        && cell.y >= 0
        && cell.x < world.battleMap.width
        && cell.y < world.battleMap.height;
}

export function sameCell(a: GridCoord2D, b: GridCoord2D): boolean {
    return a.x === b.x && a.y === b.y;
}

/**
 * 区分「危险地表」与「仅增耗的困难地表（如泥泞/浅滩）」：
 * - 带 hazardLabel，或带有伤害/控制/效果条目的地表视作危险；
 * - 仅设置 extraMoveCost 且无 hazardLabel、无有害效果/规则的地表视作安全困难地形。
 */
export function isDangerousSurface(surface: SurfaceEffect): boolean {
    if (surface.passable === false) return true;
    if (surface.hazardLabel && surface.hazardLabel.trim().length > 0) return true;
    if (surface.effect.size > 0 || surface.specialRules.size > 0) return true;
    return false;
}

export function isDangerousProp(prop: MapProp): boolean {
    return Boolean(prop.hazardLabel && prop.hazardLabel.trim().length > 0);
}

export interface StepDangerReport {
    blocked: boolean;
    extraMoveCost: number;
    dangerousHazards: string[];
    allHazards: string[];
}

/** 评估单步落入某格的地形阻挡、额外 MOVE 与危险项，严格对齐 evaluateTerrainMoveStep。 */
export function evaluateStepDanger(world: World, to: GridCoord2D): StepDangerReport {
    const base = evaluateTerrainMoveStep(world.terrain, to);
    const dangerousHazards: string[] = [];
    for (const surface of world.terrain.surfaceEffects) {
        if (!surface.cells.some(c => sameCell(c, to))) continue;
        if (isDangerousSurface(surface)) {
            dangerousHazards.push(surface.name);
        }
    }
    for (const prop of world.terrain.props) {
        if (!sameCell(prop.gridPosition, to)) continue;
        if (!prop.blocksMovement && isDangerousProp(prop)) {
            dangerousHazards.push(prop.name);
        }
    }
    return {
        blocked: base.blocked,
        extraMoveCost: base.extraMoveCost,
        dangerousHazards: [...new Set(dangerousHazards)],
        allHazards: [...new Set(base.hazards.map(h => h.label))],
    };
}

/** 查询单步从 from 移至 to 时触发的借机攻击者 ID 列表（对齐 pathfinding.ts 规则）。 */
export function getOpportunityAttackersForEdge(
    world: World,
    mover: Unit,
    from: GridCoord2D,
    to: GridCoord2D,
): string[] {
    if (mover.buffInstance.some(buff => buff.remainingRounds !== 0 && buff.name === '脱离')) {
        return [];
    }
    const from3D = { ...from, height: getCellHeight(world.battleMap, from.x, from.y) };
    const to3D = { ...to, height: getCellHeight(world.battleMap, to.x, to.y) };
    const attackers: string[] = [];
    for (const enemy of world.units) {
        if (enemy.teamId === mover.teamId || !isLiving(enemy)) continue;
        if (enemy.buffInstance.some(buff => buff.remainingRounds !== 0 && HARD_CONTROL_BUFFS.has(buff.name))) {
            continue;
        }
        const enemy3D = {
            x: enemy.gridPosition.x,
            y: enemy.gridPosition.y,
            height: getCellHeight(world.battleMap, enemy.gridPosition.x, enemy.gridPosition.y),
        };
        if (gridDistance3D121(enemy3D, from3D) === 1 && gridDistance3D121(enemy3D, to3D) > 1) {
            attackers.push(enemy.id);
        }
    }
    return attackers.sort();
}

export interface ReachableOptions {
    from?: GridCoord2D;
    maxMoveCost?: number;
    avoidDangerous?: boolean;
    avoidOpportunityAttacks?: boolean;
    avoidAttackerId?: string;
    /** 禁止踏入，仍可跨过，不把危险格当成阻挡斜步的墙角。 */
    forbiddenSteps?: ReadonlySet<string>;
    /** 若提供，则在推演中忽略这些单位的占位（例如模拟卡位或自身换位）。 */
    ignoreOccupiedUnitIds?: readonly string[];
    /** 按离开威胁区的次数计，同一攻击者多次触发也分别计数。 */
    maxOpportunityAttacks?: number;
    /** 允许使用一次主动跳跃（沿用 evaluateJumpInWorld）。 */
    allowJump?: boolean;
    maxFallDamageDice?: number;
}

export interface ReachableEntry {
    cell: GridCoord2D;
    moveCost: number;
    steps: PathStepInput[];
    endDiagonalSteps: number;
    dangerousHazards: string[];
    opportunityAttackers: string[];
    usedJump: boolean;
    fallDamageDice: number;
}

interface SearchNode {
    attacks: number;
    cell: GridCoord2D;
    cost: number;
    diagonals: number;
    stepCount: number;
    usedJump: boolean;
    fallDamageDice: number;
    moveType: 'walk' | 'jump';
    previous?: SearchNode;
    hazardsHere: string[];
    oaHere: string[];
}

function nodeBetter(a: SearchNode, b: SearchNode): boolean {
    if (a.cost !== b.cost) return a.cost < b.cost;
    if (a.stepCount !== b.stepCount) return a.stepCount < b.stepCount;
    return Number(a.usedJump) < Number(b.usedJump);
}

class SearchHeap {
    private readonly items: SearchNode[] = [];

    push(node: SearchNode): void {
        let idx = this.items.push(node) - 1;
        while (idx > 0) {
            const parent = Math.floor((idx - 1) / 2);
            if (!nodeBetter(node, this.items[parent]!)) break;
            this.items[idx] = this.items[parent]!;
            idx = parent;
        }
        this.items[idx] = node;
    }

    pop(): SearchNode | undefined {
        const first = this.items[0];
        const last = this.items.pop();
        if (!last || this.items.length === 0) return first;
        let idx = 0;
        while (idx * 2 + 1 < this.items.length) {
            let child = idx * 2 + 1;
            const right = this.items[child + 1];
            if (right && nodeBetter(right, this.items[child]!)) child++;
            if (!nodeBetter(this.items[child]!, last)) break;
            this.items[idx] = this.items[child]!;
            idx = child;
        }
        this.items[idx] = last;
        return first;
    }
}

function reconstructEntry(node: SearchNode): ReachableEntry {
    const steps: PathStepInput[] = [];
    const hazardSet = new Set<string>();
    const oaSet = new Set<string>();
    for (let cursor: SearchNode | undefined = node; cursor; cursor = cursor.previous) {
        steps.push({
            x: cursor.cell.x,
            y: cursor.cell.y,
            ...(cursor.moveType === 'jump' ? { moveType: 'jump' as const } : {}),
        });
        for (const h of cursor.hazardsHere) hazardSet.add(h);
        for (const oa of cursor.oaHere) oaSet.add(oa);
    }
    steps.reverse();
    return {
        cell: { ...node.cell },
        moveCost: node.cost,
        steps,
        endDiagonalSteps: node.diagonals,
        dangerousHazards: [...hazardSet].sort(),
        opportunityAttackers: [...oaSet].sort(),
        usedJump: node.usedJump,
        fallDamageDice: node.fallDamageDice,
    };
}

/**
 * 在完整复用现行移动规则（1-2-1 交替斜步、上坡 +1、|rise|<=1、禁切角、借机与危险地表）下，
 * 计算单位在给定约束与 MOVE 预算内的全图可达格表（cellKey -> 最优 ReachableEntry）。
 */
export function computeReachableMap(
    world: World,
    unit: Unit,
    options: ReachableOptions = {},
): Map<string, ReachableEntry> {
    return searchReachable(world, unit, options, false);
}

/** 分段行动时，同格的不同斜步奇偶和跳跃使用状态不能合并。 */
export function computeReachableStates(world: World, unit: Unit, options: ReachableOptions): ReachableEntry[] {
    return [...searchReachable(world, unit, options, true).values()];
}

function searchReachable(world: World, unit: Unit, options: ReachableOptions, retainStates: boolean) {
    const startCell = options.from ?? unit.gridPosition;
    const maxMoveCost = options.maxMoveCost ?? (unit.resources.MOVE?.current ?? 0);
    const avoidDangerous = options.avoidDangerous ?? false;
    const attackLimit = options.avoidOpportunityAttacks ? 0 : options.maxOpportunityAttacks ?? Infinity;
    const allowJump = options.allowJump ?? false;
    const maxFallDamageDice = options.maxFallDamageDice ?? 0;
    const startDiagonals = world.battleState.turnDiagonalSteps?.[unit.id] ?? 0;

    if (!isOnMap(world, startCell) || maxMoveCost < 0) {
        return new Map();
    }

    const ignored = new Set([unit.id, ...(options.ignoreOccupiedUnitIds ?? [])]);
    const occupied = new Set(
        world.units
            .filter(other => !ignored.has(other.id) && isLiving(other))
            .map(other => cellKey(other.gridPosition)),
    );

    const canWalkStep = (from: GridCoord2D, to: GridCoord2D) => {
        if (!isOnMap(world, to) || occupied.has(cellKey(to)) || options.forbiddenSteps?.has(cellKey(to))) return undefined;
        const rise = getCellHeight(world.battleMap, to.x, to.y) - getCellHeight(world.battleMap, from.x, from.y);
        if (Math.abs(rise) > 1) return undefined;
        const danger = evaluateStepDanger(world, to);
        if (danger.blocked) return undefined;
        if (avoidDangerous && danger.dangerousHazards.length > 0) return undefined;
        return {
            extraCost: danger.extraMoveCost + (rise > 0 ? 1 : 0),
            dangerousHazards: danger.dangerousHazards,
        };
    };

    const stateKey = (n: SearchNode) => `${n.cell.x},${n.cell.y},${n.diagonals % 2},${n.usedJump ? 1 : 0},${Number.isFinite(attackLimit) ? n.attacks : 0}`;
    const startNode: SearchNode = {
        attacks: 0,
        cell: { x: startCell.x, y: startCell.y },
        cost: 0,
        diagonals: startDiagonals,
        stepCount: 0,
        usedJump: false,
        fallDamageDice: 0,
        moveType: 'walk',
        hazardsHere: [],
        oaHere: [],
    };

    const bestState = new Map<string, SearchNode>([[stateKey(startNode), startNode]]);
    const bestByCell = new Map<string, SearchNode>([[cellKey(startCell), startNode]]);
    const heap = new SearchHeap();
    heap.push(startNode);

    for (let current = heap.pop(); current; current = heap.pop()) {
        if (bestState.get(stateKey(current)) !== current) continue;

        const existingCellBest = bestByCell.get(cellKey(current.cell));
        if (!existingCellBest || nodeBetter(current, existingCellBest)) {
            bestByCell.set(cellKey(current.cell), current);
        }

        const from = current.cell;

        // 1) 八方向常规步行
        for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
                if (dx === 0 && dy === 0) continue;
                const to = { x: from.x + dx, y: from.y + dy };
                const step = canWalkStep(from, to);
                if (!step) continue;

                const isDiagonal = dx !== 0 && dy !== 0;
                if (isDiagonal) {
                    // 禁切角：严格与 pathfinding.ts 同步（仅阻挡/高度/占位算墙角，不以危险地表充当墙角）
                    const orthoA = { x: to.x, y: from.y };
                    const orthoB = { x: from.x, y: to.y };
                    const passableOrtho = (cell: GridCoord2D) => {
                        if (!isOnMap(world, cell) || occupied.has(cellKey(cell))) return false;
                        const r = getCellHeight(world.battleMap, cell.x, cell.y) - getCellHeight(world.battleMap, from.x, from.y);
                        if (Math.abs(r) > 1) return false;
                        return !evaluateTerrainMoveStep(world.terrain, cell).blocked;
                    };
                    if (!passableOrtho(orthoA) && !passableOrtho(orthoB)) continue;
                }

                const oa = getOpportunityAttackersForEdge(world, unit, from, to);
                if (current.attacks + oa.length > attackLimit || (options.avoidAttackerId && oa.includes(options.avoidAttackerId))) continue;

                const stepCost = 1 + (isDiagonal ? current.diagonals % 2 : 0) + step.extraCost;
                const nextCost = current.cost + stepCost;
                if (nextCost > maxMoveCost) continue;

                const nextNode: SearchNode = {
                    attacks: current.attacks + oa.length,
                    cell: to,
                    cost: nextCost,
                    diagonals: current.diagonals + (isDiagonal ? 1 : 0),
                    stepCount: current.stepCount + 1,
                    usedJump: current.usedJump,
                    fallDamageDice: current.fallDamageDice,
                    moveType: 'walk',
                    previous: current,
                    hazardsHere: step.dangerousHazards,
                    oaHere: oa,
                };
                const key = stateKey(nextNode);
                const prev = bestState.get(key);
                if (prev && !nodeBetter(nextNode, prev)) continue;
                bestState.set(key, nextNode);
                heap.push(nextNode);
            }
        }

        // 2) 可选主动跳跃（每回合最多 1 次 BONUS_ACTION 跳跃）
        if (allowJump && !current.usedJump) {
            const remainingBudget = maxMoveCost - current.cost;
            if (remainingBudget >= 1) {
                const tempUnit = { ...unit, gridPosition: { x: from.x, y: from.y } } as Unit;
                const minX = Math.max(0, from.x - remainingBudget);
                const maxX = Math.min(world.battleMap.width - 1, from.x + remainingBudget);
                const minY = Math.max(0, from.y - remainingBudget);
                const maxY = Math.min(world.battleMap.height - 1, from.y + remainingBudget);

                for (let y = minY; y <= maxY; y += 1) {
                    for (let x = minX; x <= maxX; x += 1) {
                        if (x === from.x && y === from.y) continue;
                        const to = { x, y };
                        if (occupied.has(cellKey(to)) || options.forbiddenSteps?.has(cellKey(to))) continue;
                        const jump = evaluateJumpInWorld(world, tempUnit, to);
                        if (jump.blockedReason) continue;
                        if (jump.moveCost > remainingBudget) continue;
                        if (jump.fallDamageDice > maxFallDamageDice) continue;

                        const danger = evaluateStepDanger(world, to);
                        if (avoidDangerous && danger.dangerousHazards.length > 0) continue;

                        const oa = getOpportunityAttackersForEdge(world, unit, from, to);
                        if (current.attacks + oa.length > attackLimit || (options.avoidAttackerId && oa.includes(options.avoidAttackerId))) continue;

                        const nextNode: SearchNode = {
                            attacks: current.attacks + oa.length,
                            cell: to,
                            cost: current.cost + jump.moveCost,
                            diagonals: current.diagonals,
                            stepCount: current.stepCount + 1,
                            usedJump: true,
                            fallDamageDice: current.fallDamageDice + jump.fallDamageDice,
                            moveType: 'jump',
                            previous: current,
                            hazardsHere: danger.dangerousHazards,
                            oaHere: oa,
                        };
                        const key = stateKey(nextNode);
                        const prev = bestState.get(key);
                        if (prev && !nodeBetter(nextNode, prev)) continue;
                        bestState.set(key, nextNode);
                        heap.push(nextNode);
                    }
                }
            }
        }
    }

    const result = new Map<string, ReachableEntry>();
    for (const [key, node] of (retainStates ? bestState : bestByCell).entries()) {
        result.set(key, reconstructEntry(node));
    }
    return result;
}

/** 在受限规则下寻找通往任意满足 goalPredicate 目标格的最短路径。 */
export function findBestConstrainedPath(
    world: World,
    unit: Unit,
    goalPredicate: (cell: GridCoord2D) => boolean,
    options: ReachableOptions = {},
): ReachableEntry | null {
    const reachable = computeReachableMap(world, unit, options);
    let best: ReachableEntry | null = null;
    for (const entry of reachable.values()) {
        if (!goalPredicate(entry.cell)) continue;
        if (
            !best
            || entry.moveCost < best.moveCost
            || (entry.moveCost === best.moveCost && entry.steps.length < best.steps.length)
        ) {
            best = entry;
        }
    }
    return best;
}

export interface PathReplayOptions {
    maxMoveCost?: number;
    avoidDangerous?: boolean;
    avoidOpportunityAttacks?: boolean;
    allowJump?: boolean;
    maxFallDamageDice?: number;
}

export interface PathReplayResult {
    legal: boolean;
    illegalReasons: string[];
    moveCost: number;
    remainingMove: number;
    endPos: GridCoord2D | null;
    dangerousHazards: string[];
    opportunityAttackers: string[];
    totalFallDamageDice: number;
    jumpCount: number;
}

/** 严格按现行引擎规则逐格重放模型提交的路径序列，计算精确 MOVE、危险与借机状态变化。 */
export function replaySubmittedPath(
    world: World,
    unit: Unit,
    steps: readonly PathStepInput[],
    options: PathReplayOptions = {},
): PathReplayResult {
    const startMove = options.maxMoveCost ?? (unit.resources.MOVE?.current ?? 0);
    const avoidDangerous = options.avoidDangerous ?? false;
    const avoidOA = options.avoidOpportunityAttacks ?? false;
    const allowJump = options.allowJump ?? false;
    const maxFallDamageDice = options.maxFallDamageDice ?? 0;
    const illegalReasons: string[] = [];

    if (steps.length === 0) {
        return {
            legal: false,
            illegalReasons: ['路径不能为空'],
            moveCost: 0,
            remainingMove: startMove,
            endPos: null,
            dangerousHazards: [],
            opportunityAttackers: [],
            totalFallDamageDice: 0,
            jumpCount: 0,
        };
    }

    const first = steps[0]!;
    if (!sameCell(first, unit.gridPosition)) {
        illegalReasons.push(
            `路径起点必须为角色当前坐标 (${unit.gridPosition.x}, ${unit.gridPosition.y})，实际给出 (${first.x}, ${first.y})`,
        );
    }

    const occupied = new Set(
        world.units
            .filter(other => other.id !== unit.id && isLiving(other))
            .map(other => cellKey(other.gridPosition)),
    );

    let moveCost = 0;
    let diagonals = world.battleState.turnDiagonalSteps?.[unit.id] ?? 0;
    let jumpCount = 0;
    let totalFallDamageDice = 0;
    const hazardSet = new Set<string>();
    const oaSet = new Set<string>();

    for (let i = 1; i < steps.length; i += 1) {
        const from = steps[i - 1]!;
        const to = steps[i]!;
        const moveType = to.moveType ?? 'walk';

        if (!isOnMap(world, to)) {
            illegalReasons.push(`第 ${i} 步 (${to.x}, ${to.y}) 超出地图范围`);
            continue;
        }
        if (sameCell(from, to)) {
            illegalReasons.push(`第 ${i} 步 (${to.x}, ${to.y}) 与上一步重复`);
            continue;
        }
        if (occupied.has(cellKey(to))) {
            illegalReasons.push(`第 ${i} 步 (${to.x}, ${to.y}) 被其他存活单位占据`);
            continue;
        }

        if (moveType === 'jump') {
            if (!allowJump) {
                illegalReasons.push(`第 ${i} 步使用了跳跃，但本题仅允许步行`);
                continue;
            }
            jumpCount += 1;
            if (jumpCount > 1) {
                illegalReasons.push('单回合至多允许执行 1 次主动跳跃');
            }
            const tempUnit = { ...unit, gridPosition: { x: from.x, y: from.y } } as Unit;
            const jump = evaluateJumpInWorld(world, tempUnit, to);
            if (jump.blockedReason) {
                illegalReasons.push(`第 ${i} 步跳跃非法：${jump.blockedReason}`);
                continue;
            }
            moveCost += jump.moveCost;
            totalFallDamageDice += jump.fallDamageDice;
            if (jump.fallDamageDice > maxFallDamageDice) {
                illegalReasons.push(`第 ${i} 步跳跃坠落伤害 ${jump.fallDamageDice}d3 超出允许上限 ${maxFallDamageDice}d3`);
            }
            const danger = evaluateStepDanger(world, to);
            for (const h of danger.dangerousHazards) hazardSet.add(h);
            if (avoidDangerous && danger.dangerousHazards.length > 0) {
                illegalReasons.push(`第 ${i} 步跳跃落入危险格 (${to.x}, ${to.y})：${danger.dangerousHazards.join('、')}`);
            }
            const oa = getOpportunityAttackersForEdge(world, unit, from, to);
            for (const id of oa) oaSet.add(id);
            if (avoidOA && oa.length > 0) {
                illegalReasons.push(`第 ${i} 步起跳触发借机攻击：${oa.join('、')}`);
            }
            continue;
        }

        // 常规步行校验
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) {
            illegalReasons.push(`第 ${i} 步从 (${from.x}, ${from.y}) 到 (${to.x}, ${to.y}) 不相邻`);
            continue;
        }

        const rise = getCellHeight(world.battleMap, to.x, to.y) - getCellHeight(world.battleMap, from.x, from.y);
        if (Math.abs(rise) > 1) {
            illegalReasons.push(`第 ${i} 步高差 ${rise} 超过 1 级不可步行通过`);
            continue;
        }

        const danger = evaluateStepDanger(world, to);
        if (danger.blocked) {
            illegalReasons.push(`第 ${i} 步 (${to.x}, ${to.y}) 不可通行`);
            continue;
        }

        const isDiagonal = dx !== 0 && dy !== 0;
        if (isDiagonal) {
            const passableOrtho = (cell: GridCoord2D) => {
                if (!isOnMap(world, cell) || occupied.has(cellKey(cell))) return false;
                const r = getCellHeight(world.battleMap, cell.x, cell.y) - getCellHeight(world.battleMap, from.x, from.y);
                if (Math.abs(r) > 1) return false;
                return !evaluateTerrainMoveStep(world.terrain, cell).blocked;
            };
            if (!passableOrtho({ x: to.x, y: from.y }) && !passableOrtho({ x: from.x, y: to.y })) {
                illegalReasons.push(`第 ${i} 步斜向移动 (${from.x}, ${from.y}) -> (${to.x}, ${to.y}) 违反禁切角规则`);
                continue;
            }
        }

        const stepCost = 1 + (isDiagonal ? diagonals % 2 : 0) + (rise > 0 ? 1 : 0) + danger.extraMoveCost;
        moveCost += stepCost;
        if (isDiagonal) diagonals += 1;

        for (const h of danger.dangerousHazards) hazardSet.add(h);
        if (avoidDangerous && danger.dangerousHazards.length > 0) {
            illegalReasons.push(`第 ${i} 步踩入危险格 (${to.x}, ${to.y})：${danger.dangerousHazards.join('、')}`);
        }

        const oa = getOpportunityAttackersForEdge(world, unit, from, to);
        for (const id of oa) oaSet.add(id);
        if (avoidOA && oa.length > 0) {
            illegalReasons.push(`第 ${i} 步离开 (${from.x}, ${from.y}) 触发借机攻击：${oa.join('、')}`);
        }
    }

    if (moveCost > startMove) {
        illegalReasons.push(`总移动消耗 ${moveCost} 超过可用 MOVE ${startMove}`);
    }

    const last = steps.at(-1)!;
    return {
        legal: illegalReasons.length === 0,
        illegalReasons,
        moveCost,
        remainingMove: startMove - moveCost,
        endPos: isOnMap(world, last) ? { x: last.x, y: last.y } : null,
        dangerousHazards: [...hazardSet].sort(),
        opportunityAttackers: [...oaSet].sort(),
        totalFallDamageDice,
        jumpCount,
    };
}

export type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;

export interface AoeEvaluationResult {
    valid: boolean;
    castDistance3D: number;
    coveredCells: GridCoord2D[];
    hitEnemyIds: string[];
    hitAllyIds: string[];
    hitSelf: boolean;
    coveredPropNames: string[];
}

/** 复用现行 getAreaCoveredCells / findUnitsInArea / collectAreaTerrainFacts 评估任意施法站位与释放点的 AoE 效果。 */
export function evaluateAoeFromPosition(
    world: World,
    actor: Unit,
    from: GridCoord2D,
    target: GridCoord2D,
    targeting: AreaTargeting,
): AoeEvaluationResult {
    if (!isOnMap(world, from) || !isOnMap(world, target)) {
        return { valid: false, castDistance3D: Infinity, coveredCells: [], hitEnemyIds: [], hitAllyIds: [], hitSelf: false, coveredPropNames: [] };
    }
    const from3D = { ...from, height: getCellHeight(world.battleMap, from.x, from.y) };
    const target3D = { ...target, height: getCellHeight(world.battleMap, target.x, target.y) };
    const castDistance3D = gridDistance3D121(from3D, target3D);
    if (isDirectionalTargeting(targeting) && sameCell(from, target)) {
        return { valid: false, castDistance3D, coveredCells: [], hitEnemyIds: [], hitAllyIds: [], hitSelf: false, coveredPropNames: [] };
    }

    const coveredCells = getAreaCoveredCells(world.battleMap, from, target, targeting);
    const movedActor = sameCell(from, actor.gridPosition) ? actor : { ...actor, gridPosition: { x: from.x, y: from.y } };
    const spatialWorld: SpatialWorld = {
        battleMap: world.battleMap,
        units: world.units.map(u => (u.id === actor.id ? movedActor : u)),
    };
    const hitUnits = findUnitsInArea(spatialWorld, from, target, targeting, { coveredCells });

    const hitEnemyIds: string[] = [];
    const hitAllyIds: string[] = [];
    let hitSelf = false;
    for (const { unit } of hitUnits) {
        if (unit.id === actor.id) {
            hitSelf = true;
        } else if (unit.teamId === actor.teamId) {
            hitAllyIds.push(unit.id);
        } else {
            hitEnemyIds.push(unit.id);
        }
    }
    const { coveredProps } = collectAreaTerrainFacts(world, coveredCells, false);
    return {
        valid: true,
        castDistance3D,
        coveredCells,
        hitEnemyIds: hitEnemyIds.sort(),
        hitAllyIds: hitAllyIds.sort(),
        hitSelf,
        coveredPropNames: [...new Set(coveredProps.map(p => p.name))].sort(),
    };
}

/** 3D 1-2-1 距离辅助。 */
export function distance3DBetweenCells(world: World, a: GridCoord2D, b: GridCoord2D): number {
    return gridDistance3D121(
        { ...a, height: getCellHeight(world.battleMap, a.x, a.y) },
        { ...b, height: getCellHeight(world.battleMap, b.x, b.y) },
    );
}

/** 判定站位 pos 面对 enemyPos 时是否享有半掩体（紧邻阻挡物件且掩体在敌我之间）。 */
export function hasHalfCoverFrom(world: World, pos: GridCoord2D, enemyPos: GridCoord2D): boolean {
    const ex = enemyPos.x - pos.x;
    const ey = enemyPos.y - pos.y;
    for (const prop of world.terrain.props) {
        if (!prop.blocksMovement && prop.category !== 'cover' && !(prop.tags ?? []).includes('half_cover')) {
            continue;
        }
        const px = prop.gridPosition.x - pos.x;
        const py = prop.gridPosition.y - pos.y;
        if (Math.max(Math.abs(px), Math.abs(py)) !== 1) continue;
        if (px * ex + py * ey > 0) {
            return true;
        }
    }
    return false;
}

/** 判定某格是否位于敌方攻击威胁区内（支持仅当前站位或「下回合移动+攻击」全威胁区）。 */
export function isInEnemyThreatZone(
    world: World,
    pos: GridCoord2D,
    enemy: Unit,
    attackRange: number,
    includeNextTurnMove: boolean,
    actorIdToIgnore?: string,
): boolean {
    if (!isLiving(enemy)) return false;
    if (!includeNextTurnMove) {
        return distance3DBetweenCells(world, enemy.gridPosition, pos) <= attackRange;
    }
    const maxMove = enemy.resources.MOVE?.max ?? enemy.stats.speedCells;
    const reachable = computeReachableMap(world, enemy, {
        maxMoveCost: maxMove,
        avoidDangerous: false,
        avoidOpportunityAttacks: false,
        ignoreOccupiedUnitIds: actorIdToIgnore ? [actorIdToIgnore] : undefined,
    });
    for (const entry of reachable.values()) {
        if (distance3DBetweenCells(world, entry.cell, pos) <= attackRange) {
            return true;
        }
    }
    return false;
}

export interface ShoveSimulationResult {
    validStart: boolean;
    endPos: GridCoord2D;
    cliffFall: boolean;
    fallDropHeight: number;
    hitHazardNames: string[];
    wallCollision: boolean;
    unitCollision: boolean;
}

/** 模拟从 actorPos 对目标格（单位或可推物件）沿远离方向推挤 pushDistance 格的确定性结果。 */
export function simulateShove(
    world: World,
    actorId: string,
    actorPos: GridCoord2D,
    targetPos: GridCoord2D,
    pushDistance: number,
    ignoreTargetUnitId?: string,
): ShoveSimulationResult {
    const startDist = distance3DBetweenCells(world, actorPos, targetPos);
    if (startDist !== 1) {
        return {
            validStart: false,
            endPos: { ...targetPos },
            cliffFall: false,
            fallDropHeight: 0,
            hitHazardNames: [],
            wallCollision: false,
            unitCollision: false,
        };
    }

    const dx = Math.sign(targetPos.x - actorPos.x);
    const dy = Math.sign(targetPos.y - actorPos.y);
    const occupied = new Set(
        world.units
            .filter(u => u.id !== actorId && u.id !== ignoreTargetUnitId && isLiving(u))
            .map(u => cellKey(u.gridPosition)),
    );

    let current = { x: targetPos.x, y: targetPos.y };
    let cliffFall = false;
    let fallDropHeight = 0;
    let wallCollision = false;
    let unitCollision = false;
    const hitHazards = new Set<string>();

    for (let step = 0; step < pushDistance; step += 1) {
        const next = { x: current.x + dx, y: current.y + dy };
        if (!isOnMap(world, next)) {
            wallCollision = true;
            break;
        }
        if (occupied.has(cellKey(next))) {
            unitCollision = true;
            break;
        }
        const curH = getCellHeight(world.battleMap, current.x, current.y);
        const nextH = getCellHeight(world.battleMap, next.x, next.y);
        if (nextH - curH > 1) {
            wallCollision = true;
            break;
        }
        const blockingProp = world.terrain.props.find(p => sameCell(p.gridPosition, next) && p.blocksMovement);
        if (blockingProp) {
            wallCollision = true;
            break;
        }
        const danger = evaluateStepDanger(world, next);
        current = next;
        for (const h of danger.dangerousHazards) hitHazards.add(h);
        if (curH - nextH >= 2) {
            cliffFall = true;
            fallDropHeight += curH - nextH;
        }
        if (danger.blocked) {
            // 推入深水/深坑等不可立足格
            break;
        }
    }

    return {
        validStart: true,
        endPos: current,
        cliffFall,
        fallDropHeight,
        hitHazardNames: [...hitHazards].sort(),
        wallCollision,
        unitCollision,
    };
}

/** 评估将 actor 置于 candidatePos 后，对 enemy 接近 protectedUnit（达到 meleeRange 内）的卡位/逼吃借机效果。 */
export function evaluateChokePoint(
    world: World,
    actor: Unit,
    candidatePos: GridCoord2D,
    enemy: Unit,
    protectedUnit: Unit,
    enemyMoveBudget: number,
    enemyAttackRange = 1,
): { fullyBlocksWithinMove: boolean; forcesOpportunityAttack: boolean; enemyReachableWithoutOA: boolean } {
    const originalX = actor.gridPosition.x;
    const originalY = actor.gridPosition.y;
    actor.gridPosition.x = candidatePos.x;
    actor.gridPosition.y = candidatePos.y;
    try {
        const canHitProtected = (cell: GridCoord2D) =>
            distance3DBetweenCells(world, cell, protectedUnit.gridPosition) <= enemyAttackRange;

        const fastestAny = findBestConstrainedPath(world, enemy, canHitProtected, {
            maxMoveCost: enemyMoveBudget,
            avoidDangerous: false,
            avoidOpportunityAttacks: false,
        });
        const fastestNoOA = findBestConstrainedPath(world, enemy, canHitProtected, {
            maxMoveCost: enemyMoveBudget,
            avoidDangerous: false,
            avoidOpportunityAttacks: true,
        });

        const fullyBlocksWithinMove = fastestAny === null;
        const enemyReachableWithoutOA = fastestNoOA !== null;
        const forcesOpportunityAttack = !fullyBlocksWithinMove && !enemyReachableWithoutOA;
        return { fullyBlocksWithinMove, forcesOpportunityAttack, enemyReachableWithoutOA };
    } finally {
        actor.gridPosition.x = originalX;
        actor.gridPosition.y = originalY;
    }
}

/** 评估宏观选址：以 topLeft 为左上角的 rectWidth x rectHeight 区域是否全图合法、平坦、无障碍且与主路连通。 */
export function isFlatConnectedRegion(
    world: World,
    topLeft: GridCoord2D,
    rectWidth: number,
    rectHeight: number,
    maxHeightSpan: number,
    connectedTo?: GridCoord2D,
): boolean {
    if (
        topLeft.x < 0
        || topLeft.y < 0
        || topLeft.x + rectWidth > world.battleMap.width
        || topLeft.y + rectHeight > world.battleMap.height
    ) {
        return false;
    }

    const occupied = new Set(world.units.filter(isLiving).map(u => cellKey(u.gridPosition)));
    let minH = Infinity;
    let maxH = -Infinity;

    for (let dy = 0; dy < rectHeight; dy += 1) {
        for (let dx = 0; dx < rectWidth; dx += 1) {
            const cell = { x: topLeft.x + dx, y: topLeft.y + dy };
            if (occupied.has(cellKey(cell))) return false;
            const danger = evaluateStepDanger(world, cell);
            if (danger.blocked || danger.dangerousHazards.length > 0) return false;
            const h = getCellHeight(world.battleMap, cell.x, cell.y);
            minH = Math.min(minH, h);
            maxH = Math.max(maxH, h);
        }
    }

    if (maxH - minH > maxHeightSpan) return false;
    if (!connectedTo) return true;

    // 检查从 connectedTo 到矩形任意一格是否可常规步行连通（不限 MOVE 上限）
    const dummyUnit = world.units[0];
    if (dummyUnit) {
        const prev = { x: dummyUnit.gridPosition.x, y: dummyUnit.gridPosition.y };
        const res = findFastestPath(world, dummyUnit, topLeft, connectedTo);
        dummyUnit.gridPosition.x = prev.x;
        dummyUnit.gridPosition.y = prev.y;
        return res.reachable;
    }

    // 地图无单位时，直接做地形连通性 BFS（遵循 |rise|<=1 与非阻挡）
    const visited = new Set<string>([cellKey(connectedTo)]);
    const queue: GridCoord2D[] = [connectedTo];
    const inRect = (c: GridCoord2D) =>
        c.x >= topLeft.x && c.x < topLeft.x + rectWidth && c.y >= topLeft.y && c.y < topLeft.y + rectHeight;
    while (queue.length > 0) {
        const cur = queue.shift()!;
        if (inRect(cur)) return true;
        const curH = getCellHeight(world.battleMap, cur.x, cur.y);
        for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
                if (dx === 0 && dy === 0) continue;
                const next = { x: cur.x + dx, y: cur.y + dy };
                if (!isOnMap(world, next) || visited.has(cellKey(next))) continue;
                const nextH = getCellHeight(world.battleMap, next.x, next.y);
                if (Math.abs(nextH - curH) > 1) continue;
                if (evaluateTerrainMoveStep(world.terrain, next).blocked) continue;
                visited.add(cellKey(next));
                queue.push(next);
            }
        }
    }
    return false;
}
