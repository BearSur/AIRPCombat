import type { Unit } from '../Unit/Unit.js';
import type { BattleMap } from './BattleMap.js';
import type { World } from './World.js';

export interface GridCoord2D {
    x: number;
    y: number;
}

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

/**
 * 查询 3D 1-2-1 球体半径内的全部存活单位，按距离升序返回。
 */
export function findUnitsInRadius(
    world: World,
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
