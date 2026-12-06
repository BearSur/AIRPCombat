import type { GridCoord2D } from '../../World/radiusHelper.js';
import type { World } from '../../World/World.js';
import { cellKey, terrainState } from './state.js';
import type { MapProp, SurfaceEffect } from './types.js';

function summarizeRules(entity: MapProp | SurfaceEffect) {
    return [entity.description, ...entity.effect.values(), ...entity.specialRules.values()].filter(Boolean).join('，');
}

export function collectAreaTerrainFacts(world: World, cells: readonly GridCoord2D[]) {
    const state = terrainState(world);
    if (!state) return { coveredProps: [], coveredSurfaces: [] };

    const keys = new Set(cells.map(cellKey));
    const coveredProps = state.props.filter(prop => keys.has(cellKey(prop.gridPosition))).map(prop => ({
        id: prop.id, name: prop.name, category: prop.category, position: { ...prop.gridPosition },
        hp: prop.hp && { ...prop.hp }, blocksMovement: prop.blocksMovement,
        blocksLineOfSight: prop.blocksLineOfSight ?? false, rules: summarizeRules(prop),
    }));
    const coveredSurfaces = state.surfaceEffects.flatMap(surface => {
        const overlapCells = surface.cells.filter(cell => keys.has(cellKey(cell)));
        return overlapCells.length ? [{
            id: surface.id, name: surface.name, overlapCells,
            overlapCount: overlapCells.length, ...(surface.blocksLineOfSight && { blocksLineOfSight: true }), rules: summarizeRules(surface),
        }] : [];
    });
    return { coveredProps, coveredSurfaces };
}
