import { loadMapSeeds } from '../plugins/terrainProps/index.js';
import type { BattlePlugin } from '../plugins/types.js';
import type { ResolvedModBundle } from '../mods/types.js';
import { arr, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';
import { unitFields, nonnegative, text, iconKeys } from './entitySchemas.js';
import { portraitCatalog } from '../content/portraitCatalog.js';
import { buildUnit } from './entityFactory.js';
import { blueprintPoolSchema } from '../plugins/dynamicEntities/types.js';
import { dynamicState, seedBlueprints } from '../plugins/dynamicEntities/state.js';
import { loadBattleMap, mapCatalog } from '../World/mapCatalog.js';
import { World } from '../World/World.js';
import type { DecisionAgentProfile, DecisionAgentSpec, Encounter } from './Encounter.js';

export const encounterOptions = {
    maps: Object.entries(mapCatalog).map(([id, { title, description, width, height }]) => ({
        id, title, description, width, height,
    })),
    portraits: portraitCatalog.map(({ id, name, description, tags }) => ({ id, name, description, tags })),
    iconKeys,
};

const MAX_DECISION_AGENTS = 3;
const decisionAgentSchema = obj({
    agentKey: opt(text),
    name: text,
    unitKeys: arr(text, { minItems: 1 }),
    persona: opt(str()),
    battleGoal: opt(str()),
    relationships: opt(arr(str(), { maxItems: 6 })),
    catchphrases: opt(arr(str(), { maxItems: 6 })),
});

const balanceScaleSchema = obj({
    baseHp: int({ minimum: 1, description: '本场常规主力单位的参考血量（锚定场景物件耐久与召唤怪血量）。' }),
    expectedDamage: int({ minimum: 1, description: '本场常规单次有效攻击的期望伤害（锚定轻/常规/重度环境与即兴伤害）。' }),
    baseDC: int({ minimum: 1, description: '本场常规豁免/对抗检定基准 DC。' }),
    note: opt(text),
});

const encounterFields = {
    decisionAgents: opt(arr(decisionAgentSchema, { maxItems: MAX_DECISION_AGENTS })),
    balanceScale: opt(balanceScaleSchema),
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

function resolveDecisionAgents(groups: NonNullable<CustomEncounter['decisionAgents']>, world: World,
    unitIdsByKey: ReadonlyMap<string, string>, playerUnitIds: string[]): DecisionAgentSpec[] {
    if (groups.length > MAX_DECISION_AGENTS) throw new Error('独立决策 AI 最多 3 个');
    const agentIds = new Set<string>();
    const assigned = new Set<string>();
    return groups.map((group, index) => {
        const id = group.agentKey?.trim() ?? `da_${index + 1}`;
        const name = group.name.trim();
        if (!id || !name || !group.unitKeys.length) throw new Error('决策 AI 的标识、名称和单位列表不能为空');
        if (agentIds.has(id)) throw new Error(`重复的决策 AI 标识「${id}」`);
        agentIds.add(id);
        const unitIds = group.unitKeys.map(key => {
            let unitId = unitIdsByKey.get(key);
            if (unitId === undefined) {
                const matches = world.units.filter(unit => unit.name === key);
                if (!matches.length) throw new Error(`决策 AI「${name}」引用未知单位「${key}」`);
                if (matches.length > 1) throw new Error(`单位「${key}」重名，请使用 unitKey`);
                unitId = matches[0]!.id;
            }
            if (playerUnitIds.includes(unitId)) throw new Error(`决策 AI 不可绑定玩家单位「${key}」`);
            if (assigned.has(unitId)) throw new Error(`单位「${key}」重复归属决策 AI`);
            assigned.add(unitId);
            return unitId;
        });
        const profile: DecisionAgentProfile = {};
        for (const field of ['persona', 'battleGoal'] as const) {
            const value = group[field]?.trim();
            if (value) profile[field] = value;
        }
        for (const field of ['relationships', 'catchphrases'] as const) {
            const values = group[field]?.map(value => value.trim()).filter(Boolean).slice(0, 6);
            if (values?.length) profile[field] = values;
        }
        return { id, name, unitIds, ...(Object.keys(profile).length ? { profile } : {}) };
    });
}

// 调用方先通过开局工具的参数 schema 校验，本函数检查跨字段约束并创建运行时对象。
export function createCustomEncounter(input: CustomEncounter, portraitUrlsByKey?: ReadonlyMap<string, string>,
    plugins?: readonly BattlePlugin[], resolvedMods?: ResolvedModBundle): Encounter {
    const { battleMap, presentation, seeds } = loadBattleMap(input.mapId);
    const world = new World(battleMap, undefined, plugins, resolvedMods);
    if (input.balanceScale) world.balanceScale = { ...input.balanceScale };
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

    const decisionAgents = resolveDecisionAgents(input.decisionAgents ?? [], world, unitIdsByKey, playerUnitIds);
    const state = dynamicState(world);
    if (state) {
        const opening = unitsWithIds.map(({ definition }, index) => ({ definition, unit: world.units[index]! }));
        seedBlueprints(state, opening, input.blueprints, portraitUrlsByKey);
    }

    return {
        ...(decisionAgents.length ? { decisionAgents } : {}),
        title: input.title, scene: input.scene, world, map: presentation, playerUnitIds,
        turnOrder: world.units.map(unit => unit.id), portraits, portraitUrls, skillIcons,
    };
}
