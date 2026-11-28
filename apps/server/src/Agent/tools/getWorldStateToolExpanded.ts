import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import type { World } from '../../Battle/World/World.js';
import { buildCompactWorldState } from './mapHeightView.js';

class WorldStateTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;

    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'get_world_state';
        this.label = '读取世界状态';
        this.description = '读取当前战斗状态、全体单位详情（含脚下高度 groundHeight、属性、资源、坐标、技能、普通物品和装备），以及单位周边的紧凑地形高度表（带 x/y 坐标标尺）；移动到未覆盖区域时再用 get_map_region 查询局部高度。';

        const parameterProperties: object = {};

        const parameters = {
            type: 'object',
            properties: parameterProperties,
            additionalProperties: false,
        };
        this.parameters = parameters;
    }

    public async execute(_toolCallId: string, _params: unknown): Promise<AgentToolResult> {
        const text: string = JSON.stringify(buildCompactWorldState(this.world));

        const textBlock: TextContent = {
            type: 'text',
            text: text,
        };

        const content: TextContent[] = [];
        content.push(textBlock);

        const result: AgentToolResult = {
            content: content,
            details: {},
        };

        return result;
    }
}

export function createGetWorldStateToolExpanded(world: World): AgentTool {
    const tool = new WorldStateTool(world);
    return tool;
}
