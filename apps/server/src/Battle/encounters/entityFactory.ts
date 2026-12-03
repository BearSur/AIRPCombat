import type { Static } from '@earendil-works/pi-schema';
import { contentCatalog } from '../content/catalog.js';
import type { encounterItem, encounterEquipment, encounterBuff, skill as skillSchema } from './entitySchemas.js';
import { skillsWithBasics } from './basicSkills.js';
import { BuffInstance } from '../Unit/BuffInstance.js';
import { Equipment } from '../Unit/equipment.js';
import { Item } from '../Unit/item.js';
import { createBattleResources } from '../Unit/Resource.js';
import { Skill } from '../Unit/skill.js';
import { areaOrigins, areaShapes, selfAreaShapes } from '../Unit/targeting.js';
import type { ActionTargeting } from '../Unit/targeting.js';
import { Unit } from '../Unit/Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import type { World } from '../World/World.js';
import type { UnitDefinition } from './entitySchemas.js';

function getCatalogDefinition<Definition>(catalog: Readonly<Record<string, Definition>>, definitionId: string): Definition {
    const definition = Object.hasOwn(catalog, definitionId) ? catalog[definitionId] : undefined;
    if (definition === undefined) throw new Error(`内容目录中找不到定义「${definitionId}」`);
    return definition;
}

function customRules({ effect, specialRules }: { effect?: string; specialRules?: string }) {
    return {
        effect: effect === undefined ? undefined : new Map([['效果', effect]]),
        specialRules: specialRules === undefined ? undefined : new Map([['特殊规则', specialRules]]),
    };
}

function catalogRules({ effect, specialRules }: {
    effect?: Readonly<Record<string, string>>;
    specialRules?: Readonly<Record<string, string>>;
}) {
    return { effect: new Map(Object.entries(effect ?? {})), specialRules: new Map(Object.entries(specialRules ?? {})) };
}

// 直接构造开局时也校验选靶配置，并报告出错的技能或物品。
function validateTargeting(targeting: ActionTargeting | undefined, source: string): void {
    if (targeting?.mode === 'unit' || targeting?.mode === 'cell') {
        const { maxTargets, allowDuplicate } = targeting;
        if (maxTargets !== undefined && (!Number.isSafeInteger(maxTargets) || maxTargets < 1)) {
            throw new Error(`${source}的目标上限 maxTargets 必须是正整数`);
        }
        if (allowDuplicate !== undefined && typeof allowDuplicate !== 'boolean') {
            throw new Error(`${source}的重复选靶开关 allowDuplicate 必须是布尔值`);
        }
        return;
    }
    if (targeting?.mode !== 'area' && targeting?.mode !== 'self') return;
    const { radius, shape, innerRadius } = targeting;
    const allowedShapes = targeting.mode === 'self' ? selfAreaShapes : areaShapes;
    if (shape !== undefined && !allowedShapes.some(allowed => allowed === shape)) {
        throw new Error(`${source}的范围形状 shape 必须是 ${allowedShapes.join('、')} 之一`);
    }
    if (radius === undefined ? targeting.mode === 'area' : !Number.isSafeInteger(radius) || radius < 1) {
        throw new Error(`${source}的范围半径或长度 radius 必须是正整数`);
    }
    if (innerRadius !== undefined && (!Number.isSafeInteger(innerRadius) || innerRadius < 1)) {
        throw new Error(`${source}的环形内半径 innerRadius 必须是正整数`);
    }
    if (shape === 'ring' && radius !== undefined && (innerRadius ?? 1) > radius) {
        throw new Error(`${source}的环形内半径 innerRadius 不能超过 radius`);
    }
    if (targeting.mode === 'area') {
        const { width, angleDegrees, origin } = targeting;
        if (width !== undefined && (!Number.isSafeInteger(width) || width < 1)) {
            throw new Error(`${source}的直线宽度 width 必须是正整数`);
        }
        if (angleDegrees !== undefined && !(angleDegrees > 0 && angleDegrees <= 360)) {
            throw new Error(`${source}的范围角度 angleDegrees 必须大于 0 且不超过 360 度`);
        }
        if (origin !== undefined && !areaOrigins.includes(origin)) {
            throw new Error(`${source}的范围起点 origin 必须是 self 或 target`);
        }
    }
}

export function createInitialItem(item: Static<typeof encounterItem>, id: string): Item {
    if (item.kind === 'custom') {
        validateTargeting(item.targeting, `物品「${item.name}」`);
        return new Item({ ...item, id, ...customRules(item) });
    }
    const definition = getCatalogDefinition(contentCatalog.items, item.definitionId);
    return new Item({ ...definition, id, definitionId: item.definitionId, count: item.count, ...catalogRules(definition) });
}

export function createInitialEquipment(equipment: Static<typeof encounterEquipment>, id: string): Equipment {
    if (equipment.kind === 'custom') return new Equipment({ ...equipment, id, ...customRules(equipment) });
    const definition = getCatalogDefinition(contentCatalog.equipments, equipment.definitionId);
    return new Equipment({
        ...definition, id, definitionId: equipment.definitionId, isEquipped: equipment.isEquipped, ...catalogRules(definition),
    });
}

function createInitialBuff(buff: Static<typeof encounterBuff>, id: string, sourceId: string | undefined): BuffInstance {
    return new BuffInstance({ ...buff, id, sourceId, ...customRules(buff) });
}

export function createSkill(world: Pick<World, 'idGenerator'>, skill: Static<typeof skillSchema>) {
    validateTargeting(skill.targeting, `技能「${skill.name}」`);
    return new Skill({ ...skill, id: world.idGenerator.next('skill'), specialRules: skill.specialRules ? new Map([['特殊规则', skill.specialRules]]) : undefined,
        effect: new Map([['效果', skill.effect]]) });
}

function createResources(definition: UnitDefinition) {
    const resources = createBattleResources(
        definition.stats.speedCells, definition.hp, definition.mp, definition.sp, definition.stats,
    );
    const standardKeys = new Set(Object.keys(resources));
    for (const { key, name, max, current = max, description } of definition.customResources ?? []) {
        if (standardKeys.has(key)) throw new Error(`「${definition.name}」的专属资源键「${key}」与系统资源冲突`);
        if (Object.hasOwn(resources, key)) throw new Error(`「${definition.name}」的专属资源键「${key}」重复`);
        if (current > max) throw new Error(`「${definition.name}」的专属资源「${key}」的 current 不能超过 max`);
        Object.defineProperty(resources, key, {
            value: { name, max, current, ...(description === undefined ? {} : { description }) },
            writable: true, enumerable: true, configurable: true,
        });
    }
    return resources;
}

export function buildUnit(world: Pick<World, 'idGenerator'>, definition: UnitDefinition,
    placement: { id: string; x: number; y: number }, resolveSource: (key: string) => string | undefined) {
    for (const skill of definition.skills) validateTargeting(skill.targeting, `技能「${skill.name}」`);
    return new Unit({
        ...definition, id: placement.id, resources: createResources(definition),
        gridPosition: new GridPosition(placement.x, placement.y),
        skills: skillsWithBasics(definition.skills).map(skill => createSkill(world, skill)),
        items: definition.items?.map(item => createInitialItem(item, world.idGenerator.next('item'))),
        equipments: definition.equipments?.map(equipment => createInitialEquipment(equipment, world.idGenerator.next('equipment'))),
        buffInstance: definition.initialBuffs?.map(buff => {
            const source = buff.sourceUnitKey && resolveSource(buff.sourceUnitKey);
            return createInitialBuff(buff, world.idGenerator.next('buff'), source);
        }),
    });
}
