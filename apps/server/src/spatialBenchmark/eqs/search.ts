import { compile } from '@earendil-works/pi-schema';
import { eqsParameters, type EqsQuery } from '../../Agent/prompts/eqs.js';
import { isOpposingUnit } from '../../Agent/tools/observerVisibility.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import { cellKey, checkedCells } from '../../Battle/terrain/state.js';
import { findUnit, type World } from '../../Battle/World/World.js';
import { getCellHeight, gridDistance121, type GridCoord2D as Cell } from '../../Battle/World/radiusHelper.js';
import {
    computeReachableMap, distance3DBetweenCells, isLiving, type ReachableEntry,
} from '../spatialSolver.js';
import { assessApproach, assessShove, findShots } from './effects.js';
import { selectCandidates } from './selection.js';

export type Candidate = {
    moveTo: Cell;
    moveCost: number;
    remainingMove: number;
    steps: ReachableEntry['steps'];
    groundHeight: number;
    endDiagonalSteps: number;
    hazards: string[];
    opportunityAttackers: string[];
    fallDamageDice: number;
    distances?: number[];
    approach?: ReturnType<typeof assessApproach>;
    shove?: ReturnType<typeof assessShove>;
    shot?: ReturnType<typeof findShots> extends Generator<infer Shot> ? Shot : never;
};

const schema = compile(eqsParameters);

function checkQuery(world: World, q: EqsQuery, viewerTeamId?: string) {
    const { area, approach, shove } = q;
    function living(id: string) {
        const unit = findUnit(world, id);
        if (!isLiving(unit)) throw new Error('不能用已倒下单位作行动者或参照：' + id);
        return unit;
    }
    const actor = living(q.unitId);
    if (isOpposingUnit(actor, viewerTeamId)) throw new Error('仅允许为己方查询行动');
    if ([area, approach, shove].filter(Boolean).length > 1) throw new Error('area、approach、shove 只能选一个');
    const cells = [...(q.destinations ?? []), ...(q.avoidSteps ?? []), ...(area?.avoidCells ?? [])];
    if (area?.aimAt) cells.push(area.aimAt);
    if (shove?.endAt) cells.push(shove.endAt);
    for (const d of q.distances ?? []) {
        if ((d.min ?? 0) > (d.max ?? Infinity)) throw new Error('距离下界大于上界');
        if (typeof d.to === 'string') {
            if (living(d.to) === actor) throw new Error('与起点比较请使用原坐标');
        } else cells.push(d.to);
    }
    checkedCells(world, cells);
    if (area) {
        if ((area.minRange ?? 0) > area.range) throw new Error('最小射程大于最大射程');
        if (area.shape === 'aura' && (area.range || area.aimAt)) throw new Error('光环使用自身中心且 range=0');
        if (area.innerRadius !== undefined && (area.shape !== 'ring' || area.innerRadius > area.radius)) throw new Error('无效环形内径');
        if (area.directionBox && !['cone', 'sector', 'line'].includes(area.shape)) throw new Error('方框只适用于方向格');
        if (area.angleDegrees !== undefined && !['cone', 'sector'].includes(area.shape)) throw new Error('角度仅适用于锥形与扇形');
        if (area.width !== undefined && area.shape !== 'line') throw new Error('宽度仅适用于直线');
        for (const id of [...(area.include ?? []), ...(area.exclude ?? [])]) living(id);
        for (const name of [...(area.requireProps ?? []), ...(area.excludeProps ?? [])]) {
            if (!world.terrain.props.some(p => p.name === name)) throw new Error('找不到物件：' + name);
        }
    }
    if (approach) {
        if (living(approach.enemyId).teamId === actor.teamId || living(approach.targetId).teamId !== actor.teamId)
            throw new Error('推演需要敌方行动者和己方保护目标');
    }
    if (shove && living(shove.targetId) === actor) throw new Error('不能推挤自己');
    for (const key of q.orderBy ?? []) {
        if (['enemies', 'allies', 'castDistance'].includes(key) && !area) throw new Error('范围排序需要 area');
        if (['farther', 'closer'].includes(key) && !q.distances) throw new Error('距离排序需要 distances');
        if (key === 'delay' && !approach) throw new Error('延缓排序需要 approach');
    }
    return actor;
}

function positionFacts(world: World, cell: Cell, q: EqsQuery) {
    const groundHeight = getCellHeight(world.battleMap, cell.x, cell.y);
    if (q.minHeight !== undefined && groundHeight < q.minHeight) return;
    const distances: number[] = [];
    for (const d of q.distances ?? []) {
        const to = typeof d.to === 'string' ? findUnit(world, d.to).gridPosition : d.to;
        const value = d.planar ? gridDistance121(to.x - cell.x, to.y - cell.y) : distance3DBetweenCells(world, cell, to);
        if (value < (d.min ?? 0) || value > (d.max ?? Infinity)) return;
        if (d.minHeightAbove !== undefined && groundHeight - getCellHeight(world.battleMap, to.x, to.y) < d.minHeightAbove) return;
        distances.push(value);
    }
    return { groundHeight, ...(distances.length && { distances }) };
}

// 已知单一终点时多检查几步，区分超预算与「有近路但风险不合要求」。
function explainRoute(world: World, actor: Unit, q: EqsQuery, budget: number, forbiddenSteps: Set<string>) {
    if (q.destinations?.length !== 1 || (q.movement && q.movement !== 'walk')) return;
    const key = cellKey(q.destinations[0]!);
    const options = { forbiddenSteps, maxMoveCost: Math.min(32, budget + 6) };
    const risk = q.risk ?? 'safe';
    const unrestricted = risk === 'fast' || risk === 'compare';
    const withinPolicy = computeReachableMap(world, actor, {
        ...options, avoidDangerous: !unrestricted, avoidOpportunityAttacks: risk === 'safe',
    }).get(key);
    if (withinPolicy) return { needed: withinPolicy.moveCost, shortBy: withinPolicy.moveCost - budget };
    const direct = !unrestricted && computeReachableMap(world, actor, { ...options, maxMoveCost: budget }).get(key);
    if (direct) return {
        rejectedRouteCost: direct.moveCost, hazards: direct.dangerousHazards, opportunityAttackers: direct.opportunityAttackers,
    };
    return { notReachedWithin: options.maxMoveCost };
}

export function search(world: World, input: unknown, viewerTeamId?: string) {
    if (!schema.check(input)) throw new Error('EQS 参数错误：' + JSON.stringify(schema.errors(input)));
    const q = input;
    const actor = checkQuery(world, q, viewerTeamId);
    const remaining = actor.resources.MOVE?.current ?? 0;
    const budget = q.movement === 'stay' ? 0 : Math.min(remaining, q.maxMove ?? remaining);
    const allowJump = q.movement === 'walkJump';
    if (budget > (allowJump ? 12 : 32)) throw new Error('超出原型搜索预算，请明确缩小 maxMove；未判定有无解');
    const forbiddenSteps = new Set(q.avoidSteps?.map(cellKey));
    const wanted = q.destinations && new Set(q.destinations.map(cellKey));
    const modes = q.risk === 'compare' ? ['fast', 'safe'] : [q.risk ?? 'safe'];
    const routes = new Map<string, ReachableEntry>();
    for (const risk of modes) {
        const reachable = computeReachableMap(world, actor, {
            maxMoveCost: budget, allowJump, forbiddenSteps,
            avoidDangerous: risk !== 'fast', avoidOpportunityAttacks: risk === 'safe',
        });
        for (const [key, entry] of reachable) {
            if (wanted && !wanted.has(key)) continue;
            routes.set(JSON.stringify(entry.steps), entry);
        }
    }

    const candidates: Candidate[] = [];
    const before = q.approach && assessApproach(world, actor, actor.gridPosition, q.approach);
    let workLeft = 2_000_000;
    function spend(cost: number) {
        workLeft -= cost;
        if (workLeft < 0 || candidates.length >= 50_000)
            throw new Error('超出原型计算上限，未完成搜索。请限制移动、射程或终点，不能据此判断无解');
    }
    let positions = 0;
    for (const route of routes.values()) {
        const facts = positionFacts(world, route.cell, q);
        if (!facts) continue;
        positions++;
        const base: Candidate = {
            moveTo: route.cell, moveCost: route.moveCost, remainingMove: remaining - route.moveCost,
            steps: route.steps, endDiagonalSteps: route.endDiagonalSteps,
            hazards: route.dangerousHazards, opportunityAttackers: route.opportunityAttackers,
            fallDamageDice: route.fallDamageDice, ...facts,
        };
        if (q.area) {
            for (const shot of findShots(world, actor, route.cell, q.area, spend)) candidates.push({ ...base, shot });
        } else if (q.approach) {
            spend(2 * (2 * q.approach.budget + 1) ** 2);
            const approach = assessApproach(world, actor, route.cell, q.approach);
            if (q.approach.require === 'blocked' && !approach.blockedWithinBudget) continue;
            if (q.approach.require === 'forcesMyOA' && !approach.forcesMyOA) continue;
            candidates.push({ ...base, approach });
        } else if (q.shove) {
            const shove = assessShove(world, actor, route.cell, q.shove);
            if (shove) candidates.push({ ...base, shove });
        } else candidates.push(base);
    }
    const selected = selectCandidates(candidates, q);
    return {
        unitId: actor.id, budget, risk: q.risk ?? 'safe', movement: q.movement ?? 'walk',
        ...(q.approach && { enemyBudget: q.approach.budget, before }),
        status: candidates.length ? 'found' : 'noneWithinConstraints',
        evaluatedRoutes: routes.size, matchedRoutes: positions,
        ...(!routes.size && { routeIssue: explainRoute(world, actor, q, budget, forbiddenSteps) }),
        feasible: candidates.length, omitted: candidates.length - selected.length, candidates: selected,
    };
}
