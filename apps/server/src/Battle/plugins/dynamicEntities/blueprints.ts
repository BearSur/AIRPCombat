import { buildUnit, createInitialEquipment, createInitialItem, createSkill } from '../../encounters/entityFactory.js';
import type { World } from '../../World/World.js';
import type { Unit } from '../../Unit/Unit.js';
import type { UnitBlueprint, SkillBlueprint, EquipmentBlueprint, ItemBlueprint } from './types.js';

type FactoryWorld = Pick<World, 'idGenerator'>;
export function instantiateSkillFromBlueprint(world: FactoryWorld, blueprint: SkillBlueprint) {
    return createSkill(world, blueprint);
}
export function instantiateEquipmentFromBlueprint(world: FactoryWorld, blueprint: EquipmentBlueprint) {
    return createInitialEquipment(blueprint, world.idGenerator.next('equipment'));
}
export function instantiateItemFromBlueprint(world: FactoryWorld, blueprint: ItemBlueprint, countOverride?: number) {
    if (countOverride !== undefined && (!Number.isSafeInteger(countOverride) || countOverride < 1)) {
        throw new Error('物品数量必须为正整数');
    }
    return createInitialItem({ ...blueprint, count: countOverride ?? blueprint.count }, world.idGenerator.next('item'));
}

interface SpawnOverrides {
    x: number;
    y: number;
    name?: string;
    teamId?: string;
    controller?: Unit['controller'];
    hpCurrent?: number;
}

export function instantiateUnitFromBlueprint(world: FactoryWorld, blueprint: UnitBlueprint, overrides: SpawnOverrides) {
    const team = overrides.teamId ?? blueprint.defaultTeamId;
    if (!team) throw new Error('召唤需要指定阵营');
    const id = world.idGenerator.next('unit');
    const unit = buildUnit(world, blueprint, { id, x: overrides.x, y: overrides.y }, () => undefined);
    const hp = overrides.hpCurrent ?? blueprint.hp.max;
    if (!Number.isSafeInteger(hp) || hp < 1 || hp > blueprint.hp.max) throw new Error('召唤 HP 超出范围');
    unit.resources.HP!.current = hp;
    unit.name = overrides.name ?? blueprint.name;
    unit.teamId = team;
    const defaultController = blueprint.defaultController ?? 'agent';
    unit.controller = overrides.controller ?? defaultController;
    unit.initialBlueprintKey = blueprint.blueprintKey;
    if (blueprint.portraitUrl?.trim()) unit.portraitUrl = blueprint.portraitUrl;
    for (const buff of unit.buffInstance) buff.sourceId = 'form:' + blueprint.blueprintKey;
    return unit;
}

interface TransformOptions {
    hpMode?: 'keep_ratio' | 'keep_value' | 'reset_full';
    keepPortrait?: boolean;
    keepBuffs?: boolean;
    keepInventory?: boolean;
    name?: string;
}

// 仅替换形态数据，保留战场身份以及本轮已花掉的资源额度。
export function applyTransformFromBlueprint(world: FactoryWorld, unit: Unit, blueprint: UnitBlueprint, options: TransformOptions) {
    const form = buildUnit(world, blueprint, { id: unit.id, ...unit.gridPosition }, () => undefined);
    const hp = unit.resources.HP!;
    const next = form.resources.HP!;
    next.current = next.max;
    if (options.hpMode === 'keep_value') next.current = Math.min(hp.current, next.max);
    if ((options.hpMode ?? 'keep_ratio') === 'keep_ratio') {
        const scaled = hp.current > 0 ? Math.max(1, Math.round(next.max * hp.current / hp.max)) : 0;
        next.current = Math.min(next.max, scaled);
    }
    for (const key of ['ACTION', 'BONUS_ACTION', 'REACTION', 'MOVE']) {
        const old = unit.resources[key];
        const resource = form.resources[key];
        if (old && resource) resource.current = Math.max(0, resource.max - (old.max - old.current));
    }
    for (const buff of form.buffInstance) buff.sourceId = 'form:' + blueprint.blueprintKey;
    const retained = options.keepBuffs === false ? [] : unit.buffInstance.filter(buff => !buff.sourceId?.startsWith('form:'));
    unit.buffInstance = [...retained, ...form.buffInstance];
    if (options.keepInventory === false) {
        unit.items = form.items;
        unit.equipments = form.equipments;
    }
    unit.name = options.name ?? form.name;
    unit.level = form.level;
    unit.stats = form.stats;
    unit.resources = form.resources;
    unit.skills = form.skills;
    if (blueprint.blueprintKey === unit.initialBlueprintKey) delete unit.transformed;
    else unit.transformed = true;
    const key = blueprint.portraitKey?.trim();
    const url = blueprint.portraitUrl?.trim();
    if (!options.keepPortrait && (key || url)) {
        if (key) unit.portraitKey = key;
        else delete unit.portraitKey;
        if (url) unit.portraitUrl = url;
        else delete unit.portraitUrl;
    }
}
