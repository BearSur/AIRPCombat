import type { MapPropSeed, SurfaceSeed } from '../../World/mapCatalogSchema.js';
import type { DepartureState } from '../dynamicEntities/types.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';

export const pluginId = 'builtin.terrain-props';
export { cellSchema, propFields, propSeedSchema, surfaceFields, surfaceSeedSchema, text } from '../../World/mapCatalogSchema.js';
export type { MapPropSeed, SurfaceSeed } from '../../World/mapCatalogSchema.js';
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

export interface TerrainPropsState {
    departures: DepartureState;
    surfaceEffects: SurfaceEffect[];
    props: MapProp[];
}
