import type { TerrainExpiry } from '../terrain/types.js';
import { isEvacuationPoint } from '../terrain/types.js';
import { BattleFlow } from '../BattleFlow.js';
import { Skill, basicSkillKinds } from '../Unit/skill.js';
import { findUnit, type World } from '../World/World.js';
import {
    applyTransformFromBlueprint,
    instantiateUnitFromBlueprint,
    instantiateSkillFromBlueprint,
    instantiateEquipmentFromBlueprint,
    instantiateItemFromBlueprint,
    type SpawnOverrides,
    type TransformOptions,
} from './blueprints.js';
import type { DepartureState } from './types.js';

function requireBlueprint<T>(pool: Map<string, T>, key: string): T {
    const blueprint = pool.get(key);
    if (!blueprint) throw new Error('蓝图不存在：' + key);
    return blueprint;
}

const protectedSkills = new Set<string>([...basicSkillKinds, 'focus', 'retreat']);

function record(state: DepartureState, event: string, reason?: string) {
    state.changesLog.push(reason ? event + '：' + reason : event);
}

interface SpawnRequest extends SpawnOverrides {
    blueprintKey: string;
    summonerId?: string;
    reason?: string;
}

export function spawnUnit(world: World, args: SpawnRequest) {
    const state = world.dynamicEntities;
    const { x, y } = args;
    if (world.battleState.phase === 'finished') throw new Error('战斗已结束');
    if (!world.battleMap.grids[y]?.[x]) throw new Error('召唤位置超出地图');
    const occupied = world.units.some(unit =>
        unit.gridPosition.x === x && unit.gridPosition.y === y && unit.resources.HP!.current > 0);
    if (occupied) throw new Error('召唤位置已占用');

    // 显式参数优先，其次继承召唤者，最后由蓝图提供默认值。
    const summoner = args.summonerId ? findUnit(world, args.summonerId) : undefined;
    const blueprint = requireBlueprint(state.blueprints.units, args.blueprintKey);
    const teamId = args.teamId ?? summoner?.teamId;
    const controller = args.controller ?? summoner?.controller;
    const unit = instantiateUnitFromBlueprint(world, blueprint, { ...args, teamId, controller });

    world.units.push(unit);
    if (world.battleState.phase !== 'preparing') {
        new BattleFlow(world).appendUnitToTurnOrder(unit.id);
    }
    record(state, unit.name + ' 入场', args.reason);
    return { unitId: unit.id };
}

interface RemoveRequest {
    unitId: string;
    reason: string;
    reasonKind?: 'evacuated' | 'removed';
}

export function removeUnit(world: World, args: RemoveRequest): { unitId: string } & TerrainExpiry {
    const state = world.dynamicEntities;
    const reasonKind = args.reasonKind ?? 'removed';
    const unit = findUnit(world, args.unitId);
    if (reasonKind === 'evacuated') {
        const onExit = world.terrain.props.some(prop => isEvacuationPoint(prop)
            && prop.gridPosition.x === unit.gridPosition.x && prop.gridPosition.y === unit.gridPosition.y);
        if (!onExit || (unit.resources.HP?.current ?? 0) <= 0) throw new Error('仅可从撤离点撤离存活单位');
    }
    // 末位行动者退场会立刻跨轮，先保存退场轮数，再收集轮末事件。
    const round = world.battleState.round;
    const extras: TerrainExpiry = {};
    world.units.splice(world.units.indexOf(unit), 1);
    if (world.battleState.turnOrder.includes(unit.id)) {
        new BattleFlow(world).removeUnitFromTurnOrder(unit.id, extras);
    }
    state.removedUnits.push({ unit, reasonKind, reason: args.reason, round });
    record(state, unit.name + (reasonKind === 'evacuated' ? ' 成功撤离' : ' 退场'), args.reason);
    return { unitId: unit.id, ...extras };
}

interface TransformRequest extends TransformOptions {
    unitId: string;
    blueprintKey: string;
    reason?: string;
}

export function transformUnit(world: World, args: TransformRequest) {
    const state = world.dynamicEntities;
    const unit = findUnit(world, args.unitId);
    const previousName = unit.name;
    const blueprint = requireBlueprint(state.blueprints.units, args.blueprintKey);
    applyTransformFromBlueprint(world, unit, blueprint, args);
    record(state, previousName + ' 变身为 ' + unit.name, args.reason);
    return { unitId: unit.id };
}

type GrantRequest = { unitId: string; blueprintKey: string; reason?: string } & (
    | { kind: 'skill' }
    | { kind: 'item'; count?: number }
    | { kind: 'equipment'; isEquipped?: boolean }
);

export function grantFromBlueprint(world: World, args: GrantRequest) {
    const state = world.dynamicEntities;
    const pool = state.blueprints;
    const unit = findUnit(world, args.unitId);
    const key = args.blueprintKey;
    let entity;
    switch (args.kind) {
        case 'skill':
            entity = instantiateSkillFromBlueprint(world, requireBlueprint(pool.skills, key));
            unit.skills.push(entity);
            break;
        case 'equipment':
            entity = instantiateEquipmentFromBlueprint(world, requireBlueprint(pool.equipments, key));
            if (args.isEquipped !== undefined) entity.isEquipped = args.isEquipped;
            unit.equipments.push(entity);
            break;
        case 'item':
            entity = instantiateItemFromBlueprint(world, requireBlueprint(pool.items, key), args.count);
            unit.items.push(entity);
            break;
    }
    record(state, unit.name + ' 获得 ' + entity.name, args.reason);
    return { entityId: entity.id };
}

function isBasicAction(skill: Skill): boolean {
    return [skill.kind, skill.definitionId, skill.id].some(key => key !== undefined && protectedSkills.has(key));
}

interface RemoveEntityRequest {
    unitId: string;
    kind: 'skill' | 'item' | 'equipment';
    entityId: string;
    reason?: string;
}

export function removeUnitEntity(world: World, args: RemoveEntityRequest) {
    const state = world.dynamicEntities;
    const unit = findUnit(world, args.unitId);
    const collections = { skill: unit.skills, item: unit.items, equipment: unit.equipments };
    const collection = collections[args.kind];
    const index = collection.findIndex(entity => entity.id === args.entityId);
    const entity = collection[index];
    if (!entity) throw new Error('单位身上没有该实体');
    if (entity instanceof Skill && isBasicAction(entity)) throw new Error('不能移除基础动作');
    collection.splice(index, 1);
    record(state, unit.name + ' 失去 ' + entity.name, args.reason);
    return { entityId: entity.id };
}
