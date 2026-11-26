import { BattleMap } from '../World/BattleMap.js';
import { GridPosition } from '../World/GridPosition.js';
import { World } from '../World/World.js';
import { Unit } from '../Unit/Unit.js';
import { Skill } from '../Unit/skill.js';
import { Item } from '../Unit/item.js';
import { Equipment } from '../Unit/equipment.js';
import type { Resource } from '../Unit/Resource.js';
import { contentCatalog } from '../content/catalog.js';
import type { UnitDefinitionId } from '../content/catalog.js';

// 控制权属于场景配置，不添加到通用角色模型。
export interface Encounter {
    title: string;
    world: World;
    playerUnitIds: string[];
    turnOrder: string[];
}

function createUnit(world: World, definitionId: UnitDefinitionId, gridPosition: GridPosition, teamId: string): Unit {
    const definition = contentCatalog.units[definitionId];
    const resources: Record<string, Resource> = {
        HP: { name: '生命', current: definition.maxHp, max: definition.maxHp },
        ...(definition.maxMp === undefined ? {} : {
            MP: { name: '魔力', current: definition.maxMp, max: definition.maxMp },
        }),
        MOVE: { name: '本回合剩余移动', current: 0, max: definition.stats.speedCells },
        ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
    };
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
    const world = new World(new BattleMap(18, 27));
    for (const y of [2, 3]) for (const x of [7, 8]) world.battleMap.grids[y]![x]!.height = 1;

    const warrior = createUnit(world, 'warrior', new GridPosition(3, 4), 'adventurers');
    const mage = createUnit(world, 'mage', new GridPosition(2, 5), 'adventurers');
    const bruiser = createUnit(world, 'goblin-bruiser', new GridPosition(5, 4), 'goblins');
    const archer = createUnit(world, 'goblin-archer', new GridPosition(8, 2), 'goblins');
    world.units.push(warrior, mage, bruiser, archer);
    const turnOrder = [warrior.id, mage.id, bruiser.id, archer.id];
    return {
        title: '营地高台：哥布林伏击', world, playerUnitIds: [warrior.id, mage.id], turnOrder,
    };
}
