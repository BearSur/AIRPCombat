import type { MapPropSeed, SurfaceSeed } from '../World/mapCatalogSchema.js';
import type { GridCoord2D } from '../World/radiusHelper.js';

export { cellSchema, propFields, propSeedSchema, surfaceFields, surfaceSeedSchema, text } from '../World/mapCatalogSchema.js';
export type { MapPropSeed, SurfaceSeed } from '../World/mapCatalogSchema.js';

export interface StepHazard {
    kind: string;
    label: string;
    detail?: string;
}

export interface StepRuleContribution {
    blocked: boolean;
    extraMoveCost: number;
    hazards: StepHazard[];
}

interface MapEntity {
    id: string;
    name: string;
    description: string;
    sourceId?: string;
    teamId?: string;
    remainingRounds: number | null;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
    hiddenRules: Map<string, string>;
}

export interface SurfaceEffect extends MapEntity {
    badge?: string;
    visual: SurfaceSeed['visual'];
    passable?: boolean;
    blocksLineOfSight?: boolean;
    extraMoveCost?: number;
    hazardLabel?: string;
    fromMap?: boolean;
    cells: GridCoord2D[];
}

export interface MapProp extends MapEntity {
    visual: NonNullable<MapPropSeed['visual']>;
    category: string;
    gridPosition: GridCoord2D;
    blocksMovement: boolean;
    blocksLineOfSight?: boolean;
    pushable?: boolean;
    hp?: MapPropSeed['hp'];
    tags?: string[];
    groupId?: string;
    hazardLabel?: string;
}

export function isEvacuationPoint(prop: MapProp): boolean {
    return prop.category === 'evacuation' || prop.visual.iconKey === 'exit';
}

export interface TerrainState {
    surfaceEffects: SurfaceEffect[];
    props: MapProp[];
}

interface ExpiredEntity {
    id: string;
    name: string;
    description: string;
    hiddenRules?: Record<string, string>;
}

// 仅供裁判结算地形到期后的连锁效果，不能透传给棋盘或阵营观察者。
export interface TerrainExpiry {
    expiredProps?: Array<ExpiredEntity & { gridPosition: GridCoord2D }>;
    expiredSurfaces?: Array<ExpiredEntity & { cells: GridCoord2D[] }>;
}
