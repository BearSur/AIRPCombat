import { arr, bool, int, map, nullable, num, obj, opt, str, type Static } from '@earendil-works/pi-schema';
import type { DepartureState } from '../dynamicEntities/types.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';

export const pluginId = 'builtin.terrain-props';
export const text = str({ pattern: '\\S' });
export const cellSchema = obj({ x: int({ minimum: 0 }), y: int({ minimum: 0 }) });
export const visualSchema = obj({ color: opt(str()), opacity: opt(num({ minimum: 0, maximum: 1 })), iconKey: opt(str()) }, { open: true });
const hpSchema = obj({ current: int({ minimum: 0 }), max: int({ minimum: 1 }) });
const movement = { extraMoveCost: opt(int({ minimum: 0 })), hazardLabel: opt(text) };
const identity = { id: text, name: text, rules: str(), visual: visualSchema };
export const terrainSchema = obj({
    ...identity, ...movement, symbol: str({ minLength: 1, maxLength: 1 }), passable: bool(),
});
export const surfaceSchema = obj({ ...identity, ...movement });
const propFeatures = {
    pushable: opt(bool()), blocksLineOfSight: opt(bool()), hp: opt(hpSchema), tags: opt(arr(text)),
    interactive: opt(bool()), interactLabel: opt(text), hazardLabel: opt(text),
};
export const propSchema = obj({ ...identity, ...propFeatures, category: text, blocksMovement: bool() });

export const entityFields = {
    name: opt(text), description: opt(str()), visual: opt(visualSchema),
    sourceId: opt(text), teamId: opt(text), remainingRounds: opt(nullable(int({ minimum: 1 }))),
    effect: opt(map(str())), specialRules: opt(map(str())),
};
export const propFields = {
    ...entityFields, ...propFeatures, groupId: opt(text), category: opt(text), blocksMovement: opt(bool()),
};
export const propSeedSchema = obj({ ...propFields, presetKey: opt(text), gridPosition: cellSchema });
export type MapPropSeed = Static<typeof propSeedSchema>;
export type Terrain = Static<typeof terrainSchema>;
export type SurfacePreset = Static<typeof surfaceSchema>;
export type PropPreset = Static<typeof propSchema>;

interface MapEntity {
    id: string;
    name: string;
    description: string;
    visual: Static<typeof visualSchema>;
    sourceId?: string;
    teamId?: string;
    remainingRounds: number | null;
    effect: Map<string, string>;
    specialRules: Map<string, string>;
}

export interface SurfaceEffect extends MapEntity {
    type: string;
    cells: GridCoord2D[];
}

export interface MapProp extends MapEntity {
    presetKey?: string;
    category: string;
    gridPosition: GridCoord2D;
    blocksMovement: boolean;
    blocksLineOfSight?: boolean;
    pushable?: boolean;
    hp?: Static<typeof hpSchema>;
    tags?: string[];
    groupId?: string;
    interactive?: boolean;
    interactLabel?: string;
    hazardLabel?: string;
}

export function isEvacuationPoint(prop: MapProp): boolean {
    return prop.category === 'evacuation' || prop.visual.iconKey === 'exit';
}

export interface TerrainPropsState {
    departures: DepartureState;
    terrains: Readonly<Record<string, Terrain>>;
    surfacePresets: Readonly<Record<string, SurfacePreset>>;
    propPresets: Readonly<Record<string, PropPreset>>;
    terrainByCell: Map<string, string>;
    surfaceEffects: SurfaceEffect[];
    props: MapProp[];
}
