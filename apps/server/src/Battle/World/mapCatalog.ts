import { BattleMap } from './BattleMap.js';

interface MapDefinition {
    title: string;
    description: string;
    width: number;
    height: number;
    image: string;
    imageAspectRatio: number;
    elevations?: readonly { x: number; y: number; height: number }[];
}

export const mapCatalog: Readonly<Record<string, MapDefinition>> = {
    camp: {
        title: '营地高台',
        description: '带一处四格高台的营地，其他格子高度为零。',
        width: 18,
        height: 27,
        image: 'map.png',
        imageAspectRatio: 1080 / 1620,
        elevations: [
            { x: 7, y: 2, height: 1 }, { x: 8, y: 2, height: 1 },
            { x: 7, y: 3, height: 1 }, { x: 8, y: 3, height: 1 },
        ],
    },
    map2: {
        title: '山间岔路',
        description: '山岩之间有蜿蜒岔路；地图目前所有格子的规则高度为零。',
        width: 50,
        height: 50,
        image: 'assets/maps/map2.webp',
        imageAspectRatio: 1080 / 1440,
    },
};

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
        battleMap,
        presentation: { id: mapId, image: definition.image, imageAspectRatio: definition.imageAspectRatio },
    };
}
