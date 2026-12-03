import { loadMapSeeds } from '../plugins/terrainProps/index.js';
import type { BattlePlugin } from '../plugins/types.js';
import type { ResolvedModBundle } from '../mods/types.js';
import { arr, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';
import { unitFields, nonnegative, text, iconKeys } from './entitySchemas.js';
import { portraitCatalog } from '../content/portraitCatalog.js';
import { buildUnit } from './entityFactory.js';
import { blueprintPoolSchema } from '../plugins/dynamicEntities/types.js';
import { dynamicState, seedBlueprints } from '../plugins/dynamicEntities/state.js';
import { loadBattleMap, mapCatalog } from '../World/mapCatalog.js';
import { World } from '../World/World.js';
import type { Encounter } from './Encounter.js';

export const encounterOptions = {
    maps: Object.entries(mapCatalog).map(([id, { title, description, width, height }]) => ({
        id, title, description, width, height,
    })),
    portraits: portraitCatalog.map(({ id, name, description, tags }) => ({ id, name, description, tags })),
    iconKeys,
};

const encounterFields = {
    title: text,
    scene: opt(text),
    mapId: oneOf(Object.keys(mapCatalog)),
    units: arr(obj({
        ...unitFields,
        portraitKey: opt(oneOf(portraitCatalog.map(({ id }) => id))),
        unitKey: opt(str({ pattern: '\\S', description: '本次提交中唯一的角色引用键，供状态来源引用。' })),
        teamId: text,
        controller: oneOf(['player', 'agent']),
        position: obj({ x: nonnegative, y: nonnegative }),
    }), { minItems: 2, description: '按行动顺序列出所有参战单位。' }),
};
export const baseEncounterSchema = obj(encounterFields);
export const customEncounterSchema = obj({ ...encounterFields, blueprints: opt(blueprintPoolSchema) });

type CustomEncounter = Static<typeof customEncounterSchema>;
// 调用方先通过开局工具的参数 schema 校验，本函数检查跨字段约束并创建运行时对象。
export function createCustomEncounter(input: CustomEncounter, portraitUrlsByKey?: ReadonlyMap<string, string>,
    plugins?: readonly BattlePlugin[], resolvedMods?: ResolvedModBundle): Encounter {
    const { battleMap, presentation, seeds } = loadBattleMap(input.mapId);
    const world = new World(battleMap, undefined, plugins, resolvedMods);
    loadMapSeeds(world, seeds);
    const playerUnitIds: string[] = [];
    const portraits = new Map<string, string>();
    const portraitUrls = new Map<string, string>();
    const skillIcons = new Map<string, string>();
    const occupiedCells = new Set<string>();
    const livingTeams = new Set<string>();
    const unitIdsByKey = new Map<string, string>();
    const unitsWithIds = input.units.map(definition => {
        const id = world.idGenerator.next('unit');
        if (definition.unitKey !== undefined) {
            if (unitIdsByKey.has(definition.unitKey)) throw new Error(`重复的角色引用键「${definition.unitKey}」`);
            unitIdsByKey.set(definition.unitKey, id);
        }
        return { definition, id };
    });

    for (const { definition, id: unitId } of unitsWithIds) {
        const { x, y } = definition.position;
        const cell = `${x},${y}`;
        if (!battleMap.grids[y]?.[x]) throw new Error(`「${definition.name}」站位 (${cell}) 超出地图范围`);
        const isAlive = (definition.hp.current ?? definition.hp.max) > 0;
        if (isAlive) {
            if (occupiedCells.has(cell)) throw new Error(`站位 (${cell}) 上有多个存活角色`);
            occupiedCells.add(cell);
            livingTeams.add(definition.teamId);
        }

        const unit = buildUnit(world, definition, { id: unitId, x, y }, key => {
            const id = unitIdsByKey.get(key);
            if (!id) throw new Error(`「${definition.name}」的开局状态引用了未知角色「${key}」`);
            return id;
        });
        for (const skill of unit.skills) {
            if (skill.iconKey) skillIcons.set(skill.id, skill.iconKey);
        }
        unit.teamId = definition.teamId;
        if (definition.controller === 'player') playerUnitIds.push(unit.id);
        if (definition.portraitKey) portraits.set(unit.id, definition.portraitKey);
        const portraitUrl = definition.unitKey && portraitUrlsByKey?.get(definition.unitKey);
        if (portraitUrl) portraitUrls.set(unit.id, portraitUrl);
        if (portraitUrl) unit.portraitUrl = portraitUrl;
        world.units.push(unit);
    }

    if (livingTeams.size < 2) throw new Error('至少需要两个有存活角色的阵营');
    if (!world.units.some(unit => playerUnitIds.includes(unit.id) && (unit.resources.HP?.current ?? 0) > 0)) {
        throw new Error('至少需要一个存活的玩家角色');
    }

    const state = dynamicState(world);
    if (state) {
        const opening = unitsWithIds.map(({ definition }, index) => ({ definition, unit: world.units[index]! }));
        seedBlueprints(state, opening, input.blueprints, portraitUrlsByKey);
    }

    return {
        title: input.title, scene: input.scene, world, map: presentation, playerUnitIds,
        turnOrder: world.units.map(unit => unit.id), portraits, portraitUrls, skillIcons,
    };
}
