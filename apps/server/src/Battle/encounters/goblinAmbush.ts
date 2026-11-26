import { loadBattleMap } from '../World/mapCatalog.js';
import { GridPosition } from '../World/GridPosition.js';
import { World } from '../World/World.js';
import { Unit } from '../Unit/Unit.js';
import { Skill } from '../Unit/skill.js';
import { Item } from '../Unit/item.js';
import { Equipment } from '../Unit/equipment.js';
import { createBattleResources } from '../Unit/Resource.js';
import { contentCatalog } from '../content/catalog.js';
import type { UnitDefinitionId } from '../content/catalog.js';

import type { Encounter } from './Encounter.js';

function createUnit(world: World, definitionId: UnitDefinitionId, gridPosition: GridPosition, teamId: string): Unit {
    const definition = contentCatalog.units[definitionId];
    const resources = createBattleResources(definition.stats.speedCells, { max: definition.maxHp },
        definition.maxMp === undefined ? undefined : { max: definition.maxMp });
    const unit = new Unit({
        id: world.idGenerator.next('unit'),
        definitionId,
        name: definition.name,
        stats: definition.stats,
        gridPosition,
        resources,
        skills: definition.skillIds.map(skillDefinitionId => {
            const skill = contentCatalog.skills[skillDefinitionId];
            return new Skill({
                ...skill, id: world.idGenerator.next('skill'), definitionId: skillDefinitionId,
                effect: new Map(Object.entries(skill.effect)),
                specialRules: new Map(Object.entries(skill.specialRules ?? {})),
            });
        }),
        items: definition.items?.map(itemSlot => {
            const item = contentCatalog.items[itemSlot.definitionId];
            return new Item({
                ...item, ...itemSlot, id: world.idGenerator.next('item'),
                effect: new Map(Object.entries(item.effect ?? {})),
                specialRules: new Map(Object.entries(item.specialRules ?? {})),
            });
        }),
        equipments: definition.equipments?.map(equipmentSlot => {
            const equipment = contentCatalog.equipments[equipmentSlot.definitionId];
            return new Equipment({
                ...equipment, ...equipmentSlot, id: world.idGenerator.next('equipment'),
                effect: new Map(Object.entries(equipment.effect ?? {})),
                specialRules: new Map(Object.entries(equipment.specialRules ?? {})),
            });
        }),
    });
    unit.teamId = teamId;
    return unit;
}

export function createGoblinAmbush(): Encounter {
    const { battleMap, presentation } = loadBattleMap('camp');
    const world = new World(battleMap);

    const warrior = createUnit(world, 'warrior', new GridPosition(3, 4), 'adventurers');
    const mage = createUnit(world, 'mage', new GridPosition(2, 5), 'adventurers');
    const bruiser = createUnit(world, 'goblin-bruiser', new GridPosition(5, 4), 'goblins');
    const archer = createUnit(world, 'goblin-archer', new GridPosition(8, 2), 'goblins');
    world.units.push(warrior, mage, bruiser, archer);
    const turnOrder = [warrior.id, mage.id, bruiser.id, archer.id];
    return {
        title: '营地高台：哥布林伏击', world, playerUnitIds: [warrior.id, mage.id], turnOrder, map: presentation,
    };
}
