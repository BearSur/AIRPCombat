import { mapCatalogEntries } from '../Battle/World/mapCatalogData.js';
import type { SurfaceSeed } from '../Battle/World/mapCatalogSchema.js';
import type { BattleSceneSeed, ElevationCell } from './types.js';

interface Region {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    grid: string;
}

export interface LoggedMap {
    width: number;
    height: number;
    grids?: Array<Array<{ height: number }>>;
    heightRegions?: Region[];
}

export interface LoggedTerrain {
    terrainRegions?: Region[];
    terrainLegend?: Array<{ symbol: string; id: string; name: string; rules: string }>;
}

/** 历史记录优先，包括高度为 0 的格子。局部切片只有显式指定底图才能补齐。 */
export function restoreMap(map: LoggedMap, fillMapId?: string): BattleSceneSeed['map'] {
    const { width, height } = map;
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 200)) throw new Error('快照地图尺寸无效');
    const cells = new Map<number, ElevationCell>();
    function add(x: number, y: number, h: number) {
        const key = y * width + x;
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height
            || !Number.isFinite(h) || (cells.has(key) && cells.get(key)!.height !== h)) {
            throw new Error(`快照高度无效或冲突 (${x},${y})`);
        }
        cells.set(key, { x, y, height: h });
    }
    map.grids?.forEach((row, y) => row.forEach((cell, x) => add(x, y, cell.height)));
    for (const region of map.heightRegions ?? []) {
        const lines = region.grid.trim().split(/\r?\n/).slice(1);
        if (lines.length !== region.maxY - region.minY + 1) throw new Error('高度切片行数不符');
        for (const [index, row] of lines.entries()) {
            const [label, values] = row.split(':');
            const cols = values?.trim().split(/\s+/);
            if (!values?.trim() || !cols || Number(label) !== region.minY + index || cols.length !== region.maxX - region.minX + 1) {
                throw new Error(`高度切片格式错误：${row}`);
            }
            cols.forEach((h, i) => add(region.minX + i, Number(label), Number(h)));
        }
    }
    if (cells.size === width * height) {
        return { width, height, elevations: [...cells.values()].filter(cell => cell.height !== 0) };
    }
    if (!fillMapId) throw new Error(`仅有 ${cells.size}/${width * height} 格高度。改编时可用 --fill-map <地图ID> 补全未知高度。`);
    const entry = mapCatalogEntries.find(item => item.id === fillMapId);
    if (entry?.width !== width || entry.height !== height) throw new Error(`补全地图不存在或尺寸不符：${fillMapId}`);
    return { mapId: fillMapId, includeCatalogTerrain: false, extraElevations: [...cells.values()] };
}

const legacyRules: Record<string, Partial<SurfaceSeed>> = {
    deep_water: { passable: false },
    chasm: { passable: false },
    difficult: { extraMoveCost: 1 },
    lava: { hazardLabel: '火焰伤害' },
    foliage: {}, shallow_water: {}, wood: {},
};

/** 旧版字符地形保留规则原文，仅把可明确判定的通行、增耗和伤害转为结构化字段。 */
export function restoreLegacySurfaces(payload: LoggedTerrain): SurfaceSeed[] {
    const legend = new Map(payload.terrainLegend?.map(item => [item.symbol, item]));
    const surfaces = new Map<string, SurfaceSeed>();
    for (const region of payload.terrainRegions ?? []) {
        const rows = region.grid.trim().split(/\r?\n/);
        if (rows.length !== region.maxY - region.minY + 1) throw new Error('地形切片行数不符');
        for (const [y, row] of rows.entries()) {
            if (row.length !== region.maxX - region.minX + 1) throw new Error('地形切片列数不符');
            for (const [x, symbol] of [...row].entries()) {
                const item = legend.get(symbol);
                if (item?.id === 'normal') continue;
                if (!item || !Object.hasOwn(legacyRules, item.id)) throw new Error(`未知历史地形符号：${symbol}`);
                let surface = surfaces.get(symbol);
                if (!surface) {
                    surface = { name: item.name, description: item.rules, visual: {}, cells: [], ...legacyRules[item.id] };
                    surfaces.set(symbol, surface);
                }
                surface.cells.push({ x: region.minX + x, y: region.minY + y });
            }
        }
    }
    return [...surfaces.values()];
}
