import { MapRegionTool } from '../Agent/tools/MapRegionTool.js';
import { PreviewMovePathTool } from '../Agent/tools/previewMovePathTool.js';
import { QueryAreaTargetsTool } from '../Agent/tools/queryAreaTargetsTool.js';
import type { AssistProfile } from './types.js';

/** V1 默认基线：不提供任何外部查询工具，测试模型裸读地图状态的空间理解能力。 */
export const noAssistProfile: AssistProfile = {
    id: 'none',
    description: '无工具基线（仅读取战场状态发包，直接空间推演）',
    hasTools: false,
    createTools() {
        return [];
    },
};

/** 现行引擎只读计算工具对照组：复用 preview_move_path / query_area_targets / get_map_region。 */
export const engineToolsAssistProfile: AssistProfile = {
    id: 'engine_tools',
    description: '现行引擎只读空间计算工具组（preview_move_path + query_area_targets + get_map_region）',
    hasTools: true,
    createTools(world, viewerTeamId) {
        return [
            new PreviewMovePathTool(world, viewerTeamId),
            new QueryAreaTargetsTool(world, viewerTeamId),
            new MapRegionTool(world),
        ];
    },
};

const ASSIST_PROFILES: Readonly<Record<string, AssistProfile>> = {
    [noAssistProfile.id]: noAssistProfile,
    [engineToolsAssistProfile.id]: engineToolsAssistProfile,
};

export function listAssistProfiles(): readonly AssistProfile[] {
    return Object.values(ASSIST_PROFILES);
}

export function getAssistProfile(id: string): AssistProfile {
    const profile = Object.hasOwn(ASSIST_PROFILES, id) ? ASSIST_PROFILES[id] : undefined;
    if (!profile) {
        throw new Error(`未知辅助工具组：${id}（可选：${Object.keys(ASSIST_PROFILES).join(', ')}）`);
    }
    return profile;
}
