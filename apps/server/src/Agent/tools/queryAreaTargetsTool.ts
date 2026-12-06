import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { collectAreaTerrainFacts } from '../../Battle/plugins/terrainProps/areaQuery.js';
import { areaOrigins, areaShapes, isDirectionalTargeting } from '../../Battle/Unit/targeting.js';
import type { ActionTargeting } from '../../Battle/Unit/targeting.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import type { BattleMap } from '../../Battle/World/BattleMap.js';
import { findUnitsInArea, getAreaCoveredCells, getCellHeight, gridDistance3D121 } from '../../Battle/World/radiusHelper.js';
import type { GridCoord3D } from '../../Battle/World/radiusHelper.js';
import type { SpatialWorld } from '../../Battle/World/radiusHelper.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';
import { injuryStatus, isOpposingUnit } from './observerVisibility.js';

type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;

const maxTargets = 4;
const targetingModes = ['area', 'self'] as const;
const positiveNumber = { type: 'number', exclusiveMinimum: 0 };
const cellParameter = {
    type: 'object',
    additionalProperties: false,
    required: ['x', 'y'],
    properties: {
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
    },
};

function readChoice<T extends string>(value: unknown, choices: readonly T[], field: string): T {
    const choice = choices.find(option => option === value);
    if (choice === undefined) {
        throw new Error(`${field} 必须是 ${choices.join('、')} 之一`);
    }
    return choice;
}

function readNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${field} 必须是有限数值`);
    }
    return value;
}

function readOptionalPositiveNumber(value: unknown, field: string): number | undefined {
    if (value === undefined) return undefined;
    const number = readNumber(value, field);
    if (number <= 0) throw new Error(`${field} 必须大于 0`);
    return number;
}

// 校验直接传入的范围规则。自身范围沿用棋盘的圆形和环形规则。
function readTargeting(value: unknown): AreaTargeting {
    const input = readObject(value, ['mode', 'radius', 'shape', 'innerRadius', 'width', 'angleDegrees', 'origin']);
    const mode = readChoice(input.mode, targetingModes, 'targeting.mode');
    const radius = readNumber(input.radius, 'targeting.radius');
    if (radius < 0) throw new Error('targeting.radius 不能小于 0');
    const shape = input.shape === undefined ? undefined : readChoice(input.shape, areaShapes, 'targeting.shape');
    const innerRadius = readOptionalPositiveNumber(input.innerRadius, 'targeting.innerRadius');
    const width = readOptionalPositiveNumber(input.width, 'targeting.width');
    const angleDegrees = readOptionalPositiveNumber(input.angleDegrees, 'targeting.angleDegrees');
    if (angleDegrees !== undefined && angleDegrees > 360) {
        throw new Error('targeting.angleDegrees 不能超过 360');
    }
    const origin = input.origin === undefined ? undefined : readChoice(input.origin, areaOrigins, 'targeting.origin');
    const range = { radius, innerRadius, width, angleDegrees, origin };
    if (mode === 'self') {
        if (shape !== undefined && shape !== 'circle' && shape !== 'ring') {
            throw new Error('自身范围的 targeting.shape 必须是 circle 或 ring');
        }
        return { mode, shape, ...range };
    }
    return { mode, shape, ...range };
}

// 指定技能或物品时，以角色拥有的条目为准。
function resolveTargeting(actor: Unit, input: Record<string, unknown>): AreaTargeting {
    const { skillId, itemId, targeting } = input;
    if (skillId !== undefined && itemId !== undefined) {
        throw new Error('skillId 和 itemId 最多提供一个');
    }
    if (skillId === undefined && itemId === undefined) {
        if (targeting === undefined) throw new Error('请提供 skillId、itemId 或 targeting');
        return readTargeting(targeting);
    }

    const isSkill = skillId !== undefined;
    const id = isSkill ? readString(skillId, 'skillId') : readString(itemId, 'itemId');
    const kind = isSkill ? '技能' : '物品';
    const entries = isSkill ? actor.skills : actor.items;
    const matchingEntries = entries.filter(entry => entry.id === id);
    if (matchingEntries.length !== 1) throw new Error(`${kind} ID 不存在或不唯一：${actor.id}/${id}`);

    const selected = matchingEntries[0]!.targeting;
    if (selected?.mode !== 'area' && !(selected?.mode === 'self' && selected.radius !== undefined)) {
        throw new Error(`${kind} ${id} 没有范围效果，无需调用范围查询`);
    }
    if (targeting !== undefined) readTargeting(targeting);
    return selected;
}

// 读取地图内的一格，并加入棋盘地面高度。
function readCell(map: BattleMap, value: unknown, field: string): GridCoord3D {
    const { x, y } = readObject(value, ['x', 'y']);
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
        throw new Error(`${field} 的 x 和 y 必须是整数`);
    }
    if (x < 0 || x >= map.width || y < 0 || y >= map.height) {
        throw new Error(`${field} 超出地图边界`);
    }
    return { x, y, height: getCellHeight(map, x, y) };
}

// 计算单个候选的施法距离与命中名单。方向格无效时只标记当前候选。
function queryCandidate(world: World, units: SpatialWorld['units'], actor: Unit, origin: GridCoord3D, target: GridCoord3D, targeting: AreaTargeting, viewerTeamId?: string) {
    const distance3D = gridDistance3D121(origin, target);
    if (isDirectionalTargeting(targeting) && distance3D === 0) {
        return { target, distance3D, error: '方向型范围技能不能选择施法起点所在格，请指定方向格' };
    }

    const coveredCells = getAreaCoveredCells(world.battleMap, origin, target, targeting);
    const { coveredProps, coveredSurfaces } = collectAreaTerrainFacts(world, coveredCells, viewerTeamId === undefined);
    let allyCount = 0;
    let enemyCount = 0;
    const coveredUnits = [];
    for (const { unit, distance, height } of findUnitsInArea({ battleMap: world.battleMap, units }, origin, target, targeting, { coveredCells })) {
        let relation: 'self' | 'ally' | 'enemy' = 'self';
        if (unit.id !== actor.id) {
            relation = unit.teamId === actor.teamId ? 'ally' : 'enemy';
            if (relation === 'ally') allyCount += 1;
            else enemyCount += 1;
        }
        const { x, y } = unit.gridPosition;
        const { current, max } = unit.resources.HP!;
        coveredUnits.push({
            id: unit.id,
            name: unit.name,
            teamId: unit.teamId,
            relation,
            position: { x, y, height },
            ...(isOpposingUnit(unit, viewerTeamId) ? { injuryStatus: injuryStatus(unit) } : { hp: { current, max } }),
            distance3D: distance,
        });
    }
    return { target, distance3D, coveredUnits, enemyCount, allyCount,
        ...(coveredProps.length && { coveredProps }), ...(coveredSurfaces.length && { coveredSurfaces }),
    };
}

export class QueryAreaTargetsTool implements AgentTool {
    public name = 'query_area_targets';
    public label = '查询范围目标';
    public description = '按 3D 1-2-1 几何规则批量查询范围技能或物品在 1～4 个候选落点或方向格的射程距离与覆盖的存活单位、场景物件与地表。只读，不修改状态，可与 roll_dice 同轮调用。';
    public parameters = {
        type: 'object',
        additionalProperties: false,
        required: ['actorId'],
        properties: {
            actorId: { ...stringParameter, description: '施法者 ID' },
            skillId: { ...stringParameter, description: '施法者拥有的技能 ID，与 itemId 最多提供一个' },
            itemId: { ...stringParameter, description: '施法者拥有的物品 ID，与 skillId 最多提供一个' },
            targeting: {
                type: 'object',
                additionalProperties: false,
                required: ['mode', 'radius'],
                description: '未指定技能或物品时必填。自身范围只支持圆形或环形。',
                properties: {
                    mode: { type: 'string', enum: targetingModes },
                    radius: { type: 'number', minimum: 0 },
                    shape: { type: 'string', enum: areaShapes },
                    innerRadius: positiveNumber,
                    width: positiveNumber,
                    angleDegrees: { ...positiveNumber, maximum: 360 },
                    origin: { type: 'string', enum: areaOrigins },
                },
            },
            from: { ...cellParameter, description: '预演施法者移动后的施法格，默认使用当前格' },
            targets: {
                type: 'array',
                minItems: 1,
                maxItems: maxTargets,
                items: cellParameter,
                description: '候选落点或方向格。area 必填，self 省略时使用施法起点',
            },
        },
    };

    constructor(private readonly world: World, private readonly viewerTeamId?: string) {}

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['actorId', 'skillId', 'itemId', 'targeting', 'from', 'targets']);
        const actorId = readString(input.actorId, 'actorId');
        const actor = findUnit(this.world, actorId);
        if (isOpposingUnit(actor, this.viewerTeamId) && (input.skillId !== undefined || input.itemId !== undefined)) {
            throw new Error('仅可查询己方单位的技能或物品');
        }
        const targeting = resolveTargeting(actor, input);
        const map = this.world.battleMap;
        const origin = readCell(map, input.from === undefined ? actor.gridPosition : input.from, 'from');
        let targets = [origin];
        if (input.targets !== undefined) {
            if (!Array.isArray(input.targets) || input.targets.length < 1 || input.targets.length > maxTargets) {
                throw new Error(`targets 必须是包含 1～${maxTargets} 个候选格的数组`);
            }
            targets = Array.from(input.targets, (cell, index) => readCell(map, cell, `targets[${index}]`));
        } else if (targeting.mode === 'area') {
            throw new Error('area 范围查询必须提供 targets');
        }

        // 预演只替换查询用的施法者位置，沿用原有命中筛选和排序。
        let units: SpatialWorld['units'] = this.world.units;
        if (origin.x !== actor.gridPosition.x || origin.y !== actor.gridPosition.y) {
            const movedActor = { ...actor, gridPosition: { x: origin.x, y: origin.y } };
            units = this.world.units.map(unit => unit === actor ? movedActor : unit);
        }
        const results = targets.map(target => queryCandidate(this.world, units, actor, origin, target, targeting, this.viewerTeamId));
        return jsonResult({ actorId, origin, targeting, results });
    }
}
