import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';

export function createGetWorldStateTool(world: World): AgentTool {
    return {
        name: 'get_world_state',
        label: '读取世界状态',
        description: '读取当前地图尺寸，以及所有单位的 ID、名称、属性、坐标、技能、普通物品和所有装备（含效果、特殊规则及装备穿戴状态）。',

        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },

        async execute() {
            const text = JSON.stringify(world);

            // 执行结果也是对象：content 给模型看，details 留给程序使用。
            return {
                content: [
                    {
                        type: 'text',
                        text: text,
                    },
                ],
                details: {},
            };
        },
    };
}
