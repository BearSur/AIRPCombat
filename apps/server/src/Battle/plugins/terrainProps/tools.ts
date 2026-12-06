import { arr, compile, obj, opt, type Schema } from '@earendil-works/pi-schema';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { jsonResult, findUnit } from '../../../Agent/tools/toolHelpers.js';
import type { World } from '../../World/World.js';
import { findFastestPath } from '../../World/pathfinding.js';
import { cellKey, checkedCells, checkHp, createSurface, spawnProp, terrainState } from './state.js';
import { cellSchema, surfaceFields, propFields, text } from './types.js';
import { serializeEntity } from './worldView.js';

const cells = arr(cellSchema, { minItems: 1 });

function tool<T>(name: string, description: string, parameters: Schema<T>, run: (args: T) => unknown): AgentTool {
    const validator = compile(parameters);
    return {
        name, label: description, description, parameters,
        async execute(_, args) {
            if (!validator.check(args)) throw new Error(name + ' 参数无效：' + JSON.stringify(validator.errors(args)));
            return jsonResult(run(args));
        },
    };
}

export function previewTool(world: World) {
    const parameters = obj({ unitId: text, from: opt(cellSchema), targets: arr(cellSchema, { minItems: 1, maxItems: 4 }) });
    return [{
        activityLabel: '规划移动路径',
        tool: tool('preview_move_path', '预览各目的地的最速路径、MOVE、沿途危险与潜在借机者', parameters, args => {
            const unit = findUnit(world, args.unitId);
            if (args.from) checkedCells(world, [args.from]);
            checkedCells(world, args.targets);
            return args.targets.map(target => ({ target, ...findFastestPath(world, unit, target, args.from) }));
        }),
    }];
}

export function operationTools(world: World) {
    const state = terrainState(world)!;
    const surface = tool('set_surface_effect', '新增地表，或按 surfaceId 更新覆盖格和属性', obj({
        ...surfaceFields, surfaceId: opt(text), cells,
    }), args => {
        const { surfaceId, cells, effect, specialRules, hiddenRules, ...fields } = args;
        const previous = state.surfaceEffects.find(entry => entry.id === surfaceId);
        if (surfaceId && !previous) throw new Error('地表不存在：' + surfaceId);
        if (!previous) {
            if (!fields.name) throw new Error('新增地表需要 name');
            const created = createSurface(world, { ...fields, name: fields.name, cells, effect, specialRules, hiddenRules });
            state.surfaceEffects.push(created);
            return serializeEntity(created);
        }
        const positions = checkedCells(world, cells);
        const { visual, ...overrides } = fields;
        Object.assign(previous, overrides);
        previous.cells = positions;
        if (visual) previous.visual = { ...previous.visual, ...structuredClone(visual) };
        if (effect) previous.effect = new Map(Object.entries(effect));
        if (specialRules) previous.specialRules = new Map(Object.entries(specialRules));
        if (hiddenRules) previous.hiddenRules = new Map(Object.entries(hiddenRules));
        return serializeEntity(previous);
    });

    const erase = tool('remove_surface_effect', '按 ID 整片移除，或擦除指定格（可限于一片地表）', obj({
        surfaceId: opt(text), cells: opt(cells),
    }), args => {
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
    });

    const spawn = tool('spawn_prop', '在各坐标生成物件，可指定共用 groupId', obj({
        ...propFields, name: text, positions: cells,
    }), ({ positions, ...seed }) => {
        return checkedCells(world, positions).map(gridPosition => serializeEntity(spawnProp(world, state, { ...seed, gridPosition })));
    });

    const update = tool('update_prop', '修改物件位置、耐久、持续时间、阻挡或规则', obj({
        ...propFields, propId: text, gridPosition: opt(cellSchema),
    }), ({ propId, gridPosition, visual, effect, specialRules, hiddenRules, ...fields }) => {
        const prop = state.props.find(entry => entry.id === propId);
        if (!prop) throw new Error('物件不存在：' + propId);
        checkHp(fields.hp);
        if (gridPosition) prop.gridPosition = checkedCells(world, [gridPosition])[0]!;
        if (visual) prop.visual = { ...prop.visual, ...visual };
        Object.assign(prop, structuredClone(fields));
        if (effect) prop.effect = new Map(Object.entries(effect));
        if (specialRules) prop.specialRules = new Map(Object.entries(specialRules));
        if (hiddenRules) prop.hiddenRules = new Map(Object.entries(hiddenRules));
        return serializeEntity(prop);
    });

    const remove = tool('remove_prop', '按 propId 移除单个物件，或按 groupId 移除整组', obj({
        propId: opt(text), groupId: opt(text),
    }), ({ propId, groupId }) => {
        if (Boolean(propId) === Boolean(groupId)) throw new Error('必须指定 propId 或 groupId 其中之一');
        const removed = state.props.filter(prop => propId ? prop.id === propId : prop.groupId === groupId);
        if (!removed.length) throw new Error('没有匹配的物件');
        for (const prop of removed) state.props.splice(state.props.indexOf(prop), 1);
        return { removed: removed.map(prop => prop.id) };
    });

    return [
        { tool: surface, activityLabel: '设置地表' },
        { tool: erase, activityLabel: '擦除地表' }, { tool: spawn, activityLabel: '生成物件' },
        { tool: update, activityLabel: '更新物件' }, { tool: remove, activityLabel: '移除物件' },
    ].map(entry => ({ ...entry, isActionEffect: true }));
}
