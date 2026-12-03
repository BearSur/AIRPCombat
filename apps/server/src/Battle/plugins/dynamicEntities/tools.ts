import { bool, compile, int, lit, obj, oneOf, opt, union, type Schema } from '@earendil-works/pi-schema';
import { findUnit, jsonResult } from '../../../Agent/tools/toolHelpers.js';
import { isEvacuationPoint } from '../terrainProps/types.js';
import { terrainState } from '../terrainProps/state.js';
import { BattleFlow } from '../../BattleFlow.js';
import { text, nonnegative } from '../../encounters/entitySchemas.js';
import { Skill, basicSkillKinds } from '../../Unit/skill.js';
import type { World } from '../../World/World.js';
import type { PluginOperationTool } from '../types.js';
import { applyTransformFromBlueprint, instantiateUnitFromBlueprint, instantiateSkillFromBlueprint,
    instantiateEquipmentFromBlueprint, instantiateItemFromBlueprint } from './blueprints.js';
import { dynamicState } from './state.js';
import { controllerSchema, type DepartureState, type DynamicEntitiesState } from './types.js';

function operation<T>(name: string, label: string, parameters: Schema<T>, run: (args: T) => unknown): PluginOperationTool {
    const validator = compile(parameters);
    return { activityLabel: label, isActionEffect: true, tool: {
        name, label, description: label, parameters,
        async execute(_, args) {
            if (!validator.check(args)) throw new Error(name + ' 参数无效：' + JSON.stringify(validator.errors(args)));
            return jsonResult(run(args));
        },
    } };
}

function requireBlueprint<T>(pool: Map<string, T>, key: string): T {
    const blueprint = pool.get(key);
    if (!blueprint) throw new Error('蓝图不存在：' + key);
    return blueprint;
}

const positive = int({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const blueprintKey = text;
const unitId = text;
const reason = opt(text);
const spawnSchema = obj({ blueprintKey, x: nonnegative, y: nonnegative, name: opt(text), teamId: opt(text),
    controller: opt(controllerSchema), summonerId: opt(text), hpCurrent: opt(positive), reason });
const transformSchema = obj({ unitId, blueprintKey, name: opt(text), hpMode: opt(oneOf(['keep_ratio', 'keep_value', 'reset_full'])),
    keepPortrait: opt(bool()), keepBuffs: opt(bool()), keepInventory: opt(bool()), reason });
const grantFields = { unitId, blueprintKey, reason };
const grantSchema = union([
    obj({ ...grantFields, kind: lit('skill') }),
    obj({ ...grantFields, kind: lit('item'), count: opt(positive) }),
    obj({ ...grantFields, kind: lit('equipment'), isEquipped: opt(bool()) }),
]);
const protectedSkills = new Set<string>([...basicSkillKinds, 'focus', 'retreat']);

function record(state: DepartureState, event: string, reason?: string) {
    state.changesLog.push(reason ? event + '：' + reason : event);
}

function spawnTool(world: World, state: DynamicEntitiesState) {
    const pool = state.blueprints;
    return operation('spawn_unit', '召唤单位', spawnSchema, args => {
        const { x, y } = args;
        if (world.battleState.phase === 'finished') throw new Error('战斗已结束');
        if (!world.battleMap.grids[y]?.[x]) throw new Error('召唤位置超出地图');
        const occupied = world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y && unit.resources.HP!.current > 0);
        if (occupied) throw new Error('召唤位置已占用');
        const summoner = args.summonerId ? findUnit(world, args.summonerId) : undefined;
        const unit = instantiateUnitFromBlueprint(world, requireBlueprint(pool.units, args.blueprintKey), {
            ...args, teamId: args.teamId ?? summoner?.teamId, controller: args.controller ?? summoner?.controller,
        });
        world.units.push(unit);
        if (world.battleState.phase !== 'preparing') new BattleFlow(world).appendUnitToTurnOrder(unit.id);
        record(state, unit.name + ' 入场', args.reason);
        return { unitId: unit.id };
    });
}

export function removeTool(world: World, state: DepartureState, evacuationOnly = false) {
    return operation('remove_unit', '单位退场', obj({ unitId, reason: text, reasonKind: opt(oneOf(['evacuated', 'removed'])) }), args => {
        const reasonKind = args.reasonKind ?? 'removed';
        if (evacuationOnly && reasonKind !== 'evacuated') throw new Error('此操作仅支持撤离离场');
        const unit = findUnit(world, args.unitId);
        if (reasonKind === 'evacuated') {
            const onExit = terrainState(world)?.props.some(prop => isEvacuationPoint(prop)
                && prop.gridPosition.x === unit.gridPosition.x && prop.gridPosition.y === unit.gridPosition.y);
            if (!onExit || (unit.resources.HP?.current ?? 0) <= 0) throw new Error('仅可从撤离点撤离存活单位');
        }
        world.units.splice(world.units.indexOf(unit), 1);
        if (world.battleState.turnOrder.includes(unit.id)) new BattleFlow(world).removeUnitFromTurnOrder(unit.id);
        state.removedUnits.push({ unit, reasonKind, reason: args.reason, round: world.battleState.round });
        record(state, unit.name + (reasonKind === 'evacuated' ? ' 成功撤离' : ' 退场'), args.reason);
        return { unitId: unit.id };
    });
}

function transformTool(world: World, state: DynamicEntitiesState) {
    const pool = state.blueprints;
    return operation('transform_unit', '切换形态', transformSchema, args => {
        const unit = findUnit(world, args.unitId);
        const previous = unit.name;
        applyTransformFromBlueprint(world, unit, requireBlueprint(pool.units, args.blueprintKey), args);
        record(state, previous + ' 变身为 ' + unit.name, args.reason);
        return { unitId: unit.id };
    });
}

function grantTool(world: World, state: DynamicEntitiesState) {
    const pool = state.blueprints;
    return operation('grant_from_blueprint', '赋予技能或物件', grantSchema, args => {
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
    });
}

function isBasicAction(skill: Skill): boolean {
    return [skill.kind, skill.definitionId, skill.id].some(key => key !== undefined && protectedSkills.has(key));
}

function eraseTool(world: World, state: DynamicEntitiesState) {
    return operation('remove_unit_entity', '移除技能或物件', obj({
        unitId, kind: oneOf(['skill', 'item', 'equipment']), entityId: text, reason,
    }), args => {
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
    });
}

export function operationTools(world: World) {
    const state = dynamicState(world)!;
    return [spawnTool(world, state), removeTool(world, state), transformTool(world, state),
        grantTool(world, state), eraseTool(world, state)];
}
