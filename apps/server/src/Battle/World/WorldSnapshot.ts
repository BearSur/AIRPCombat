import type { IdCounters } from '../IdGenerator.js';
import type { BattleState } from '../BattleState.js';
import type { Unit } from '../Unit/Unit.js';
import type { Resource } from '../Unit/Resource.js';
import { cloneSkillCostSpec } from '../Unit/skill.js';
import type { Skill } from '../Unit/skill.js';
import type { Item } from '../Unit/item.js';
import type { Equipment } from '../Unit/equipment.js';
import type { BuffInstance } from '../Unit/BuffInstance.js';
import { captureDynamicEntitiesSnapshot } from '../dynamicEntities/state.js';
import { captureTerrainSnapshot } from '../terrain/state.js';
import type { BattleMap } from './BattleMap.js';
import type { Grid } from './Grid.js';
import type { World } from './World.js';

type RestoreAction = () => void;

type RuleEntity = Skill | Item | Equipment | BuffInstance;

function captureArray<T>(array: T[], captureMember: (member: T) => RestoreAction): RestoreAction {
    const originalMembers = array.slice();
    const restoreMembers = originalMembers.map(captureMember);
    return () => {
        for (const restoreMember of restoreMembers) {
            restoreMember();
        }
        array.length = 0;
        for (const member of originalMembers) {
            array.push(member);
        }
    };
}

function captureRules(rules: Map<string, string>): RestoreAction {
    const savedEntries = Array.from(rules.entries());
    return () => {
        rules.clear();
        for (const [key, value] of savedEntries) {
            rules.set(key, value);
        }
    };
}

function captureRuleEntity(entity: RuleEntity): RestoreAction {
    // 技能和物品的 targeting 是冻结的值对象，保存引用即可恢复原配置。
    const savedFields = { ...entity };
    if ('costSpec' in savedFields && savedFields.costSpec !== undefined) {
        savedFields.costSpec = cloneSkillCostSpec(savedFields.costSpec, savedFields.name);
    }
    const restoreEffect = captureRules(entity.effect);
    const restoreSpecialRules = captureRules(entity.specialRules);
    return () => {
        for (const key of Object.keys(entity)) {
            if (!Object.hasOwn(savedFields, key)) Reflect.deleteProperty(entity, key);
        }
        const restoredFields = 'costSpec' in savedFields && savedFields.costSpec !== undefined
            ? { ...savedFields, costSpec: cloneSkillCostSpec(savedFields.costSpec, savedFields.name) }
            : savedFields;
        Object.assign(entity, restoredFields);
        restoreEffect();
        restoreSpecialRules();
    };
}

function captureResources(resources: Record<string, Resource>): RestoreAction {
    const originalResourceEntries = Object.entries(resources);
    const savedResourceValues = originalResourceEntries.map(([, resource]) => ({ ...resource }));
    return () => {
        for (const resourceKey of Object.keys(resources)) {
            delete resources[resourceKey];
        }
        for (let index = 0; index < originalResourceEntries.length; index += 1) {
            const [resourceKey, resource] = originalResourceEntries[index]!;
            delete resource.description;
            Object.assign(resource, savedResourceValues[index]);
            Object.defineProperty(resources, resourceKey, {
                value: resource, writable: true, enumerable: true, configurable: true,
            });
        }
    };
}

function captureUnit(unit: Unit): RestoreAction {
    const savedFields = { ...unit };
    const savedGridPosition = { ...unit.gridPosition };
    const restoreResources = captureResources(unit.resources);
    const restoreSkills = captureArray(unit.skills, captureRuleEntity);
    const restoreItems = captureArray(unit.items, captureRuleEntity);
    const restoreEquipments = captureArray(unit.equipments, captureRuleEntity);
    const restoreBuffs = captureArray(unit.buffInstance, captureRuleEntity);
    return () => {
        for (const key of ['transformed', 'portraitUrl', 'controller', 'level'] as const) {
            if (!Object.hasOwn(savedFields, key)) delete unit[key];
        }
        Object.assign(unit, savedFields);
        Object.assign(unit.gridPosition, savedGridPosition);
        restoreResources();
        restoreSkills();
        restoreItems();
        restoreEquipments();
        restoreBuffs();
    };
}

function captureGrid(grid: Grid): RestoreAction {
    const savedHeight = grid.height;
    return () => {
        grid.height = savedHeight;
    };
}

function captureMap(map: BattleMap): RestoreAction {
    const savedFields = { ...map };
    const restoreGrids = captureArray(map.grids, row => captureArray(row, captureGrid));
    return () => {
        Object.assign(map, savedFields);
        restoreGrids();
    };
}

function captureBattleState(state: BattleState): RestoreAction {
    const savedFields = { ...state };
    const savedTurnOrder = state.turnOrder.slice();
    const diagonals = { ...state.turnDiagonalSteps };
    const savedDelayedUnitIds = state.delayedUnitIds?.slice();
    return () => {
        Object.assign(state, savedFields);
        if (savedFields.turnDiagonalSteps) {
            const counts = savedFields.turnDiagonalSteps;
            for (const key of Object.keys(counts)) delete counts[key];
            Object.assign(counts, diagonals);
        } else {
            delete state.turnDiagonalSteps;
        }
        state.turnOrder.length = 0;
        state.turnOrder.push(...savedTurnOrder);
        if (state.delayedUnitIds && savedDelayedUnitIds) {
            state.delayedUnitIds.length = 0;
            state.delayedUnitIds.push(...savedDelayedUnitIds);
        } else {
            delete state.delayedUnitIds;
        }
    };
}

// 绑定单个世界的内存快照；保留原对象引用，不用于 JSON 存档或跨世界加载。
export class WorldSnapshot {
    readonly #world: World;
    readonly #idCounters: IdCounters;
    readonly #restoreData: RestoreAction;

    // 捕获当前世界；只读取数据，不修改世界或申请 ID。
    constructor(world: World) {
        this.#world = world;
        this.#idCounters = world.idGenerator.toJSON();
        const originalUnits = world.units;
        const originalBattleMap = world.battleMap;
        const originalBattleState = world.battleState;
        const restoreUnits = captureArray(originalUnits, captureUnit);
        const restoreBattleMap = captureMap(originalBattleMap);
        const restoreBattleState = captureBattleState(originalBattleState);
        const restoreTerrain = captureTerrainSnapshot(world.terrain);
        const restoreDynamicEntities = captureDynamicEntitiesSnapshot(world.dynamicEntities);
        this.#restoreData = () => {
            world.units = originalUnits;
            world.battleMap = originalBattleMap;
            world.battleState = originalBattleState;
            restoreUnits();
            restoreBattleMap();
            restoreBattleState();
            restoreTerrain();
            restoreDynamicEntities();
        };
    }

    // 同步原地恢复所有战斗数据和 ID 计数；同一快照可以重复恢复。
    restore(): void {
        this.#world.idGenerator.restore(this.#idCounters);
        this.#restoreData();
    }
}
