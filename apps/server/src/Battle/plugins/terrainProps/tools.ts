import { arr, compile, obj, oneOf, opt, type Schema } from '@earendil-works/pi-schema';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { jsonResult, findUnit } from '../../../Agent/tools/toolHelpers.js';
import type { World } from '../../World/World.js';
import { findFastestPath } from '../../World/pathfinding.js';
import { cellKey, checkedCells, checkHp, setTerrain, spawnProp, terrainState } from './state.js';
import { cellSchema, entityFields, propFields, text, type SurfaceEffect } from './types.js';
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
    const terrain = tool('set_terrain', '永久设置这些格子的基底地形', obj({
        terrainId: oneOf(Object.keys(state.terrains)), cells,
    }), args => {
        const positions = checkedCells(world, args.cells);
        setTerrain(state, positions, args.terrainId);
        return { terrainId: args.terrainId, cells: positions };
    });

    const surface = tool('set_surface_effect', '新增地表，或按 surfaceId 更新覆盖格和属性', obj({
        ...entityFields, type: opt(oneOf(Object.keys(state.surfacePresets))), surfaceId: opt(text), cells,
    }), args => {
        const { surfaceId, type, cells, effect, specialRules, ...fields } = args;
        const previous = state.surfaceEffects.find(entry => entry.id === surfaceId);
        if (surfaceId && !previous) throw new Error('地表不存在：' + surfaceId);
        const surfaceType = type ?? previous?.type;
        if (!surfaceType) throw new Error('新增地表需要 type');
        const preset = state.surfacePresets[surfaceType]!;
        const positions = checkedCells(world, cells);
        const updated: SurfaceEffect = previous ?? {
            id: world.idGenerator.next('surface'), type: surfaceType, cells: positions,
            name: preset.name, description: preset.rules, visual: structuredClone(preset.visual),
            remainingRounds: null, effect: new Map(), specialRules: new Map(),
        };
        if (updated.type !== surfaceType) {
            updated.type = surfaceType;
            updated.name = preset.name;
            updated.description = preset.rules;
            updated.visual = structuredClone(preset.visual);
        }
        const { visual, ...overrides } = fields;
        Object.assign(updated, overrides);
        updated.cells = positions;
        if (visual) updated.visual = { ...updated.visual, ...structuredClone(visual) };
        if (effect) updated.effect = new Map(Object.entries(effect));
        if (specialRules) updated.specialRules = new Map(Object.entries(specialRules));
        if (!previous) state.surfaceEffects.push(updated);
        return serializeEntity(updated);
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
        ...propFields, presetKey: opt(oneOf(Object.keys(state.propPresets))), positions: cells,
    }), ({ positions, ...seed }) => {
        return checkedCells(world, positions).map(gridPosition => serializeEntity(spawnProp(world, state, { ...seed, gridPosition })));
    });

    const update = tool('update_prop', '修改物件位置、耐久、持续时间、阻挡或规则', obj({
        propId: text, gridPosition: opt(cellSchema), hp: propFields.hp, blocksMovement: propFields.blocksMovement,
        remainingRounds: entityFields.remainingRounds, effect: entityFields.effect, specialRules: entityFields.specialRules,
    }), ({ propId, gridPosition, effect, specialRules, ...fields }) => {
        const prop = state.props.find(entry => entry.id === propId);
        if (!prop) throw new Error('物件不存在：' + propId);
        checkHp(fields.hp);
        if (gridPosition) prop.gridPosition = checkedCells(world, [gridPosition])[0]!;
        Object.assign(prop, structuredClone(fields));
        if (effect) prop.effect = new Map(Object.entries(effect));
        if (specialRules) prop.specialRules = new Map(Object.entries(specialRules));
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
        { tool: terrain, activityLabel: '设置地形' }, { tool: surface, activityLabel: '设置地表' },
        { tool: erase, activityLabel: '擦除地表' }, { tool: spawn, activityLabel: '生成物件' },
        { tool: update, activityLabel: '更新物件' }, { tool: remove, activityLabel: '移除物件' },
    ].map(entry => ({ ...entry, isActionEffect: true }));
}
