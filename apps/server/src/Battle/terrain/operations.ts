import { findUnit, type World } from '../World/World.js';
import type { GridCoord2D } from '../World/radiusHelper.js';
import { findFastestPath } from '../World/pathfinding.js';
import { cellKey, checkedCells, checkHp, createSurface, spawnProp } from './state.js';
import type { MapPropSeed, SurfaceSeed } from './types.js';

interface PathRequest {
    unitId: string;
    from?: GridCoord2D;
    targets: GridCoord2D[];
}

export function previewMovePaths(world: World, args: PathRequest) {
    const unit = findUnit(world, args.unitId);
    if (args.from) checkedCells(world, [args.from]);
    checkedCells(world, args.targets);
    return args.targets.map(target => ({ target, ...findFastestPath(world, unit, target, args.from) }));
}

type SurfaceChange = Partial<SurfaceSeed> & { surfaceId?: string; cells: GridCoord2D[] };

// 无 ID 时新增，有 ID 时只覆盖明确传入的字段。
export function setSurfaceEffect(world: World, args: SurfaceChange) {
    const state = world.terrain;
    const { surfaceId, cells, effect, specialRules, hiddenRules, ...fields } = args;
    const previous = state.surfaceEffects.find(entry => entry.id === surfaceId);
    if (surfaceId && !previous) throw new Error('地表不存在：' + surfaceId);
    if (!previous) {
        if (!fields.name) throw new Error('新增地表需要 name');
        const created = createSurface(world, { ...fields, name: fields.name, cells, effect, specialRules, hiddenRules });
        state.surfaceEffects.push(created);
        return created;
    }
    const positions = checkedCells(world, cells);
    const { visual, ...overrides } = fields;
    Object.assign(previous, overrides);
    previous.cells = positions;
    if (visual) previous.visual = { ...previous.visual, ...structuredClone(visual) };
    if (effect) previous.effect = new Map(Object.entries(effect));
    if (specialRules) previous.specialRules = new Map(Object.entries(specialRules));
    if (hiddenRules) previous.hiddenRules = new Map(Object.entries(hiddenRules));
    return previous;
}

interface SurfaceRemoval {
    surfaceId?: string;
    cells?: GridCoord2D[];
}

export function removeSurfaceEffect(world: World, args: SurfaceRemoval) {
    const state = world.terrain;
    if (!args.surfaceId && !args.cells) throw new Error('需要 surfaceId 或 cells');
    if (args.surfaceId && !state.surfaceEffects.some(entry => entry.id === args.surfaceId)) throw new Error('地表不存在');
    const keys = args.cells && new Set(checkedCells(world, args.cells).map(cellKey));
    const changed: string[] = [];
    for (const entry of [...state.surfaceEffects]) {
        if (args.surfaceId && entry.id !== args.surfaceId) continue;
        const kept = keys ? entry.cells.filter(cell => !keys.has(cellKey(cell))) : [];
        if (kept.length === entry.cells.length) continue;
        changed.push(entry.id);
        if (kept.length) entry.cells = kept;
        else state.surfaceEffects.splice(state.surfaceEffects.indexOf(entry), 1);
    }
    return { changed };
}

type PropPlacement = Omit<MapPropSeed, 'gridPosition'> & { positions: GridCoord2D[] };

export function spawnProps(world: World, { positions, ...seed }: PropPlacement) {
    const cells = checkedCells(world, positions);
    const props = [];
    for (const gridPosition of cells) {
        const prop = spawnProp(world, world.terrain, { ...seed, gridPosition });
        props.push(prop);
    }
    return props;
}

type PropChange = Partial<MapPropSeed> & { propId: string };

export function updateProp(world: World, args: PropChange) {
    const { propId, gridPosition, visual, effect, specialRules, hiddenRules, ...fields } = args;
    const prop = world.terrain.props.find(entry => entry.id === propId);
    if (!prop) throw new Error('物件不存在：' + propId);
    checkHp(fields.hp);
    if (gridPosition) prop.gridPosition = checkedCells(world, [gridPosition])[0]!;
    if (visual) prop.visual = { ...prop.visual, ...visual };
    Object.assign(prop, structuredClone(fields));
    if (effect) prop.effect = new Map(Object.entries(effect));
    if (specialRules) prop.specialRules = new Map(Object.entries(specialRules));
    if (hiddenRules) prop.hiddenRules = new Map(Object.entries(hiddenRules));
    return prop;
}

export function removeProps(world: World, { propId, groupId }: { propId?: string; groupId?: string }) {
    const state = world.terrain;
    if (Boolean(propId) === Boolean(groupId)) throw new Error('必须指定 propId 或 groupId 其中之一');
    const removed = state.props.filter(prop => propId ? prop.id === propId : prop.groupId === groupId);
    if (!removed.length) throw new Error('没有匹配的物件');
    for (const prop of removed) state.props.splice(state.props.indexOf(prop), 1);
    return { removed: removed.map(prop => prop.id) };
}
