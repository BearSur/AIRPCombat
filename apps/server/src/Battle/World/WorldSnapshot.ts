import type { IdCounters } from '../IdGenerator.js';
import type { BattleState } from '../BattleState.js';
import type { Unit } from '../Unit/Unit.js';
import type { Resource } from '../Unit/Resource.js';
import type { Skill } from '../Unit/skill.js';
import type { Item } from '../Unit/item.js';
import type { Equipment } from '../Unit/equipment.js';
import type { BuffInstance } from '../Unit/BuffInstance.js';
import type { BattleMap } from './BattleMap.js';
import type { Grid } from './Grid.js';
import type { World } from './World.js';

// 恢复一部分战斗数据的同步操作，不执行游戏规则。
type RestoreAction = () => void;

// 当前具有规则 Map 的四种战斗实体。
type RuleEntity = Skill | Item | Equipment | BuffInstance;

// 保存数组成员及其状态，恢复时保留原数组和被移除成员的引用。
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

// 保存规则条目，恢复时保留 Map 实例及条目顺序。
function captureRules(rules: Map<string, string>): RestoreAction {
    const savedEntries = Array.from(rules.entries());
    return () => {
        rules.clear();
        for (const [key, value] of savedEntries) {
            rules.set(key, value);
        }
    };
}

// 实体的其余字段均为标量；两个 Map 单独保存，避免浅拷贝共享可变数据。
function captureRuleEntity(entity: RuleEntity): RestoreAction {
    const savedFields = { ...entity };
    const restoreEffect = captureRules(entity.effect);
    const restoreSpecialRules = captureRules(entity.specialRules);
    return () => {
        Object.assign(entity, savedFields);
        restoreEffect();
        restoreSpecialRules();
    };
}

// 保存资源字典和每项资源，恢复新增、删除、替换及数值修改。
function captureResources(resources: Record<string, Resource>): RestoreAction {
    const originalResourceEntries = Object.entries(resources);
    const savedResourceValues = originalResourceEntries.map(([, resource]) => ({ ...resource }));
    return () => {
        for (const resourceKey of Object.keys(resources)) {
            delete resources[resourceKey];
        }
        for (let index = 0; index < originalResourceEntries.length; index += 1) {
            const [resourceKey, resource] = originalResourceEntries[index]!;
            // description 是可选字段，不能让快照后新增的描述残留。
            delete resource.description;
            Object.assign(resource, savedResourceValues[index]);
            resources[resourceKey] = resource;
        }
    };
}

// 保存单位的标量和各可变集合，恢复时重新连接快照时的原对象。
function captureUnit(unit: Unit): RestoreAction {
    const savedFields = { ...unit };
    const savedGridPosition = { ...unit.gridPosition };
    const restoreResources = captureResources(unit.resources);
    const restoreSkills = captureArray(unit.skills, captureRuleEntity);
    const restoreItems = captureArray(unit.items, captureRuleEntity);
    const restoreEquipments = captureArray(unit.equipments, captureRuleEntity);
    const restoreBuffs = captureArray(unit.buffInstance, captureRuleEntity);
    return () => {
        Object.assign(unit, savedFields);
        Object.assign(unit.gridPosition, savedGridPosition);
        restoreResources();
        restoreSkills();
        restoreItems();
        restoreEquipments();
        restoreBuffs();
    };
}

// 保存格子高度，恢复时保留 Grid 实例。
function captureGrid(grid: Grid): RestoreAction {
    const savedHeight = grid.height;
    return () => {
        grid.height = savedHeight;
    };
}

// 保存地图尺寸、行、格子及其高度。
function captureMap(map: BattleMap): RestoreAction {
    const savedFields = { ...map };
    const restoreGrids = captureArray(map.grids, row => captureArray(row, captureGrid));
    return () => {
        Object.assign(map, savedFields);
        restoreGrids();
    };
}

// 保存流程字段和行动顺序，恢复时保留 BattleState 与原顺序数组。
function captureBattleState(state: BattleState): RestoreAction {
    const savedFields = { ...state };
    const savedTurnOrder = state.turnOrder.slice();
    return () => {
        Object.assign(state, savedFields);
        state.turnOrder.length = 0;
        state.turnOrder.push(...savedTurnOrder);
    };
}

// 绑定单个世界的内存快照；保留原对象引用，不用于 JSON 存档或跨世界加载。
export class WorldSnapshot {
    // 快照所属世界，恢复时始终操作同一个实例。
    readonly #world: World;
    // 快照时的完整 ID 计数，与之后生成的新 ID 隔离。
    readonly #idCounters: IdCounters;
    // 恢复各部分数据并重新连接世界的原始成员。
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
        this.#restoreData = () => {
            world.units = originalUnits;
            world.battleMap = originalBattleMap;
            world.battleState = originalBattleState;
            restoreUnits();
            restoreBattleMap();
            restoreBattleState();
        };
    }

    // 同步原地恢复所有战斗数据和 ID 计数；同一快照可以重复恢复。
    restore(): void {
        this.#world.idGenerator.restore(this.#idCounters);
        this.#restoreData();
    }
}
