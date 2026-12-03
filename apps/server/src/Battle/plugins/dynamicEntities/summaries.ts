import { contentCatalog } from '../../content/catalog.js';
import type { UnitBlueprint, SkillBlueprint, EquipmentBlueprint, ItemBlueprint } from './types.js';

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
