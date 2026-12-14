import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createForgeBlueprintsTool } from '../../Battle/dynamicEntities/index.js';
import { createPreviewMovePathTool } from '../../Battle/terrain/index.js';
import type { World } from '../../Battle/World/World.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { createQueryTools } from './queryTools.js';
import { RollDiceTool } from './RollDiceTool.js';
import { assertUniqueToolNames } from './toolHelpers.js';

export function createBattleTools(world: World): AgentTool[] {
    const operations = new ExecuteOperationsTool(world);
    const tools: AgentTool[] = [
        ...createQueryTools(world),
        operations,
        new RollDiceTool(),
        createPreviewMovePathTool(world),
        createForgeBlueprintsTool(world, world.forgeOptions),
    ];
    // 世界查询、玩家计划与玩家提问工具由 Agent 与会话分别挂载，也共享工具名。
    assertUniqueToolNames([
        'get_world_state', 'declare_player_actions', 'ask_player', ...tools.map(tool => tool.name),
        ...operations.operationToolNames,
    ]);
    return tools;
}
