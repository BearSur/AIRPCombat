import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { createGetWorldStateTool } from './getWorldStateTool.js';
import { PreviewMovePathTool } from './previewMovePathTool.js';
import { createQueryTools } from './queryTools.js';

export function createObserverTools(world: World, { viewerTeamId }: { viewerTeamId?: string } = {}): AgentTool[] {
    return [createGetWorldStateTool(world, viewerTeamId), ...createQueryTools(world, viewerTeamId),
        new PreviewMovePathTool(world, viewerTeamId)];
}
