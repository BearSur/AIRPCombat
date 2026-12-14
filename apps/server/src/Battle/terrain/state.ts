import type { World } from '../World/World.js';
import type { GridCoord2D } from '../World/radiusHelper.js';
import type { MapProp, MapPropSeed, StepHazard, StepRuleContribution, SurfaceEffect, SurfaceSeed, TerrainExpiry, TerrainState } from './types.js';

export function createTerrainState(): TerrainState {
    return { surfaceEffects: [], props: [] };
}

export function describeProp(prop: MapProp): string {
    const { x, y } = prop.gridPosition;
    const hp = prop.hp ? `HP ${prop.hp.current}/${prop.hp.max}` : '无耐久值';
    const rules = [prop.description, ...prop.effect.values(), ...prop.specialRules.values()];
    if (prop.blocksMovement) rules.push('阻挡移动');
    if (prop.blocksLineOfSight) rules.push('阻挡视线');
    if (prop.hazardLabel) rules.push(prop.hazardLabel);
    return `${prop.name}（${prop.id}，位置 (${x}, ${y})，${hp}）。${rules.filter(Boolean).join('，')}`;
}

export function evaluateTerrainMoveStep(state: TerrainState, to: GridCoord2D): StepRuleContribution {
    const hazards: StepHazard[] = [];
    let blocked = false;
    let extraMoveCost = 0;
    for (const surface of state.surfaceEffects) {
        if (!surface.cells.some(cell => cell.x === to.x && cell.y === to.y)) continue;
        if (surface.passable === false) blocked = true;
        extraMoveCost += surface.extraMoveCost ?? 0;
        if (!surface.fromMap || surface.hazardLabel || surface.extraMoveCost) {
            hazards.push({ kind: 'surface', label: surface.hazardLabel ?? surface.name, detail: surface.description });
        }
    }
    for (const prop of state.props) {
        if (prop.gridPosition.x !== to.x || prop.gridPosition.y !== to.y) continue;
        if (prop.blocksMovement) blocked = true;
        else hazards.push({ kind: 'prop', label: prop.hazardLabel ?? prop.name, detail: describeProp(prop) });
    }
    return { blocked, extraMoveCost, hazards };
}

export function cellKey({ x, y }: GridCoord2D) { return x + ',' + y; }

export function checkedCells(world: World, cells: GridCoord2D[]) {
    const result = new Map<string, GridCoord2D>();
    for (const { x, y } of cells) {
        if (!world.battleMap.grids[y]?.[x]) throw new Error(`坐标 (${x}, ${y}) 超出地图范围`);
        result.set(cellKey({ x, y }), { x, y });
    }
    return [...result.values()];
}

export function createSurface(world: World, seed: Pick<SurfaceSeed, 'name' | 'cells'> & Partial<SurfaceSeed>): SurfaceEffect {
    const { cells, visual, effect, specialRules, hiddenRules, ...fields } = seed;
    const positions = checkedCells(world, cells);
    return {
        description: '', remainingRounds: null, ...fields, cells: positions, id: world.idGenerator.next('surface'),
        visual: { color: '#e08b3b', opacity: 0.45, ...visual },
        effect: new Map(Object.entries(effect ?? {})),
        specialRules: new Map(Object.entries(specialRules ?? {})),
        hiddenRules: new Map(Object.entries(hiddenRules ?? {})),
    };
}

export function spawnProp(world: World, state: TerrainState, seed: MapPropSeed): MapProp {
    const { gridPosition, effect, specialRules, hiddenRules, ...fields } = seed;
    const prop = {
        category: 'obstacle', pushable: false, blocksMovement: false, description: '', remainingRounds: null,
        visual: {}, ...structuredClone(fields), gridPosition: checkedCells(world, [gridPosition])[0]!,
        effect: new Map(Object.entries(effect ?? {})),
        specialRules: new Map(Object.entries(specialRules ?? {})),
        hiddenRules: new Map(Object.entries(hiddenRules ?? {})),
    };
    checkHp(prop.hp);
    const instance = { ...prop, id: world.idGenerator.next('prop') };
    state.props.push(instance);
    return instance;
}

export function checkHp(hp: MapProp['hp']) {
    if (hp && hp.current > hp.max) throw new Error('物件当前 HP 超出上限');
}

export function loadMapSeeds(world: World, seeds: {
    surfaces?: SurfaceSeed[]; props?: MapPropSeed[];
}) {
    const state = world.terrain;
    for (const seed of seeds.surfaces ?? []) state.surfaceEffects.push({ ...createSurface(world, seed), fromMap: true });
    for (const seed of seeds.props ?? []) spawnProp(world, state, seed);
}

function captureMap(map: Map<string, string>) {
    const entries = [...map];
    return () => {
        map.clear();
        for (const [key, value] of entries) map.set(key, value);
    };
}

function captureFields(target: object) {
    const fields = { ...target };
    return () => {
        for (const key of Object.keys(target)) {
            if (!Object.hasOwn(fields, key)) Reflect.deleteProperty(target, key);
        }
        Object.assign(target, fields);
    };
}

function captureArray<T>(array: T[], capture?: (value: T) => () => void) {
    const members = array.slice();
    const restoreMembers = capture ? members.map(capture) : [];
    return () => {
        array.length = 0;
        for (const restore of restoreMembers) restore();
        for (const member of members) array.push(member);
    };
}

function captureEntity(entity: MapProp | SurfaceEffect) {
    const restores = [
        captureFields(entity),
        captureMap(entity.effect),
        captureMap(entity.specialRules),
        captureMap(entity.hiddenRules),
        captureFields(entity.visual),
    ];
    if ('cells' in entity) restores.push(captureArray(entity.cells, captureFields));
    else {
        restores.push(captureFields(entity.gridPosition));
        if (entity.hp) restores.push(captureFields(entity.hp));
        if (entity.tags) restores.push(captureArray(entity.tags));
    }
    return () => { for (const restore of restores) restore(); };
}

export function captureTerrainSnapshot(state: TerrainState) {
    const restores = [captureFields(state),
        captureArray(state.props, captureEntity), captureArray(state.surfaceEffects, captureEntity)];
    return () => { for (const restore of restores) restore(); };
}

function expirySummary({ id, name, description, hiddenRules }: MapProp | SurfaceEffect) {
    return {
        id,
        name,
        description,
        ...(hiddenRules.size > 0 && { hiddenRules: Object.fromEntries(hiddenRules) }),
    };
}

export function tickTerrainDuration(state: TerrainState, matches: (source?: string) => boolean, extras: TerrainExpiry) {
    // 逆序删除并保持原数组引用，返回时恢复地图顺序。
    function tick<T extends MapProp | SurfaceEffect>(entries: T[]): T[] {
        const expired: T[] = [];
        for (let index = entries.length - 1; index >= 0; index--) {
            const entry = entries[index]!;
            if (!matches(entry.sourceId) || entry.remainingRounds === null || entry.remainingRounds <= 0) continue;
            entry.remainingRounds--;
            if (entry.remainingRounds === 0) {
                expired.push(entry);
                entries.splice(index, 1);
            }
        }
        return expired.reverse();
    }

    const props = tick(state.props);
    if (props.length) {
        extras.expiredProps = props.map(prop => ({
            ...expirySummary(prop),
            gridPosition: { ...prop.gridPosition },
        }));
    }
    const surfaces = tick(state.surfaceEffects);
    if (surfaces.length) {
        extras.expiredSurfaces = surfaces.map(surface => ({
            ...expirySummary(surface),
            cells: structuredClone(surface.cells),
        }));
    }
}

export function tickTerrainOnTurnStart(world: World, unitId: string, isDelayed: boolean, extras: TerrainExpiry) {
    if (!isDelayed) tickTerrainDuration(world.terrain, source => source === unitId, extras);
}

export function tickTerrainOnRoundEnd(world: World, extras: TerrainExpiry) {
    const living = new Set(world.units.filter(unit => (unit.resources.HP?.current ?? 0) > 0).map(unit => unit.id));
    tickTerrainDuration(world.terrain, source => !source || !living.has(source), extras);
}
