import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { createQueryTools } from './queryTools.js';
import {RollDiceTool} from "./RollDiceTool.js";
export function createBattleTools(world: World): AgentTool[] {
    return [
        ...createQueryTools(world),
        new ExecuteOperationsTool(world),
        new RollDiceTool(),
    ];
}
