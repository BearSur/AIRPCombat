import type { World } from '../../World/World.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';
import { pluginId, type MapProp, type MapPropSeed, type SurfaceEffect, type SurfaceSeed, type TerrainPropsState } from './types.js';

export function terrainState(world: World) {
    return world.pluginHost.getState<TerrainPropsState>(world, pluginId);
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

export function spawnProp(world: World, state: TerrainPropsState, seed: MapPropSeed): MapProp {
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
    const state = terrainState(world);
    if (!state) return;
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

export function captureSnapshot(state: TerrainPropsState) {
    const restores = [captureFields(state),
        captureArray(state.departures.removedUnits), captureArray(state.departures.changesLog),
        captureArray(state.props, captureEntity), captureArray(state.surfaceEffects, captureEntity)];
    return () => { for (const restore of restores) restore(); };
}

export function tickDuration(state: TerrainPropsState, matches: (source?: string) => boolean, extras: Record<string, unknown>) {
    function tick(entries: Array<MapProp | SurfaceEffect>, key: string) {
        const expired = [];
        for (let i = entries.length - 1; i >= 0; i--) {
            const entry = entries[i]!;
            if (!matches(entry.sourceId) || entry.remainingRounds === null || entry.remainingRounds <= 0) continue;
            if (--entry.remainingRounds === 0) {
                const { id, name, description } = entry;
                const location = 'cells' in entry ? { cells: structuredClone(entry.cells) } : { gridPosition: { ...entry.gridPosition } };
                const hidden = entry.hiddenRules.size > 0 ? { hiddenRules: Object.fromEntries(entry.hiddenRules) } : {};
                expired.push({ id, name, description, ...location, ...hidden });
                entries.splice(i, 1);
            }
        }
        if (expired.length) extras[key] = expired.reverse();
    }
    tick(state.props, 'expiredProps');
    tick(state.surfaceEffects, 'expiredSurfaces');
}
