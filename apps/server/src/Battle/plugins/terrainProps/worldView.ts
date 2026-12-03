import type { CompactBattleMapView, MapRegionBounds } from '../../../Agent/tools/mapHeightView.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';
import type { MapProp, SurfaceEffect, Terrain, TerrainPropsState } from './types.js';
import { cellKey } from './state.js';

export function serializeEntity(entity: MapProp | SurfaceEffect) {
    return structuredClone({
        ...entity,
        ...('gridPosition' in entity && { pushable: entity.pushable ?? false }),
        effect: Object.fromEntries(entity.effect), specialRules: Object.fromEntries(entity.specialRules),
    });
}

export function serializeClientState(state: TerrainPropsState) {
    const terrains = Array.from(state.terrainByCell, ([key, terrainId]) => {
        const [x, y] = key.split(',').map(Number);
        return { x, y, terrainId };
    });
    return { terrains, surfaceEffects: state.surfaceEffects.map(serializeEntity), props: state.props.map(serializeEntity) };
}

function formatRegion(state: TerrainPropsState, bounds: MapRegionBounds, legend: Map<string, Terrain>) {
    const { minX, maxX, minY, maxY } = bounds;
    const rows: string[] = [];
    const present = new Set<Terrain>();
    for (let y = minY; y <= maxY; y++) {
        let row = '';
        for (let x = minX; x <= maxX; x++) {
            const id = state.terrainByCell.get(cellKey({ x, y })) ?? 'normal';
            const terrain = state.terrains[id]!;
            row += terrain.symbol;
            present.add(terrain);
        }
        rows.push(row);
    }
    if (present.size === 1 && present.has(state.terrains.normal!)) return;
    for (const terrain of present) legend.set(terrain.symbol, terrain);
    return { minX, maxX, minY, maxY, grid: rows.join('\n') };
}

export function contributeWorldView(state: TerrainPropsState, view: Record<string, unknown>) {
    // 使用本次查询实际采用的裁切边界，包括调用方自定义的 padding。
    const { heightRegions } = view.battleMap as CompactBattleMapView;
    const legend = new Map<string, Terrain>();
    const terrainRegions = [];
    if (state.terrainByCell.size) {
        for (const bounds of heightRegions) {
            const region = formatRegion(state, bounds, legend);
            if (region) terrainRegions.push(region);
        }
    }
    if (terrainRegions.length) {
        view.terrainRegions = terrainRegions;
        view.terrainLegend = Array.from(legend.values(), ({ id, symbol, name, rules }) => ({ id, symbol, name, rules }));
    }
    if (state.surfaceEffects.length) view.surfaceEffects = state.surfaceEffects.map(serializeEntity);
    if (state.props.length) view.props = state.props.map(serializeEntity);
    for (const unit of view.units as Array<{ gridPosition: GridCoord2D; groundTerrain?: string }>) {
        const ground = state.terrainByCell.get(cellKey(unit.gridPosition));
        if (ground) unit.groundTerrain = ground;
    }
}
