import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createDynamicEntityOperationTools, createForgeBlueprintsTool } from '../../Battle/dynamicEntities/index.js';
import { createPreviewMovePathTool, createTerrainOperationTools } from '../../Battle/terrain/index.js';
import type { World } from '../../Battle/World/World.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { createQueryTools } from './queryTools.js';
import { RollDiceTool } from './RollDiceTool.js';
import { assertUniqueToolNames } from './toolHelpers.js';

export function createBattleTools(world: World): AgentTool[] {
    const tools: AgentTool[] = [
        ...createQueryTools(world),
        new ExecuteOperationsTool(world),
        new RollDiceTool(),
        createPreviewMovePathTool(world),
        createForgeBlueprintsTool(world, world.forgeOptions),
    ];
    // 世界查询、玩家计划与玩家提问工具由 Agent 与会话分别挂载，也共享工具名。
    assertUniqueToolNames([
        'get_world_state', 'declare_player_actions', 'ask_player', ...tools.map(tool => tool.name),
        ...createTerrainOperationTools(world).map(tool => tool.name),
        ...createDynamicEntityOperationTools(world).map(tool => tool.name),
    ]);
    return tools;
}
