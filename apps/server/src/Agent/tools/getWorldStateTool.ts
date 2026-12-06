import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { buildCompactWorldState } from './mapHeightView.js';
import { isOpposingUnit, publicUnitView } from './observerVisibility.js';

function stripHiddenRules(entries: unknown) {
    if (!Array.isArray(entries)) return entries;
    return entries.map(entry => {
        if (!entry || typeof entry !== 'object' || !('hiddenRules' in entry)) return entry;
        const { hiddenRules: _hidden, ...publicEntry } = entry as Record<string, unknown>;
        return publicEntry;
    });
}

function observedWorldState(world: World, viewerTeamId?: string) {
    const state = buildCompactWorldState(world);
    if (viewerTeamId === undefined) return state;
    // 插件可附加含完整实体蓝图或隐藏规则的字段；阵营视图仅保留公共地形扩展。
    return {
        battleState: state.battleState, battleMap: state.battleMap,
        ...('props' in state && { props: stripHiddenRules(state.props) }),
        ...('surfaceEffects' in state && { surfaceEffects: stripHiddenRules(state.surfaceEffects) }),
        units: state.units.map(unit => isOpposingUnit(unit, viewerTeamId) ? publicUnitView(unit) : unit),
    };
}

export function createGetWorldStateTool(world: World, viewerTeamId?: string): AgentTool {
    return {
        name: 'get_world_state',
        label: '读取世界状态',
        description: '读取当前战斗状态、全体单位详情（含脚下高度 groundHeight、属性、资源、坐标、技能、普通物品和装备），以及单位周边的紧凑地形高度表（带 x/y 坐标标尺）；移动到未覆盖区域时再用 get_map_region 查询局部高度。',

        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },

        async execute() {
            const text = JSON.stringify(observedWorldState(world, viewerTeamId));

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
