import { contentCatalog } from '../content/catalog.js';
import type {
    BattleRecordAppendixInput,
    DepartureState,
    DynamicEntitiesState,
    EquipmentBlueprint,
    ItemBlueprint,
    SkillBlueprint,
    UnitBlueprint,
} from './types.js';

export function appendDepartureRecord({ removedUnits, changesLog }: DepartureState, { unitNames, appendixLines }: BattleRecordAppendixInput) {
    for (const { unit } of removedUnits) unitNames.set(unit.id, unit.name);
    if (changesLog.length) appendixLines.push('战中变动', ...changesLog);
}

export function evacuatedIds({ removedUnits }: DepartureState) {
    const ids = removedUnits.filter(entry => entry.reasonKind === 'evacuated').map(entry => entry.unit.id);
    return ids.length ? { evacuatedUnitIds: ids } : {};
}

export function unitSummary(unit: UnitBlueprint) {
    return { key: unit.blueprintKey, name: unit.name, summary: `HP ${unit.hp.max}，护甲 ${unit.stats.armorClass}` };
}
export function skillSummary(skill: SkillBlueprint) {
    return { key: skill.blueprintKey, name: skill.name, summary: skill.effect.slice(0, 120) };
}
export function itemSummary(item: ItemBlueprint) {
    const def = item.kind === 'catalog' ? contentCatalog.items[item.definitionId]! : item;
    return { key: item.blueprintKey, name: def.name, summary: def.description.slice(0, 120) };
}
export function equipmentSummary(equipment: EquipmentBlueprint) {
    const def = equipment.kind === 'catalog' ? contentCatalog.equipments[equipment.definitionId]! : equipment;
    return { key: equipment.blueprintKey, name: def.name, summary: def.description.slice(0, 120) };
}

export function contributeDynamicEntitiesWorldView({ blueprints }: DynamicEntitiesState, view: Record<string, unknown>) {
    const { units, skills, equipments, items } = blueprints;
    if (!units.size && !skills.size && !equipments.size && !items.size) return;
    view.blueprints = {
        units: Array.from(units.values(), unitSummary),
        skills: Array.from(skills.values(), skillSummary),
        equipments: Array.from(equipments.values(), equipmentSummary),
        items: Array.from(items.values(), itemSummary),
    };
}

export function serializeDynamicEntitiesClientState(state: DynamicEntitiesState) {
    const { removedUnits, blueprints } = state;
    const { units, skills, equipments, items } = blueprints;
    return {
        ...evacuatedIds(state),
        removedUnitIds: removedUnits.map(entry => entry.unit.id),
        blueprintCounts: { units: units.size, skills: skills.size, equipments: equipments.size, items: items.size },
    };
}
