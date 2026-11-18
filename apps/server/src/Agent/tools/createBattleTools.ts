import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { ExecuteOperationsTool } from './ExecuteOperationsTool.js';
import { createQueryTools } from './queryTools.js';
import {RollDiceTool} from "./RollDiceTool.js";
// 两种 Agent 写法共用相同的战斗工具，避免注册内容漂移。
export function createBattleTools(world: World): AgentTool[] {
    return [
        ...createQueryTools(world),
        new ExecuteOperationsTool(world),
        new RollDiceTool(),
        // 你的 roll_dice 完成后在这里注册，参见 README.md。
    ];
}
