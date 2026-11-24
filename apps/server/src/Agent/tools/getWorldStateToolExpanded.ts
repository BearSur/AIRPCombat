import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import type { World } from '../../Battle/World/World.js';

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
        this.description = '读取当前地图尺寸，以及所有单位的 ID、名称、属性、坐标、技能、普通物品和所有装备（含效果、特殊规则及装备穿戴状态）。';

        const parameterProperties: object = {};

        const parameters = {
            type: 'object',
            properties: parameterProperties,
            additionalProperties: false,
        };
        this.parameters = parameters;
    }

    public async execute(_toolCallId: string, _params: unknown): Promise<AgentToolResult> {
        const text: string = JSON.stringify(this.world);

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
