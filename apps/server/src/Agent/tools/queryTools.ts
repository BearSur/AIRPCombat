import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import type { World } from '../../Battle/World/World.js';
import { MapRegionTool } from './MapRegionTool.js';
import { QueryAreaTargetsTool } from './queryAreaTargetsTool.js';
import { findUnit, jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';
import { isOpposingUnit, publicUnitView } from './observerVisibility.js';

// 可按组读取的数据；基础身份与位置始终返回。
const sections = ['stats', 'resources', 'skills', 'buffInstance', 'items', 'equipments'] as const;

export function battleSummary(world: World, viewerTeamId?: string) {
    const flow = new BattleFlow(world);
    const mapDimensions = {
        width: world.battleMap.width,
        height: world.battleMap.height,
    };
    const unitSummaries = [];
    for (const unit of world.units) {
        if (isOpposingUnit(unit, viewerTeamId)) {
            unitSummaries.push(publicUnitView(unit));
            continue;
        }
        const buffSummaries = [];
        for (const buff of unit.buffInstance) {
            const buffSummary = {
                id: buff.id,
                name: buff.name,
                remainingRounds: buff.remainingRounds,
            };
            buffSummaries.push(buffSummary);
        }
        const unitSummary = {
            id: unit.id,
            name: unit.name,
            teamId: unit.teamId,
            gridPosition: unit.gridPosition,
            resources: unit.resources,
            buffs: buffSummaries,
        };
        unitSummaries.push(unitSummary);
    }
    const { delayedUnitIds, turnDiagonalSteps: _diagonals, ...state } = world.battleState;
    const summary = {
        ...state,
        ...(delayedUnitIds?.length ? { delayedUnitIds } : {}),
        currentUnitId: flow.currentUnitId,
        map: mapDimensions,
        units: unitSummaries,
    };
    return summary;
}

class BattleStateTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World, private readonly viewerTeamId?: string) {
        this.world = world;
        this.name = 'get_battle_state';
        this.label = '读取战斗摘要';
        this.description = '读取当前阶段、轮数、行动顺序、行动单位、地图尺寸及全体单位的身份、资源、位置和 Buff 摘要；详细规则通过 get_units 查询。';
        const parameterProperties = {};

        this.parameters = {
            type: 'object',
            properties: parameterProperties,
            additionalProperties: false,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        readObject(params, []);
        const summary = battleSummary(this.world, this.viewerTeamId);
        const result = jsonResult(summary);
        return result;
    }
}

class UnitsTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World, private readonly viewerTeamId?: string) {
        this.world = world;
        this.name = 'get_units';
        this.label = '查询角色';
        this.description = '按 ids 或精确名称 name 查询角色，二者同时提供时取交集；不提供则查询全部。重名返回全部匹配，修改时使用 ID。sections 省略时返回全部详情，可按固定分组缩减；地图局部高度用 get_map_region。';
        const parameterProperties = {
            ids: {
                type: 'array',
                minItems: 1,
                uniqueItems: true,
                items: stringParameter,
                description: '角色 ID 列表',
            },
            name: {
                ...stringParameter,
                description: '精确匹配角色名称',
            },
            sections: {
                type: 'array',
                uniqueItems: true,
                items: {
                    type: 'string',
                    enum: sections,
                },
                description: '可选详情分组，空数组只返回身份和位置',
            },
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['ids', 'name', 'sections']);
        let unitIds: string[] | undefined;
        if (input.ids !== undefined) {
            unitIds = readStrings(input.ids, 'ids');
        }
        let name: string | undefined;
        if (input.name !== undefined) {
            name = readString(input.name, 'name');
        }
        let selectedSections: readonly (typeof sections)[number][] = sections;
        if (input.sections !== undefined) {
            if (!Array.isArray(input.sections) || input.sections.some(section => !sections.includes(section))) {
                throw new Error('sections 包含不支持的分组');
            }
            selectedSections = input.sections;
        }
        // 指定 ID 拼错时明确报错；名称无匹配则返回空列表。
        if (unitIds !== undefined) {
            for (const id of unitIds) {
                findUnit(this.world, id);
            }
        }
        const matchingUnitDetails: Record<string, unknown>[] = [];
        for (const unit of this.world.units) {
            if (unitIds !== undefined && !unitIds.includes(unit.id)) {
                continue;
            }
            if (name !== undefined && unit.name !== name) {
                continue;
            }
            const details = isOpposingUnit(unit, this.viewerTeamId) ? publicUnitView(unit) : this.unitDetails(unit, selectedSections);
            matchingUnitDetails.push(details);
        }
        const result = jsonResult({ units: matchingUnitDetails });
        return result;
    }

    private unitDetails(unit: Unit, selectedSections: readonly (typeof sections)[number][]): Record<string, unknown> {
        const details: Record<string, unknown> = {
            id: unit.id,
            name: unit.name,
            teamId: unit.teamId,
            gridPosition: unit.gridPosition,
        };
        for (const section of selectedSections) {
            details[section] = unit[section];
        }
        return details;
    }
}

export function createQueryTools(world: World, viewerTeamId?: string): AgentTool[] {
    const tools: AgentTool[] = [
        new BattleStateTool(world, viewerTeamId),
        new UnitsTool(world, viewerTeamId),
        new MapRegionTool(world),
        new QueryAreaTargetsTool(world, viewerTeamId),
    ];
    return tools;
}
