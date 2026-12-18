import { perceive } from './eqs/perception.js';
import { observedWorldState } from '../Agent/tools/getWorldStateTool.js';
import type { MapRepresentation } from './types.js';

/**
 * V1 基线地图表征：直接复用现行 `get_world_state` 发包格式
 * （`buildCompactWorldState` 高度切片 + `serializeEntity` 地表/物件 + 单位状态）。
 */
export const compactWorldStateRepresentation: MapRepresentation = {
    id: 'compact_world_state',
    description: '现行 get_world_state 紧凑世界状态（带 x/y 标尺高度切片 + 单位/地表/物件列表）',
    render(world, options) {
        return JSON.stringify(observedWorldState(world, options.viewerTeamId, options.padding));
    },
};

export const eqsBriefRepresentation: MapRepresentation = {
    id: 'eqs_brief',
    description: '按当前局面生成的空间摘要，含单位邻近关系、疑似窄口、落差与地表样本',
    render(world, options) {
        return JSON.stringify(perceive(world, options.viewerTeamId));
    },
};

const REPRESENTATIONS: Readonly<Record<string, MapRepresentation>> = {
    [compactWorldStateRepresentation.id]: compactWorldStateRepresentation,
    [eqsBriefRepresentation.id]: eqsBriefRepresentation,
};

export function listMapRepresentations(): readonly MapRepresentation[] {
    return Object.values(REPRESENTATIONS);
}

export function getMapRepresentation(id: string): MapRepresentation {
    const repr = Object.hasOwn(REPRESENTATIONS, id) ? REPRESENTATIONS[id] : undefined;
    if (!repr) {
        throw new Error(`未知地图表征：${id}（可选：${Object.keys(REPRESENTATIONS).join(', ')}）`);
    }
    return repr;
}
