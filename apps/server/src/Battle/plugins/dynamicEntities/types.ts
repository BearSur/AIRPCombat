import { arr, obj, oneOf, opt, union, type Static } from '@earendil-works/pi-schema';
import {
    text, unitFields, skillFields, catalogEquipmentFields, customEquipmentFields, catalogItemFields, customItemFields,
} from '../../encounters/entitySchemas.js';
import type { Unit } from '../../Unit/Unit.js';

export const pluginId = 'builtin.dynamic-entities';
export const controllerSchema = oneOf(['player', 'agent']);
const key = { blueprintKey: text };
export const unitBlueprintSchema = obj({ ...key, ...unitFields,
    defaultTeamId: opt(text), defaultController: opt(controllerSchema) });
export const skillBlueprintSchema = obj({ ...key, ...skillFields });
export const itemBlueprintSchema = union([obj({ ...key, ...catalogItemFields }), obj({ ...key, ...customItemFields })]);
export const equipmentBlueprintSchema = union([
    obj({ ...key, ...catalogEquipmentFields }), obj({ ...key, ...customEquipmentFields }),
]);
export const blueprintPoolSchema = obj({
    units: opt(arr(unitBlueprintSchema)), skills: opt(arr(skillBlueprintSchema)),
    equipments: opt(arr(equipmentBlueprintSchema)), items: opt(arr(itemBlueprintSchema)),
});

export type UnitBlueprint = Static<typeof unitBlueprintSchema> & { portraitUrl?: string };
export type SkillBlueprint = Static<typeof skillBlueprintSchema>;
export type EquipmentBlueprint = Static<typeof equipmentBlueprintSchema>;
export type ItemBlueprint = Static<typeof itemBlueprintSchema>;
export type BlueprintPoolInput = Static<typeof blueprintPoolSchema>;
export interface DepartureState {
    removedUnits: { unit: Unit; reason: string; reasonKind: 'removed' | 'evacuated'; round: number }[];
    changesLog: string[];
}

export interface DynamicEntitiesState extends DepartureState {
    blueprints: {
        units: Map<string, UnitBlueprint>;
        skills: Map<string, SkillBlueprint>;
        equipments: Map<string, EquipmentBlueprint>;
        items: Map<string, ItemBlueprint>;
    };
    forgeCallCount: number;
}
