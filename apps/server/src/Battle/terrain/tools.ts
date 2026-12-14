import { arr, obj, opt } from '@earendil-works/pi-schema';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createValidatedTool } from '../../Agent/tools/toolHelpers.js';
import type { World } from '../World/World.js';
import { previewMovePaths, setSurfaceEffect, removeSurfaceEffect, spawnProps, updateProp, removeProps } from './operations.js';
import { cellSchema, surfaceFields, propFields, text } from './types.js';
import { serializeEntity } from './worldView.js';

const cells = arr(cellSchema, { minItems: 1 });

export function createPreviewMovePathTool(world: World): AgentTool {
    const parameters = obj({ unitId: text, from: opt(cellSchema), targets: arr(cellSchema, { minItems: 1, maxItems: 4 }) });
    return createValidatedTool('preview_move_path', '预览各目的地的最速路径、MOVE、沿途危险与潜在借机者',
        parameters, args => previewMovePaths(world, args));
}

export function createTerrainOperationTools(world: World): AgentTool[] {
    const surface = createValidatedTool('set_surface_effect', '新增地表，或按 surfaceId 更新覆盖格和属性', obj({
        ...surfaceFields, surfaceId: opt(text), cells,
    }), args => serializeEntity(setSurfaceEffect(world, args)));

    const erase = createValidatedTool('remove_surface_effect', '按 ID 整片移除，或擦除指定格（可限于一片地表）', obj({
        surfaceId: opt(text), cells: opt(cells),
    }), args => removeSurfaceEffect(world, args));

    const spawn = createValidatedTool('spawn_prop', '在各坐标生成物件，可指定共用 groupId', obj({
        ...propFields, name: text, positions: cells,
    }), args => spawnProps(world, args).map(prop => serializeEntity(prop)));

    const update = createValidatedTool('update_prop', '修改物件位置、耐久、持续时间、阻挡或规则', obj({
        ...propFields, propId: text, gridPosition: opt(cellSchema),
    }), args => serializeEntity(updateProp(world, args)));

    const remove = createValidatedTool('remove_prop', '按 propId 移除单个物件，或按 groupId 移除整组', obj({
        propId: opt(text), groupId: opt(text),
    }), args => removeProps(world, args));

    return [surface, erase, spawn, update, remove];
}
