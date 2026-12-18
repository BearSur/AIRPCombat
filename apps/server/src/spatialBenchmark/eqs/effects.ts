import type { EqsQuery } from '../../Agent/prompts/eqs.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import { isDirectionalTargeting } from '../../Battle/Unit/targeting.js';
import { findUnit, World } from '../../Battle/World/World.js';
import { cellKey } from '../../Battle/terrain/state.js';
import { getAreaCoveredCells, getCellHeight, type GridCoord2D as Cell } from '../../Battle/World/radiusHelper.js';
import {
    distance3DBetweenCells as distance, evaluateStepDanger,
    findBestConstrainedPath, isLiving, sameCell, simulateShove, type AreaTargeting,
} from '../spatialSolver.js';

type Area = NonNullable<EqsQuery['area']>;
type Approach = NonNullable<EqsQuery['approach']>;
type Shove = NonNullable<EqsQuery['shove']>;

export function assessApproach(world: World, actor: Unit, position: Cell, query: Approach) {
    // 只替换假设局面的行动者，避免修改多轮共用的 World。对手下一回合从零斜步开始。
    const next = new World(world.battleMap);
    next.terrain.props = world.terrain.props;
    next.terrain.surfaceEffects = world.terrain.surfaceEffects;
    next.units = world.units.map(unit => unit === actor ? { ...unit, gridPosition: position } : unit);
    next.battleState = { ...world.battleState, turnDiagonalSteps: {} };
    const enemy = findUnit(next, query.enemyId);
    const target = findUnit(next, query.targetId);
    const inRange = (cell: Cell) => distance(next, cell, target.gridPosition) <= query.range;
    const options = { maxMoveCost: query.budget };
    const normal = findBestConstrainedPath(next, enemy, inRange, options);
    const avoidingActor = normal?.opportunityAttackers.includes(actor.id)
        ? findBestConstrainedPath(next, enemy, inRange, { ...options, avoidAttackerId: actor.id })
        : normal;
    return {
        moveCost: normal?.moveCost ?? null,
        avoidingActorCost: avoidingActor?.moveCost ?? null,
        blockedWithinBudget: !normal,
        forcesMyOA: !!normal && !avoidingActor,
    };
}

export function assessShove(world: World, actor: Unit, position: Cell, query: Shove) {
    const target = findUnit(world, query.targetId);
    const result = simulateShove(world, actor.id, position, target.gridPosition, query.steps, target.id);
    if (!result.validStart || result.fallDropHeight < (query.minDrop ?? 0)) return;
    if (query.endAt && !sameCell(result.endPos, query.endAt)) return;
    if (query.hitHazard && !result.hitHazardNames.includes(query.hitHazard)) return;
    if (query.minEnemyDistance !== undefined) {
        for (const unit of world.units) {
            if (unit.teamId === target.teamId || !isLiving(unit)) continue;
            const at = unit === actor ? position : unit.gridPosition;
            if (distance(world, result.endPos, at) < query.minEnemyDistance) return;
        }
    }
    const blockedLanding = evaluateStepDanger(world, result.endPos).blocked;
    if (query.safeLanding && (blockedLanding || result.cliffFall || result.wallCollision ||
        result.unitCollision || result.hitHazardNames.length)) return;
    return { targetId: target.id, from: { ...target.gridPosition }, ...result, blockedLanding };
}

function* aimPoints(world: World, from: Cell, area: Area) {
    if (area.shape === 'aura') {
        yield from;
        return;
    }
    if (area.aimAt) {
        yield area.aimAt;
        return;
    }
    const { width, height } = world.battleMap;
    for (let y = Math.max(0, from.y - area.range); y <= Math.min(height - 1, from.y + area.range); y++) {
        for (let x = Math.max(0, from.x - area.range); x <= Math.min(width - 1, from.x + area.range); x++) {
            yield { x, y };
        }
    }
}

export function* findShots(world: World, actor: Unit, from: Cell, area: Area, spend: (cost: number) => void) {
    const { shape, radius, width, angleDegrees, innerRadius } = area;
    const targeting: AreaTargeting = shape === 'aura'
        ? { mode: 'self', radius }
        : { mode: 'area', shape, radius, width, angleDegrees, innerRadius };
    for (const target of aimPoints(world, from, area)) {
        const castDistance = distance(world, from, target);
        const reach = area.directionBox ? Math.max(Math.abs(from.x - target.x), Math.abs(from.y - target.y)) : castDistance;
        if (reach > area.range || reach < (area.minRange ?? 0)) continue;
        if (isDirectionalTargeting(targeting) && castDistance === 0) continue;
        spend((2 * radius + 1) ** 2);
        // 此处只需要几何覆盖，不为每个瞄准格构造整张地图的地表说明。
        const cells = getAreaCoveredCells(world.battleMap, from, target, targeting);
        const covered = new Set(cells.map(cellKey));
        if (area.avoidCells?.some(cell => covered.has(cellKey(cell)))) continue;
        const hitSelf = covered.has(cellKey(from));
        const hitEnemyIds: string[] = [];
        const hitAllyIds: string[] = [];
        for (const unit of world.units) {
            if (unit === actor || !isLiving(unit) || !covered.has(cellKey(unit.gridPosition))) continue;
            const ids = unit.teamId === actor.teamId ? hitAllyIds : hitEnemyIds;
            ids.push(unit.id);
        }
        if (hitEnemyIds.length < (area.minEnemies ?? 0)) continue;
        if (area.avoidAllies && (hitSelf || hitAllyIds.length)) continue;
        const covers = (id: string) => id === actor.id ? hitSelf : hitEnemyIds.includes(id) || hitAllyIds.includes(id);
        if (area.include?.some(id => !covers(id)) || area.exclude?.some(covers)) continue;
        const props = world.terrain.props.filter(prop => covered.has(cellKey(prop.gridPosition)));
        const names = new Set(props.map(prop => prop.name));
        if (area.requireProps?.some(name => !names.has(name))) continue;
        if (area.excludeProps?.some(name => names.has(name))) continue;
        yield {
            target, castDistance, targetHeight: getCellHeight(world.battleMap, target.x, target.y),
            hitEnemyIds: hitEnemyIds.sort(), hitAllyIds: hitAllyIds.sort(), hitSelf,
            coveredPropNames: [...names].sort(), coveredPropIds: props.map(prop => prop.id),
        };
    }
}
