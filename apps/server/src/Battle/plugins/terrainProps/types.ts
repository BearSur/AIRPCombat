import { arr, bool, int, map, nullable, num, obj, opt, str, type Static } from '@earendil-works/pi-schema';
import type { DepartureState } from '../dynamicEntities/types.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';

export const pluginId = 'builtin.terrain-props';
export const text = str({ pattern: '\\S' });
export const cellSchema = obj({ x: int({ minimum: 0 }), y: int({ minimum: 0 }) });
const surfaceVisual = obj({ color: opt(str()), opacity: opt(num({ minimum: 0, maximum: 1 })) });
const propVisual = obj({ iconKey: opt(str()), imageUrl: opt(str()), color: opt(str()) });
const hpSchema = obj({ current: int({ minimum: 0 }), max: int({ minimum: 1 }) });
const propFeatures = {
    pushable: opt(bool()), blocksLineOfSight: opt(bool()), hp: opt(hpSchema), tags: opt(arr(text)),
    hazardLabel: opt(text),
};
const entityFields = {
    name: opt(text), description: opt(str()),
    sourceId: opt(text), teamId: opt(text), remainingRounds: opt(nullable(int({ minimum: 1 }))),
    effect: opt(map(str())), specialRules: opt(map(str())),
};
export const surfaceFields = {
    ...entityFields, badge: opt(text), visual: opt(surfaceVisual), passable: opt(bool()), extraMoveCost: opt(int({ minimum: 0 })), hazardLabel: opt(text),
};
export const surfaceSeedSchema = obj({
    ...surfaceFields, name: text, description: str(), visual: surfaceVisual, cells: arr(cellSchema, { minItems: 1 }),
});
export type SurfaceSeed = Static<typeof surfaceSeedSchema>;
export const propFields = {
    ...entityFields, visual: opt(propVisual), ...propFeatures, groupId: opt(text), category: opt(text), blocksMovement: opt(bool()),
};
export const propSeedSchema = obj({ ...propFields, name: text, gridPosition: cellSchema });
export type MapPropSeed = Static<typeof propSeedSchema>;
interface MapEntity {
    id: string;
    name: string;
    description: string;
    sourceId?: string;
    teamId?: string;
    remainingRounds: number | null;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
}

export interface SurfaceEffect extends MapEntity {
    badge?: string;
    visual: Static<typeof surfaceVisual>;
    passable?: boolean;
    extraMoveCost?: number;
    hazardLabel?: string;
    fromMap?: boolean;
    cells: GridCoord2D[];
}

export interface MapProp extends MapEntity {
    visual: Static<typeof propVisual>;
    category: string;
    gridPosition: GridCoord2D;
    blocksMovement: boolean;
    blocksLineOfSight?: boolean;
    pushable?: boolean;
    hp?: Static<typeof hpSchema>;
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
