import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import {
    clampBoundsToMap,
    DEFAULT_MAP_REGION_RADIUS,
    formatHeightRegion,
    MAX_MAP_REGION_CELLS,
    MAX_MAP_REGION_RADIUS,
} from './mapHeightView.js';
import type { MapRegionBounds } from './mapHeightView.js';
import { jsonResult, readObject } from './toolHelpers.js';

function readInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${label} 必须是整数`);
    }
    return value;
}

export class MapRegionTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'get_map_region';
        this.label = '查询地图地形';
        this.description = '查询地图指定区域的紧凑高度表（带 x/y 坐标标尺）。可按中心点加半径（centerX、centerY 与可选 radius）或矩形范围（minX、maxX、minY、maxY）查询；仅当角色移动到 get_world_state 未覆盖的区域时按需调用。';
        this.parameters = {
            type: 'object',
            additionalProperties: false,
            properties: {
                centerX: { type: 'integer', description: '查询中心横坐标（与 centerY 配合使用）' },
                centerY: { type: 'integer', description: '查询中心纵坐标（与 centerX 配合使用）' },
                radius: {
                    type: 'integer',
                    minimum: 0,
                    maximum: MAX_MAP_REGION_RADIUS,
                    description: `中心查询半径（格数，默认 ${DEFAULT_MAP_REGION_RADIUS}，最大 ${MAX_MAP_REGION_RADIUS}）`,
                },
                minX: { type: 'integer', description: '矩形左边界横坐标（与 maxX、minY、maxY 配合使用）' },
                maxX: { type: 'integer', description: '矩形右边界横坐标' },
                minY: { type: 'integer', description: '矩形上边界纵坐标' },
                maxY: { type: 'integer', description: '矩形下边界纵坐标' },
            },
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['centerX', 'centerY', 'radius', 'minX', 'maxX', 'minY', 'maxY']);
        const hasCenterParams = input.centerX !== undefined || input.centerY !== undefined || input.radius !== undefined;
        const hasRectParams = input.minX !== undefined || input.maxX !== undefined || input.minY !== undefined || input.maxY !== undefined;

        if (hasCenterParams && hasRectParams) {
            throw new Error('中心查询（centerX/centerY/radius）与矩形查询（minX/maxX/minY/maxY）不能混用');
        }
        if (!hasCenterParams && !hasRectParams) {
            throw new Error('请提供中心坐标（centerX、centerY）或矩形范围（minX、maxX、minY、maxY）');
        }

        let rawBounds: MapRegionBounds;
        if (hasCenterParams) {
            if (input.centerX === undefined || input.centerY === undefined) {
                throw new Error('中心查询必须同时提供 centerX 和 centerY');
            }
            const centerX = readInteger(input.centerX, 'centerX');
            const centerY = readInteger(input.centerY, 'centerY');
            const radius = input.radius === undefined
                ? DEFAULT_MAP_REGION_RADIUS
                : readInteger(input.radius, 'radius');
            if (radius < 0 || radius > MAX_MAP_REGION_RADIUS) {
                throw new Error(`radius 必须在 0 到 ${MAX_MAP_REGION_RADIUS} 之间`);
            }
            rawBounds = {
                minX: centerX - radius,
                maxX: centerX + radius,
                minY: centerY - radius,
                maxY: centerY + radius,
            };
        } else {
            if (input.minX === undefined || input.maxX === undefined || input.minY === undefined || input.maxY === undefined) {
                throw new Error('矩形查询必须同时提供 minX、maxX、minY、maxY');
            }
            const minX = readInteger(input.minX, 'minX');
            const maxX = readInteger(input.maxX, 'maxX');
            const minY = readInteger(input.minY, 'minY');
            const maxY = readInteger(input.maxY, 'maxY');
            if (minX > maxX || minY > maxY) {
                throw new Error('矩形范围必须满足 minX <= maxX 且 minY <= maxY');
            }
            rawBounds = { minX, maxX, minY, maxY };
        }

        const clampedBounds = clampBoundsToMap(this.world.battleMap, rawBounds);
        if (!clampedBounds) {
            throw new Error(`查询区域超出地图范围（0..${this.world.battleMap.width - 1}, 0..${this.world.battleMap.height - 1}）`);
        }

        const regionCells = (clampedBounds.maxX - clampedBounds.minX + 1) * (clampedBounds.maxY - clampedBounds.minY + 1);
        if (regionCells > MAX_MAP_REGION_CELLS) {
            throw new Error(`单次查询区域过大（${regionCells} 格），最多允许 ${MAX_MAP_REGION_CELLS} 格，请缩小范围`);
        }

        return jsonResult({
            mapWidth: this.world.battleMap.width,
            mapHeight: this.world.battleMap.height,
            region: formatHeightRegion(this.world.battleMap, clampedBounds),
        });
    }
}
