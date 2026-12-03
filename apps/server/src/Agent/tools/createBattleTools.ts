import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { createQueryTools } from './queryTools.js';
import {RollDiceTool} from "./RollDiceTool.js";
import { assertUniqueToolNames } from '../../Battle/plugins/index.js';

export function createBattleTools(world: World): AgentTool[] {
    const tools = [
        ...createQueryTools(world),
        new ExecuteOperationsTool(world),
        new RollDiceTool(),
        ...world.pluginHost.collectExternalTools(world).map(entry => entry.tool),
    ];
    // 世界查询和玩家计划工具由 Agent 与会话分别挂载，也共享工具名。
    assertUniqueToolNames([
        'get_world_state', 'declare_player_actions', ...tools.map(tool => tool.name),
        ...world.pluginHost.collectOperationTools(world).map(entry => entry.tool.name),
    ]);
    return tools;
}
