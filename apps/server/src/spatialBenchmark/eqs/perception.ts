import { briefNotice } from '../../Agent/prompts/eqs.js';
import { isOpposingUnit, publicUnitView } from '../../Agent/tools/observerVisibility.js';
import { cellKey } from '../../Battle/terrain/state.js';
import { getCellHeight, type GridCoord2D as Cell } from '../../Battle/World/radiusHelper.js';
import type { World } from '../../Battle/World/World.js';
import { distance3DBetweenCells, isDangerousSurface, isLiving, isOnMap } from '../spatialSolver.js';

const cardinal = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

function landmarks(world: World, anchors: Cell[]) {
    const blocked = new Set([
        ...world.terrain.props.filter(p => p.blocksMovement).map(p => cellKey(p.gridPosition)),
        ...world.terrain.surfaceEffects.filter(s => s.passable === false).flatMap(s => s.cells.map(cellKey)),
    ]);
    const gaps: Cell[] = [];
    const edges: { from: Cell; to: Cell; drop: number }[] = [];
    const height = (c: Cell) => getCellHeight(world.battleMap, c.x, c.y);
    const visited = new Set<string>();
    // 只检查单位周围四格。先扫描所有单位的近邻，再向外扩展。
    for (let r = 0; r <= 4; r++) {
        for (const center of anchors) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const from = { x: center.x + dx, y: center.y + dy };
                    const key = cellKey(from);
                    if (visited.has(key) || !isOnMap(world, from) || blocked.has(key)) continue;
                    visited.add(key);
                    const open = cardinal.map(([x, y]) => {
                        const to = { x: from.x + x, y: from.y + y };
                        if (!isOnMap(world, to) || blocked.has(cellKey(to))) return false;
                        const drop = height(from) - height(to);
                        if (drop >= 2) edges.push({ from, to, drop });
                        return Math.abs(drop) <= 1;
                    });
                    if (open[0] === open[2] && open[1] === open[3] && open[0] !== open[1]) gaps.push(from);
                }
            }
        }
    }
    return { possibleGaps: gaps.slice(0, 6), drops: edges.slice(0, 6), moreLandmarks: gaps.length > 6 || edges.length > 6 };
}

export function perceive(world: World, viewerTeamId?: string) {
    const map = world.battleMap;
    const living = world.units.filter(isLiving);
    return {
        notice: briefNotice,
        map: { width: map.width, height: map.height }, round: world.battleState.round,
        units: living.map(unit => {
            const { x, y } = unit.gridPosition;
            const details = isOpposingUnit(unit, viewerTeamId)
                ? publicUnitView(unit)
                : {
                    id: unit.id, name: unit.name, teamId: unit.teamId, gridPosition: unit.gridPosition,
                    move: unit.resources.MOVE?.current ?? 0, diagonalSteps: world.battleState.turnDiagonalSteps?.[unit.id] ?? 0,
                    buffs: unit.buffInstance.filter(b => b.remainingRounds !== 0).map(b => b.name),
                };
            const nearby = living.filter(other => other !== unit)
                .map(other => ({ id: other.id, distance: distance3DBetweenCells(world, unit.gridPosition, other.gridPosition) }))
                .filter(item => item.distance <= 3).sort((a, b) => a.distance - b.distance);
            return { ...details, height: getCellHeight(map, x, y), nearby: nearby.slice(0, 4), nearbyCount: nearby.length };
        }),
        ...landmarks(world, living.map(u => u.gridPosition)),
        props: world.terrain.props.map(p => ({
            name: p.name, at: p.gridPosition, blocked: p.blocksMovement, hazard: p.hazardLabel,
        })),
        surfaces: world.terrain.surfaceEffects.map(s => ({
            name: s.name, count: s.cells.length, sample: s.cells.slice(0, 4),
            blocked: s.passable === false, danger: isDangerousSurface(s), extraMove: s.extraMoveCost ?? 0,
        })),
    };
}
