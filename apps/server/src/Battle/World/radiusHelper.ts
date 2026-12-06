import { terrainState } from '../plugins/terrainProps/state.js';
import type { Unit } from '../Unit/Unit.js';
import { isDirectionalTargeting } from '../Unit/targeting.js';
import type { ActionTargeting } from '../Unit/targeting.js';
import type { BattleMap } from './BattleMap.js';
import type { World } from './World.js';

export type SpatialWorld = Pick<World, 'battleMap' | 'units'>;

export type GridCoord2D = {
    x: number;
    y: number;
};

export interface GridCoord3D extends GridCoord2D {
    height: number;
}

export interface UnitInRadius {
    unit: Unit;
    distance: number;
    height: number;
}

export interface FindUnitsInRadiusOptions {
    excludeUnitId?: string;
}

type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;

/**
 * 1-2-1 交替斜步距离（等价于 D&D 5-10-5 近似圆）：
 * 两轴差值中较大者加上较小者的一半向下取整。
 */
export function gridDistance121(axisDeltaA: number, axisDeltaB: number): number {
    const absDeltaA = Math.abs(axisDeltaA);
    const absDeltaB = Math.abs(axisDeltaB);
    return Math.max(absDeltaA, absDeltaB) + Math.floor(Math.min(absDeltaA, absDeltaB) / 2);
}

/**
 * 3D 1-2-1 近似球体距离：先算平面 1-2-1 距离，再与高度差套用同一 1-2-1 公式。
 */
export function gridDistance3D121(from: GridCoord3D, to: GridCoord3D): number {
    const planarDistance = gridDistance121(to.x - from.x, to.y - from.y);
    const verticalDelta = Math.abs(to.height - from.height);
    return gridDistance121(planarDistance, verticalDelta);
}

export function getCellHeight(battleMap: BattleMap, x: number, y: number): number {
    const cellHeight = battleMap.grids[y]?.[x]?.height;
    return typeof cellHeight === 'number' && Number.isFinite(cellHeight) ? cellHeight : 0;
}

export interface JumpEvaluation {
    readonly fromHeight: number;
    readonly toHeight: number;
    readonly planarDistance: number;
    readonly climbCost: number;
    readonly moveCost: number;
    readonly dropHeight: number;
    readonly fallDamageDice: number;
    readonly blockedByHeight: boolean;
    readonly blockedAt?: GridCoord2D;
    readonly blockedReason?: string;
}

/**
 * 评估从起点跳向目标格的移动消耗、坠落骰数与直线地形阻挡：
 * 总 MOVE = 平面 1-2-1 距离 + max(0, 目标高度 - 起点高度)；
 * 直线路径上不得穿过高于起终点较高侧的地形；主动下跳高差超过 2 级时，超出部分每级承受 1d3。
 */
export function evaluateJump(battleMap: BattleMap, from: GridCoord2D, to: GridCoord2D,
    obstacleAt?: (cell: GridCoord2D) => string | undefined): JumpEvaluation {
    const fromHeight = getCellHeight(battleMap, from.x, from.y);
    const toHeight = getCellHeight(battleMap, to.x, to.y);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const planarDistance = gridDistance121(dx, dy);
    const climbCost = Math.max(0, toHeight - fromHeight);
    const moveCost = planarDistance + climbCost;
    const dropHeight = Math.max(0, fromHeight - toHeight);
    const fallDamageDice = dropHeight >= 3 ? dropHeight - 2 : 0;
    const clearanceHeight = Math.max(fromHeight, toHeight);
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    let blockedByHeight = false;
    let blockedAt: GridCoord2D | undefined;
    let blockedReason: string | undefined;
    for (let step = 1; step < steps; step += 1) {
        const cx = Math.round(from.x + (dx * step) / steps);
        const cy = Math.round(from.y + (dy * step) / steps);
        if ((cx === from.x && cy === from.y) || (cx === to.x && cy === to.y)) continue;
        if (getCellHeight(battleMap, cx, cy) > clearanceHeight) {
            blockedByHeight = true;
            blockedReason = '跳跃直线路径被更高地形阻挡，无法直接越过';
        } else {
            blockedReason = obstacleAt?.({ x: cx, y: cy });
        }
        if (blockedReason) {
            blockedAt = { x: cx, y: cy };
            break;
        }
    }
    return { fromHeight, toHeight, planarDistance, climbCost, moveCost, dropHeight, fallDamageDice, blockedByHeight,
        ...(blockedAt && { blockedAt, blockedReason }) };
}

export function evaluateJumpInWorld(world: World, unit: Unit, to: GridCoord2D) {
    const state = terrainState(world);
    const matches = (a: GridCoord2D, b: GridCoord2D) => a.x === b.x && a.y === b.y;
    const jump = evaluateJump(world.battleMap, unit.gridPosition, to, cell => {
        const wall = state?.props.find(prop => prop.blocksLineOfSight && matches(prop.gridPosition, cell));
        if (wall) return `跳跃直线路径被${wall.name}阻挡`;
        const barrier = state?.surfaceEffects.find(surface => surface.blocksLineOfSight && surface.cells.some(c => matches(c, cell)));
        return barrier && `跳跃直线路径被${barrier.name}阻挡`;
    });
    const props = state?.props.filter(prop => matches(prop.gridPosition, to)) ?? [];
    const surfaces = state?.surfaceEffects.filter(surface => surface.cells.some(cell => matches(cell, to))) ?? [];
    const landingHazards = [
        ...surfaces.map(surface => `地表 ${surface.name}：${surface.hazardLabel ?? ''} ${surface.description} ${[...surface.effect.values(), ...surface.specialRules.values()].join('；')}`),
        ...props.filter(prop => prop.hazardLabel)
            .map(prop => `物件 ${prop.name}：${prop.hazardLabel ?? ''} ${prop.description} ${[...prop.effect.values(), ...prop.specialRules.values()].join('；')}`),
    ];
    const terrain = surfaces.find(surface => surface.passable === false);
    const obstacle = props.find(prop => prop.blocksMovement);
    let reason: string | undefined;
    if (!world.battleMap.grids[to.y]?.[to.x]) reason = '目标坐标超出地图范围';
    else if (matches(unit.gridPosition, to)) reason = '跳跃目标格不能是当前所在格';
    else if (world.units.some(other => (other.resources.HP?.current ?? 0) > 0 && matches(other.gridPosition, to))) reason = '目标格已有存活单位';
    else if (terrain) reason = `目标格${terrain.name}无法立足`;
    else if (obstacle) reason = `目标格被${obstacle.name}阻挡`;
    return { ...jump, landingHazards, ...(!jump.blockedAt && reason && { blockedAt: { x: to.x, y: to.y }, blockedReason: reason }) };
}

/**
 * 查询 3D 1-2-1 球体半径内的全部存活单位，按距离升序返回。
 */
export function findUnitsInRadius(
    world: SpatialWorld,
    center: GridCoord2D,
    radius: number,
    options: FindUnitsInRadiusOptions = {},
): UnitInRadius[] {
    if (!Number.isFinite(radius) || radius < 0) return [];
    const centerCoord: GridCoord3D = {
        x: center.x,
        y: center.y,
        height: getCellHeight(world.battleMap, center.x, center.y),
    };
    const matchedUnits: UnitInRadius[] = [];
    for (const unit of world.units) {
        if ((unit.resources.HP?.current ?? 0) <= 0) continue;
        if (options.excludeUnitId && unit.id === options.excludeUnitId) continue;
        const unitHeight = getCellHeight(world.battleMap, unit.gridPosition.x, unit.gridPosition.y);
        const distance = gridDistance3D121(centerCoord, {
            x: unit.gridPosition.x,
            y: unit.gridPosition.y,
            height: unitHeight,
        });
        if (distance <= radius) {
            matchedUnits.push({ unit, distance, height: unitHeight });
        }
    }
    matchedUnits.sort((left, right) => left.distance - right.distance || left.unit.id.localeCompare(right.unit.id));
    return matchedUnits;
}

/** 圆形和环形使用选中的中心，方向型范围按 origin 选择展开起点。 */
function getAreaStart(actorPos: GridCoord2D, targetPos: GridCoord2D, targeting: AreaTargeting): GridCoord2D {
    if (targeting.mode === 'self') return actorPos;
    return isDirectionalTargeting(targeting) && targeting.origin !== 'target' ? actorPos : targetPos;
}

/** 按 3D 1-2-1 距离与形状筛选地图内的覆盖格，与棋盘 cellsInArea 同步。 */
export function getAreaCoveredCells(
    battleMap: BattleMap,
    actorPos: GridCoord2D,
    targetPos: GridCoord2D,
    targeting: AreaTargeting,
): GridCoord2D[] {
    const { radius, shape = 'circle', innerRadius = 1 } = targeting;
    if (radius === undefined || !Number.isFinite(radius) || radius < 0) return [];
    const directional = isDirectionalTargeting(targeting);
    const remote = targeting.mode === 'area' && targeting.origin === 'target';
    const start = getAreaStart(actorPos, targetPos, targeting);
    const startCoord = { x: start.x, y: start.y, height: getCellHeight(battleMap, start.x, start.y) };
    const dx = targetPos.x - actorPos.x;
    const dy = targetPos.y - actorPos.y;
    const length = Math.hypot(dx, dy);
    if (directional && length === 0) return [];
    const ux = directional ? dx / length : 0;
    const uy = directional ? dy / length : 0;
    const epsilon = 1e-6;
    const width = targeting.mode === 'area' ? (targeting.width ?? 1) : 1;
    const defaultAngle = shape === 'cone' ? 60 : 90;
    const angle = targeting.mode === 'area' ? (targeting.angleDegrees ?? defaultAngle) : defaultAngle;
    const cosHalf = Math.cos((angle / 2) * Math.PI / 180) - epsilon;
    const minX = Math.max(0, Math.ceil(start.x - radius));
    const maxX = Math.min(battleMap.width - 1, Math.floor(start.x + radius));
    const minY = Math.max(0, Math.ceil(start.y - radius));
    const maxY = Math.min(battleMap.height - 1, Math.floor(start.y + radius));
    const cells: GridCoord2D[] = [];
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            const distance = gridDistance3D121(startCoord, { x, y, height: getCellHeight(battleMap, x, y) });
            if (distance > radius || (shape === 'ring' && distance < innerRadius)) continue;
            if (directional) {
                const rx = x - start.x;
                const ry = y - start.y;
                if (shape === 'line') {
                    const projection = rx * ux + ry * uy;
                    const perpendicular = Math.abs(-rx * uy + ry * ux);
                    if ((remote ? projection < -epsilon : projection <= epsilon) || perpendicular > width / 2 + epsilon) {
                        continue;
                    }
                } else {
                    const offsetLength = Math.hypot(rx, ry);
                    if (offsetLength === 0 ? !remote : (rx * dx + ry * dy) / (offsetLength * length) < cosHalf) {
                        continue;
                    }
                }
            }
            cells.push({ x, y });
        }
    }
    return cells;
}

/** 以展开起点为基准列出覆盖区内的存活单位，按距离和 ID 排序。 */
export function findUnitsInArea(
    world: SpatialWorld,
    actorPos: GridCoord2D,
    targetPos: GridCoord2D,
    targeting: AreaTargeting,
    options?: FindUnitsInRadiusOptions & { coveredCells?: GridCoord2D[] },
): UnitInRadius[] {
    if (targeting.radius === undefined) return [];
    const cells = options?.coveredCells ?? getAreaCoveredCells(world.battleMap, actorPos, targetPos, targeting);
    const coveredCellKeys = new Set(cells.map(({ x, y }) => `${x},${y}`));
    const start = getAreaStart(actorPos, targetPos, targeting);
    return findUnitsInRadius(world, start, targeting.radius, options)
        .filter(({ unit }) => coveredCellKeys.has(`${unit.gridPosition.x},${unit.gridPosition.y}`));
}
