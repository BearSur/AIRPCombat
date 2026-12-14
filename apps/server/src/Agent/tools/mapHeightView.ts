import { availableSkills } from '../../Battle/encounters/basicSkills.js';
import { buildBlueprintSummaries } from '../../Battle/dynamicEntities/summaries.js';
import { serializeEntity } from '../../Battle/terrain/worldView.js';
import type { BattleMap } from '../../Battle/World/BattleMap.js';
import { getCellHeight } from '../../Battle/World/radiusHelper.js';
import type { World } from '../../Battle/World/World.js';

export const DEFAULT_UNIT_HEIGHT_PADDING = 6;
export const FULL_MAP_CELL_THRESHOLD = 250;
export const MAX_MAP_REGION_CELLS = 400;
export const DEFAULT_MAP_REGION_RADIUS = 6;
export const MAX_MAP_REGION_RADIUS = 10;

export interface MapRegionBounds {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

export interface HeightRegionView extends MapRegionBounds {
    grid: string;
}

export interface CompactBattleMapView {
    width: number;
    height: number;
    coversFullMap: boolean;
    heightRegions: HeightRegionView[];
}

export function clampBoundsToMap(battleMap: BattleMap, rawBounds: MapRegionBounds): MapRegionBounds | null {
    if (battleMap.width <= 0 || battleMap.height <= 0) {
        return null;
    }
    const minX = Math.max(0, rawBounds.minX);
    const maxX = Math.min(battleMap.width - 1, rawBounds.maxX);
    const minY = Math.max(0, rawBounds.minY);
    const maxY = Math.min(battleMap.height - 1, rawBounds.maxY);
    if (minX > maxX || minY > maxY) {
        return null;
    }
    return { minX, maxX, minY, maxY };
}

export function formatHeightRegion(battleMap: BattleMap, bounds: MapRegionBounds): HeightRegionView {
    const columnCount = bounds.maxX - bounds.minX + 1;
    let cellWidth = Math.max(2, String(bounds.maxX).length);
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
        for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
            const heightText = String(getCellHeight(battleMap, x, y));
            if (heightText.length > cellWidth) {
                cellWidth = heightText.length;
            }
        }
    }

    const rowLabelWidth = Math.max(3, String(bounds.maxY).length + 1);
    const headerColumns: string[] = [];
    for (let offset = 0; offset < columnCount; offset += 1) {
        headerColumns.push(String(bounds.minX + offset).padStart(cellWidth, ' '));
    }
    const lines: string[] = [`${'y/x'.padStart(rowLabelWidth, ' ')} ${headerColumns.join(' ')}`];

    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
        const rowValues: string[] = [];
        for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
            rowValues.push(String(getCellHeight(battleMap, x, y)).padStart(cellWidth, ' '));
        }
        const rowLabel = `${String(y).padStart(rowLabelWidth - 1, ' ')}:`;
        lines.push(`${rowLabel} ${rowValues.join(' ')}`);
    }

    return {
        ...bounds,
        grid: lines.join('\n'),
    };
}

function regionsTouchOrOverlap(first: MapRegionBounds, second: MapRegionBounds): boolean {
    return first.minX <= second.maxX + 1
        && second.minX <= first.maxX + 1
        && first.minY <= second.maxY + 1
        && second.minY <= first.maxY + 1;
}

function mergeRegionBounds(first: MapRegionBounds, second: MapRegionBounds): MapRegionBounds {
    return {
        minX: Math.min(first.minX, second.minX),
        maxX: Math.max(first.maxX, second.maxX),
        minY: Math.min(first.minY, second.minY),
        maxY: Math.max(first.maxY, second.maxY),
    };
}

function mergeTouchingRegions(rawRegions: MapRegionBounds[]): MapRegionBounds[] {
    const mergedRegions: MapRegionBounds[] = rawRegions.map(region => ({ ...region }));
    let didMerge = true;
    while (didMerge) {
        didMerge = false;
        for (let firstIndex = 0; firstIndex < mergedRegions.length && !didMerge; firstIndex += 1) {
            for (let secondIndex = firstIndex + 1; secondIndex < mergedRegions.length; secondIndex += 1) {
                const first = mergedRegions[firstIndex]!;
                const second = mergedRegions[secondIndex]!;
                if (regionsTouchOrOverlap(first, second)) {
                    mergedRegions[firstIndex] = mergeRegionBounds(first, second);
                    mergedRegions.splice(secondIndex, 1);
                    didMerge = true;
                    break;
                }
            }
        }
    }
    mergedRegions.sort((first, second) => first.minY - second.minY || first.minX - second.minX);
    return mergedRegions;
}

export function buildUnitHeightRegions(
    world: World,
    padding: number = DEFAULT_UNIT_HEIGHT_PADDING,
): CompactBattleMapView {
    const { battleMap, units } = world;
    const { width, height } = battleMap;
    if (width <= 0 || height <= 0) {
        return { width, height, coversFullMap: true, heightRegions: [] };
    }

    const fullBounds: MapRegionBounds = { minX: 0, maxX: width - 1, minY: 0, maxY: height - 1 };
    if (width * height <= FULL_MAP_CELL_THRESHOLD) {
        return {
            width,
            height,
            coversFullMap: true,
            heightRegions: [formatHeightRegion(battleMap, fullBounds)],
        };
    }

    if (units.length === 0) {
        return { width, height, coversFullMap: false, heightRegions: [] };
    }

    const paddedUnitRegions: MapRegionBounds[] = [];
    for (const unit of units) {
        const clamped = clampBoundsToMap(battleMap, {
            minX: unit.gridPosition.x - padding,
            maxX: unit.gridPosition.x + padding,
            minY: unit.gridPosition.y - padding,
            maxY: unit.gridPosition.y + padding,
        });
        if (clamped) {
            paddedUnitRegions.push(clamped);
        }
    }

    const mergedRegions = mergeTouchingRegions(paddedUnitRegions);
    const heightRegions = mergedRegions.map(region => formatHeightRegion(battleMap, region));
    const singleRegion = mergedRegions.length === 1 ? mergedRegions[0] : undefined;
    const coversFullMap = singleRegion !== undefined
        && singleRegion.minX === 0
        && singleRegion.maxX === width - 1
        && singleRegion.minY === 0
        && singleRegion.maxY === height - 1;

    return {
        width,
        height,
        coversFullMap,
        heightRegions,
    };
}

export function buildCompactWorldState(
    world: World,
    padding: number = DEFAULT_UNIT_HEIGHT_PADDING,
) {
    const { turnDiagonalSteps, ...battleState } = world.battleState;
    const units = world.units.map(unit => {
        const diagonalSteps = turnDiagonalSteps?.[unit.id] ?? 0;
        return {
            ...unit,
            skills: availableSkills(unit, world),
            ...(diagonalSteps > 0 ? { turnDiagonalSteps: diagonalSteps } : {}),
            groundHeight: getCellHeight(world.battleMap, unit.gridPosition.x, unit.gridPosition.y),
        };
    });
    const surfaceEffects = world.terrain.surfaceEffects.map(surface => serializeEntity(surface));
    const props = world.terrain.props.map(prop => serializeEntity(prop));
    const blueprints = buildBlueprintSummaries(world.dynamicEntities);

    // 裁判可见隐藏规则和蓝图摘要，空集合不占用模型上下文。
    return {
        battleState,
        ...(world.balanceScale ? { balanceScale: { ...world.balanceScale } } : {}),
        battleMap: buildUnitHeightRegions(world, padding),
        units,
        ...(surfaceEffects.length > 0 && { surfaceEffects }),
        ...(props.length > 0 && { props }),
        ...(blueprints && { blueprints }),
    };
}
