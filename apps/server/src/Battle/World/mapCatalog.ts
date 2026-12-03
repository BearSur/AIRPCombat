import { BattleMap } from './BattleMap.js';
import { mapCatalogEntries } from './mapCatalogData.js';
import type { MapCatalogEntry } from './mapCatalogData.js';

export type MapDefinition = Omit<MapCatalogEntry, 'id'>;

function buildMapCatalog(entries: readonly MapCatalogEntry[]): Readonly<Record<string, MapDefinition>> {
    const catalogRecord: Record<string, MapDefinition> = {};
    for (const { id, ...definition } of entries) {
        if (Object.hasOwn(catalogRecord, id)) {
            throw new Error(`地图目录存在重复的地图 ID：${id}`);
        }
        catalogRecord[id] = definition;
    }
    return catalogRecord;
}

export const mapCatalog: Readonly<Record<string, MapDefinition>> = buildMapCatalog(mapCatalogEntries);

export function loadBattleMap(mapId: string) {
    const definition = Object.hasOwn(mapCatalog, mapId) ? mapCatalog[mapId] : undefined;
    if (!definition) throw new Error('未知地图：' + mapId);

    const battleMap = new BattleMap(definition.width, definition.height);
    for (const { x, y, height } of definition.elevations ?? []) {
        const grid = battleMap.grids[y]?.[x];
        if (!grid) throw new Error(`地图 ${mapId} 的高度格 (${x}, ${y}) 越界`);
        grid.height = height;
    }
    return {
        battleMap, seeds: { terrains: definition.terrains, props: definition.props },
        presentation: { id: mapId, image: definition.image, imageAspectRatio: definition.imageAspectRatio },
    };
}
