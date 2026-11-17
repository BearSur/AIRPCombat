import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';

// 可按组读取的数据；基础身份与位置始终返回。
const sections = ['resources', 'skills', 'buffInstance', 'items', 'equipments'] as const;

// 组织回合进度和单位摘要，由工具返回前统一转换为 JSON 快照。
export function battleSummary(world: World) {
    return {
        ...world.battleState,
        currentUnitId: new BattleFlow(world).currentUnitId,
        map: { width: world.battleMap.width, height: world.battleMap.height },
        units: world.units.map(unit => ({
            id: unit.id, name: unit.name, teamId: unit.teamId, gridPosition: unit.gridPosition,
            resources: unit.resources,
            buffs: unit.buffInstance.map(buff => ({
                id: buff.id, name: buff.name, remainingRounds: buff.remainingRounds,
            })),
        })),
    };
}

// 创建摘要与角色详情查询工具，不为每个字段单独创建工具。
export function createQueryTools(world: World): AgentTool[] {
    return [
        {
            name: 'get_battle_state',
            label: '读取战斗摘要',
            description: '读取当前阶段、轮数、行动顺序、行动单位、地图尺寸及全体单位的身份、资源、位置和 Buff 摘要；详细规则通过 get_units 查询。',
            parameters: { type: 'object', properties: {}, additionalProperties: false },
            // 摘要只提供当前快照，不推进回合。
            async execute(_id: string, params: unknown) {
                readObject(params, []);
                return jsonResult(battleSummary(world));
            },
        },
        {
            name: 'get_units',
            label: '查询角色',
            description: '按 ids 或精确名称 name 查询角色，二者同时提供时取交集；不提供则查询全部。重名返回全部匹配，修改时使用 ID。sections 省略时返回全部详情，可按固定分组缩减；地图格子详情用 get_world_state。',
            parameters: {
                type: 'object', additionalProperties: false,
                properties: {
                    ids: { type: 'array', minItems: 1, uniqueItems: true, items: stringParameter, description: '角色 ID 列表' },
                    name: { ...stringParameter, description: '精确匹配角色名称' },
                    sections: { type: 'array', uniqueItems: true, items: { type: 'string', enum: sections }, description: '可选详情分组，空数组只返回身份和位置' },
                },
            },
            // 检查筛选参数，按白名单返回角色数据。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['ids', 'name', 'sections']);
                const ids = input.ids === undefined ? undefined : readStrings(input.ids, 'ids');
                const name = input.name === undefined ? undefined : readString(input.name, 'name');
                let selected: readonly (typeof sections)[number][] = sections;
                if (input.sections !== undefined) {
                    if (!Array.isArray(input.sections) || input.sections.some(section => !sections.includes(section))) {
                        throw new Error('sections 包含不支持的分组');
                    }
                    selected = input.sections;
                }
                // 指定 ID 拼错时明确报错；名称无匹配则返回空列表。
                if (ids) for (const id of ids) findUnit(world, id);
                const units = world.units.filter(unit => (!ids || ids.includes(unit.id)) && (name === undefined || unit.name === name));
                return jsonResult({ units: units.map(unit => {
                    const result: Record<string, unknown> = {
                        id: unit.id, name: unit.name, teamId: unit.teamId, gridPosition: unit.gridPosition,
                    };
                    for (const section of selected) result[section] = unit[section];
                    return result;
                }) });
            },
        },
    ];
}
