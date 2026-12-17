import { BuffInstance } from '../Battle/Unit/BuffInstance.js';
import { Equipment } from '../Battle/Unit/equipment.js';
import { Item } from '../Battle/Unit/item.js';
import { Skill } from '../Battle/Unit/skill.js';
import { Unit } from '../Battle/Unit/Unit.js';
import { BattleMap } from '../Battle/World/BattleMap.js';
import { GridPosition } from '../Battle/World/GridPosition.js';
import { loadBattleMap } from '../Battle/World/mapCatalog.js';
import { findUnit, World } from '../Battle/World/World.js';
import { checkedCells, createSurface, loadMapSeeds, spawnProp } from '../Battle/terrain/state.js';
import type {
    BattleSceneSeed,
    BenchmarkBuffSeed,
    BenchmarkEquipmentSeed,
    BenchmarkItemSeed,
    BenchmarkSkillSeed,
    BenchmarkUnitSeed,
    WorldStateDelta,
} from './types.js';

function toRuleMap(record?: Record<string, string>): Map<string, string> {
    return new Map(Object.entries(record ?? {}));
}

function buildSkill(seed: BenchmarkSkillSeed): Skill {
    return new Skill({
        id: seed.id,
        name: seed.name,
        type: seed.type ?? 'active',
        kind: seed.kind,
        description: seed.description,
        target: seed.target ?? '目标',
        range: seed.range,
        cost: seed.cost ?? '1 ACTION',
        costSpec: seed.costSpec,
        targeting: seed.targeting,
        effect: toRuleMap(seed.effect),
        specialRules: toRuleMap(seed.specialRules),
        cooldownRounds: seed.cooldownRounds,
        remainingCooldown: seed.remainingCooldown,
        maxUses: seed.maxUses,
        remainingUses: seed.remainingUses,
    });
}

function buildEquipment(seed: BenchmarkEquipmentSeed): Equipment {
    return new Equipment({
        id: seed.id,
        name: seed.name,
        type: seed.type,
        slot: seed.slot,
        description: seed.description,
        isEquipped: seed.isEquipped ?? true,
        effect: toRuleMap(seed.effect),
        specialRules: toRuleMap(seed.specialRules),
    });
}

function buildItem(seed: BenchmarkItemSeed): Item {
    return new Item({
        id: seed.id,
        name: seed.name,
        description: seed.description,
        count: seed.count ?? 1,
        targeting: seed.targeting,
        effect: toRuleMap(seed.effect),
        specialRules: toRuleMap(seed.specialRules),
    });
}

function buildBuff(seed: BenchmarkBuffSeed): BuffInstance {
    return new BuffInstance({
        id: seed.id,
        name: seed.name,
        description: seed.description,
        sourceId: seed.sourceId,
        remainingRounds: seed.remainingRounds,
        effect: toRuleMap(seed.effect),
        specialRules: toRuleMap(seed.specialRules),
        stacks: seed.stacks,
        maxStacks: seed.maxStacks,
        category: seed.category,
        sourceType: seed.sourceType,
    });
}

function buildUnit(seed: BenchmarkUnitSeed, battleMap: BattleMap): Unit {
    const { x, y } = seed.gridPosition;
    if (!battleMap.grids[y]?.[x]) {
        throw new Error(`单位 ${seed.id}（${seed.name}）初始坐标 (${x}, ${y}) 超出地图范围`);
    }
    const resources = Object.fromEntries(
        Object.entries(seed.resources).map(([key, value]) => [key, { ...value }]),
    );
    const unit = new Unit({
        id: seed.id,
        name: seed.name,
        controller: seed.controller,
        level: seed.level,
        stats: { ...seed.stats },
        resources,
        gridPosition: new GridPosition(x, y),
        skills: (seed.skills ?? []).map(buildSkill),
        items: (seed.items ?? []).map(buildItem),
        equipments: (seed.equipments ?? []).map(buildEquipment),
        buffInstance: (seed.buffs ?? []).map(buildBuff),
    });
    unit.teamId = seed.teamId;
    return unit;
}

/** 按 BattleSceneSeed 构建与正式战斗引擎完全一致的 World 实例。 */
export function buildBenchmarkWorld(seed: BattleSceneSeed): World {
    let battleMap: BattleMap;
    let catalogSurfaces: BattleSceneSeed['surfaces'];
    let catalogProps: BattleSceneSeed['props'];

    if ('mapId' in seed.map) {
        const loaded = loadBattleMap(seed.map.mapId);
        battleMap = loaded.battleMap;
        if (seed.map.includeCatalogTerrain !== false) {
            catalogSurfaces = loaded.seeds.surfaces;
            catalogProps = loaded.seeds.props;
        }
        for (const cell of seed.map.extraElevations ?? []) {
            const grid = battleMap.grids[cell.y]?.[cell.x];
            if (!grid) {
                throw new Error(`地图 ${seed.map.mapId} 覆盖高度 (${cell.x}, ${cell.y}) 越界`);
            }
            grid.height = cell.height;
        }
    } else {
        battleMap = new BattleMap(seed.map.width, seed.map.height);
        for (const cell of seed.map.elevations ?? []) {
            const grid = battleMap.grids[cell.y]?.[cell.x];
            if (!grid) {
                throw new Error(`自定义地图高度格 (${cell.x}, ${cell.y}) 越界`);
            }
            grid.height = cell.height;
        }
    }

    const world = new World(battleMap);
    if (catalogSurfaces || catalogProps) {
        loadMapSeeds(world, { surfaces: catalogSurfaces, props: catalogProps });
    }
    if (seed.surfaces || seed.props) {
        loadMapSeeds(world, { surfaces: seed.surfaces, props: seed.props });
    }

    const unitIds = new Set<string>();
    const occupiedCells = new Set<string>();
    for (const unitSeed of seed.units) {
        if (unitIds.has(unitSeed.id)) {
            throw new Error(`重复的单位 ID：${unitSeed.id}`);
        }
        unitIds.add(unitSeed.id);
        const unit = buildUnit(unitSeed, battleMap);
        if ((unit.resources.HP?.current ?? 0) > 0) {
            const key = `${unit.gridPosition.x},${unit.gridPosition.y}`;
            if (occupiedCells.has(key)) {
                throw new Error(`多个存活单位重叠在坐标 (${key})`);
            }
            occupiedCells.add(key);
        }
        world.units.push(unit);
    }

    world.battleState = {
        phase: seed.battleState.phase ?? 'acting',
        round: seed.battleState.round,
        turnOrder: [...seed.battleState.turnOrder],
        turnIndex: seed.battleState.turnIndex,
        endReason: null,
        ...(seed.battleState.turnDiagonalSteps
            ? { turnDiagonalSteps: { ...seed.battleState.turnDiagonalSteps } }
            : {}),
    };

    return world;
}

/** 按脚本锚定增量确定性推进世界状态（用于连续多轮测试）。 */
export function applyWorldDelta(world: World, delta: WorldStateDelta): void {
    for (const cell of delta.setElevations ?? []) {
        const grid = world.battleMap.grids[cell.y]?.[cell.x];
        if (!grid) {
            throw new Error(`脚本高度变更 (${cell.x}, ${cell.y}) 超出地图范围`);
        }
        grid.height = cell.height;
    }

    for (const surfaceName of delta.removeSurfaceNames ?? []) {
        const before = world.terrain.surfaceEffects.length;
        world.terrain.surfaceEffects = world.terrain.surfaceEffects.filter(s => s.name !== surfaceName);
        if (world.terrain.surfaceEffects.length === before) {
            throw new Error(`脚本移除地表失败：找不到名为「${surfaceName}」的地表`);
        }
    }

    for (const surfaceSeed of delta.addSurfaces ?? []) {
        world.terrain.surfaceEffects.push(createSurface(world, surfaceSeed));
    }

    for (const propName of delta.removePropNames ?? []) {
        const before = world.terrain.props.length;
        world.terrain.props = world.terrain.props.filter(p => p.name !== propName);
        if (world.terrain.props.length === before) {
            throw new Error(`脚本移除物件失败：找不到名为「${propName}」的物件`);
        }
    }

    for (const moveProp of delta.moveProps ?? []) {
        const prop = world.terrain.props.find(p => p.name === moveProp.propName);
        if (!prop) {
            throw new Error(`脚本移动物件失败：找不到名为「${moveProp.propName}」的物件`);
        }
        const [checked] = checkedCells(world, [moveProp.to]);
        prop.gridPosition = { ...checked! };
    }

    for (const propSeed of delta.spawnProps ?? []) {
        spawnProp(world, world.terrain, propSeed);
    }

    for (const move of delta.moveUnits ?? []) {
        const unit = findUnit(world, move.unitId);
        const [checked] = checkedCells(world, [move.to]);
        unit.gridPosition.x = checked!.x;
        unit.gridPosition.y = checked!.y;
        if (move.resetDiagonalSteps) {
            if (world.battleState.turnDiagonalSteps) {
                delete world.battleState.turnDiagonalSteps[unit.id];
            }
        } else if (move.setDiagonalSteps !== undefined) {
            (world.battleState.turnDiagonalSteps ??= {})[unit.id] = move.setDiagonalSteps;
        }
    }

    for (const patch of delta.patchResources ?? []) {
        const unit = findUnit(world, patch.unitId);
        for (const [resourceKey, value] of Object.entries(patch.values)) {
            const existing = unit.resources[resourceKey];
            if (!existing) {
                unit.resources[resourceKey] = { name: resourceKey, current: value, max: Math.max(value, 1) };
            } else {
                const nextMax = Math.max(existing.max, value);
                existing.max = nextMax;
                existing.current = Math.max(0, value);
            }
        }
    }

    for (const entry of delta.removeBuffNames ?? []) {
        const unit = findUnit(world, entry.unitId);
        unit.buffInstance = unit.buffInstance.filter(b => b.name !== entry.buffName);
    }

    for (const entry of delta.addBuffs ?? []) {
        const unit = findUnit(world, entry.unitId);
        unit.buffInstance.push(buildBuff(entry.buff));
    }

    if (delta.battleStatePatch) {
        if (delta.battleStatePatch.round !== undefined) {
            world.battleState.round = delta.battleStatePatch.round;
        }
        if (delta.battleStatePatch.turnOrder !== undefined) {
            world.battleState.turnOrder = [...delta.battleStatePatch.turnOrder];
        }
        if (delta.battleStatePatch.turnIndex !== undefined) {
            world.battleState.turnIndex = delta.battleStatePatch.turnIndex;
        }
        if (delta.battleStatePatch.turnDiagonalSteps !== undefined) {
            world.battleState.turnDiagonalSteps = { ...delta.battleStatePatch.turnDiagonalSteps };
        }
    }
}
