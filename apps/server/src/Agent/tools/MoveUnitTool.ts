import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import type { World } from '../../Battle/World/World.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import { readObject } from './toolHelpers.js';

import { findFastestPath } from '../../Battle/World/pathfinding.js';
import type { GridCoord2D } from '../../Battle/World/radiusHelper.js';

export const MOVE_STYLES = ['walk', 'charge', 'jump', 'fly', 'burrow', 'teleport', 'forced'] as const;
export type MoveStyle = (typeof MOVE_STYLES)[number];

export type MovementRecord = {
    unitId: string;
    from: { x: number; y: number };
    to: { x: number; y: number };
    style: MoveStyle;
    path?: GridCoord2D[];
    afterAction?: boolean;
};

function readMoveStyle(value: unknown): MoveStyle {
    if (value === undefined) return 'walk';
    if (typeof value === 'string' && (MOVE_STYLES as readonly string[]).includes(value)) {
        return value as MoveStyle;
    }
    throw new Error('style 必须是有效的移动表现类型：' + MOVE_STYLES.join(' / '));
}

export class MoveUnitTool implements AgentTool {
    public description: string;
    public label: string;
    public name: string;
    public parameters: object;

    private world: World;

    constructor(world: World) {
        this.world = world;
        this.description = '按单位 ID 将单位移动到目标格子，ID 可通过 get_units 或 get_battle_state 查询。坐标从 0 开始，必须是地图范围内的整数；移动距离、地形、占位及移动消耗由 Agent 判定，此工具只修改位置。';
        this.label = '移动单位';
        this.name = 'move_unit';

        const parameterProperties = {
            unitId: { type: 'string', minLength: 1, description: '要移动的单位 ID，例如 unit_1' },
            x: { type: 'integer', minimum: 0, description: '目标横坐标' },
            y: { type: 'integer', minimum: 0, description: '目标纵坐标' },
            style: {
                type: 'string',
                enum: [...MOVE_STYLES],
                description: '可选移动表现类型。普通走位省略（默认 walk）；冲锋用 charge、跳跃用 jump、飞行用 fly、钻地/潜行用 burrow、闪现/传送用 teleport、击退/拖拽等强制位移用 forced。',
            },
        };

        this.parameters = {
            type: 'object',
            properties: parameterProperties,
            required: ['unitId', 'x', 'y'],
            additionalProperties: false,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult<MovementRecord>> {
        readObject(params, ['unitId', 'x', 'y', 'style']);
        if (typeof params !== 'object' || params === null) {
            throw new Error('移动参数必须是对象');
        }

        if (!('unitId' in params) || typeof params.unitId !== 'string' || params.unitId.length === 0) {
            throw new Error('unitId 必须是非空字符串');
        }
        if (!('x' in params) || typeof params.x !== 'number' || !Number.isInteger(params.x)) {
            throw new Error('x 必须是整数');
        }
        if (!('y' in params) || typeof params.y !== 'number' || !Number.isInteger(params.y)) {
            throw new Error('y 必须是整数');
        }

        const unitId = params.unitId;
        const destinationX = params.x;
        const destinationY = params.y;
        const moveStyle = readMoveStyle('style' in params ? params.style : undefined);


        if (destinationX < 0 || destinationX >= this.world.battleMap.width || destinationY < 0 || destinationY >= this.world.battleMap.height) {
            throw new Error('目标坐标超出地图范围');
        }

        let unit: Unit | undefined = undefined;
        for (const candidate of this.world.units) {
            if (candidate.id === unitId) {
                unit = candidate;
                break;
            }
        }
        if (unit === undefined) {
            throw new Error('找不到单位：' + unitId);
        }

        const originX = unit.gridPosition.x;
        const originY = unit.gridPosition.y;

        const textBlock: TextContent = {
            type: 'text',
            text: unit.name + '（' + unit.id + '）已移动到 (' + destinationX + ', ' + destinationY + ')',
        };
        const content: TextContent[] = [];
        content.push(textBlock);

        const movement: MovementRecord = {
            unitId: unit.id,
            from: { x: originX, y: originY },
            to: { x: destinationX, y: destinationY },
            style: moveStyle,
        };

        if (moveStyle === 'walk' && (originX !== destinationX || originY !== destinationY)) {
            const preview = findFastestPath(this.world, unit, movement.to);
            if (preview.reachable) {
                movement.path = preview.path;
                (this.world.battleState.turnDiagonalSteps ??= {})[unit.id] = preview.endDiagonalSteps;
            }
        }
        unit.gridPosition.x = destinationX;
        unit.gridPosition.y = destinationY;
        this.world.pluginHost.emitUnitMoved({ world: this.world, ...movement });

        const result: AgentToolResult<MovementRecord> = {
            content: content,
            details: movement,
        };
        return result;
    }
}
