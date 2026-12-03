import type { World } from '../../World/World.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';
import { pluginId, type MapProp, type MapPropSeed, type SurfaceEffect, type TerrainPropsState } from './types.js';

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

export function setTerrain(state: TerrainPropsState, cells: GridCoord2D[], terrainId: string) {
    if (!state.terrains[terrainId]) throw new Error('未知地形：' + terrainId);
    for (const cell of cells) {
        if (terrainId === 'normal') state.terrainByCell.delete(cellKey(cell));
        else state.terrainByCell.set(cellKey(cell), terrainId);
    }
}

export function spawnProp(world: World, state: TerrainPropsState, seed: MapPropSeed): MapProp {
    const { presetKey, gridPosition, effect, specialRules, ...fields } = seed;
    const preset = presetKey === undefined ? undefined : state.propPresets[presetKey];
    if (presetKey && !preset) throw new Error('未知物件预设：' + presetKey);
    if (!preset && !fields.name) throw new Error('自定义物件需要 name');
    const { rules = '', id: _presetId, ...defaults } = preset ?? {};
    const prop = {
        name: '物件', category: 'obstacle', pushable: false, blocksMovement: false, description: rules, remainingRounds: null,
        ...structuredClone(defaults), ...structuredClone(fields), presetKey,
        visual: structuredClone({ ...preset?.visual, ...fields.visual }), gridPosition: checkedCells(world, [gridPosition])[0]!,
        effect: new Map(Object.entries(effect ?? {})), specialRules: new Map(Object.entries(specialRules ?? {})),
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
    terrains?: Array<GridCoord2D & { terrain: string }>; props?: MapPropSeed[];
}) {
    const state = terrainState(world);
    if (!state) return;
    for (const cell of seeds.terrains ?? []) setTerrain(state, checkedCells(world, [cell]), cell.terrain);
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

// MOD 外观可带嵌套 JSON。保留原引用，恢复数组长度及每个已有字段。
function captureVisual(value: object): () => void {
    const restoreFields = captureFields(value);
    const children = Object.values(value).filter(child => child !== null && typeof child === 'object');
    const restoreChildren = children.map(captureVisual);
    const length = Array.isArray(value) ? value.length : undefined;
    return () => {
        restoreFields();
        if (Array.isArray(value) && length !== undefined) value.length = length;
        for (const restore of restoreChildren) restore();
    };
}

function captureEntity(entity: MapProp | SurfaceEffect) {
    const restores = [captureFields(entity), captureMap(entity.effect), captureMap(entity.specialRules), captureVisual(entity.visual)];
    if ('cells' in entity) restores.push(captureArray(entity.cells, captureFields));
    else {
        restores.push(captureFields(entity.gridPosition));
        if (entity.hp) restores.push(captureFields(entity.hp));
        if (entity.tags) restores.push(captureArray(entity.tags));
    }
    return () => { for (const restore of restores) restore(); };
}

export function captureSnapshot(state: TerrainPropsState) {
    const restores = [captureFields(state), captureMap(state.terrainByCell),
        captureArray(state.departures.removedUnits), captureArray(state.departures.changesLog),
        captureArray(state.props, captureEntity), captureArray(state.surfaceEffects, captureEntity)];
    return () => { for (const restore of restores) restore(); };
}

export function tickDuration(state: TerrainPropsState, matches: (source?: string) => boolean, extras: Record<string, unknown>) {
    function tick(entries: Array<MapProp | SurfaceEffect>, key: string) {
        const expired: string[] = [];
        for (let i = entries.length - 1; i >= 0; i--) {
            const entry = entries[i]!;
            if (!matches(entry.sourceId) || entry.remainingRounds === null || entry.remainingRounds <= 0) continue;
            if (--entry.remainingRounds === 0) {
                expired.push(entry.id);
                entries.splice(i, 1);
            }
        }
        if (expired.length) extras[key] = expired.reverse();
    }
    tick(state.props, 'expiredProps');
    tick(state.surfaceEffects, 'expiredSurfaces');
}
