import type { Unit } from '../Unit/Unit.js';
import type { customEncounterSchema } from '../encounters/createCustomEncounter.js';
import { compile, type Static } from '@earendil-works/pi-schema';
import { IdGenerator } from '../IdGenerator.js';
import { buildUnit } from '../encounters/entityFactory.js';
import { instantiateEquipmentFromBlueprint, instantiateItemFromBlueprint, instantiateSkillFromBlueprint } from './blueprints.js';
import { blueprintPoolSchema, type BlueprintPoolInput, type DynamicEntitiesState } from './types.js';

export function createDynamicEntitiesState(): DynamicEntitiesState {
    return { blueprints: { units: new Map(), skills: new Map(), items: new Map(), equipments: new Map() },
        removedUnits: [], changesLog: [], forgeCallCount: 0 };
}
function captureBlueprintMap<T>(pool: Map<string, T>) {
    const saved = structuredClone(pool);
    return () => {
        pool.clear();
        for (const [key, value] of saved) pool.set(key, structuredClone(value));
    };
}

export function captureDynamicEntitiesSnapshot(state: DynamicEntitiesState) {
    const { units, skills, items, equipments } = state.blueprints;
    const restoreBlueprints = [captureBlueprintMap(units), captureBlueprintMap(skills),
        captureBlueprintMap(items), captureBlueprintMap(equipments)];
    const forgeCallCount = state.forgeCallCount;
    const removed = state.removedUnits.slice();
    const log = state.changesLog.slice();
    return () => {
        for (const restore of restoreBlueprints) restore();
        state.forgeCallCount = forgeCallCount;
        state.removedUnits.splice(0, state.removedUnits.length, ...removed);
        state.changesLog.splice(0, state.changesLog.length, ...log);
    };
}

const poolValidator = compile(blueprintPoolSchema);
// 用独立的 ID 生成器检查跨字段约束，整批通过后才允许登记。
export function validateBlueprints(pool: BlueprintPoolInput) {
    if (!poolValidator.check(pool)) throw new Error('蓝图格式无效：' + JSON.stringify(poolValidator.errors(pool)));
    const factory = { idGenerator: new IdGenerator() };
    for (const unit of pool.units ?? []) buildUnit(factory, unit, { id: '', x: 0, y: 0 }, () => undefined);
    for (const skill of pool.skills ?? []) instantiateSkillFromBlueprint(factory, skill);
    for (const equipment of pool.equipments ?? []) instantiateEquipmentFromBlueprint(factory, equipment);
    for (const item of pool.items ?? []) instantiateItemFromBlueprint(factory, item);
}

export function registerBlueprint<T extends { blueprintKey: string }>(pool: Map<string, T>, blueprint: T) {
    let key = blueprint.blueprintKey;
    let suffix = 2;
    while (pool.has(key)) key = blueprint.blueprintKey + '_' + suffix++;
    pool.set(key, { ...structuredClone(blueprint), blueprintKey: key });
    return key;
}

type OpeningUnit = Static<typeof customEncounterSchema>['units'][number];

export function seedBlueprints(state: DynamicEntitiesState, opening: { definition: OpeningUnit; unit: Unit }[],
    seeds?: BlueprintPoolInput, portraits?: ReadonlyMap<string, string>) {
    const pool = state.blueprints;
    for (const { definition, unit } of opening) {
        const { unitKey, teamId, controller, position, initialBuffs, ...form } = definition;
        // 开战时的中毒、祝福等仅属于当时的战况，不能在还原或克隆时重新生成。
        const passives = initialBuffs?.filter(buff => buff.category === 'passive');
        unit.initialBlueprintKey = registerBlueprint(pool.units, {
            ...form,
            initialBuffs: passives,
            blueprintKey: unitKey ?? 'base_' + unit.id,
            defaultTeamId: teamId,
            defaultController: controller,
            portraitUrl: unitKey && portraits?.get(unitKey),
        });
    }
    if (!seeds) return;
    validateBlueprints(seeds);
    for (const unit of seeds.units ?? []) registerBlueprint(pool.units, unit);
    for (const skill of seeds.skills ?? []) registerBlueprint(pool.skills, skill);
    for (const item of seeds.items ?? []) registerBlueprint(pool.items, item);
    for (const equipment of seeds.equipments ?? []) registerBlueprint(pool.equipments, equipment);
}
