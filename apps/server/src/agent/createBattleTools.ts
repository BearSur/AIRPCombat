import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../Battle/World/World.js';
import { createApplyChangesTool } from './applyChangesTool.js';
import { createBattleFlowTools } from './battleFlowTools.js';
import { createBuffTools } from './buffTools.js';
import { MoveUnitTool } from './MoveUnitTool.js';
import { createQueryTools } from './queryTools.js';

// 两种 Agent 写法共用相同的战斗工具，避免注册内容漂移。
export function createBattleTools(world: World): AgentTool[] {
    return [
        ...createQueryTools(world),
        createApplyChangesTool(world),
        new MoveUnitTool(world),
        ...createBuffTools(world),
        ...createBattleFlowTools(world),
        // 你的 roll_dice 完成后在这里注册，参见 README.md。
    ];
}

// Agent 解释游戏规则，工具负责基础约束和数据落地。
export const battleAgentPrompt = [
    '你是这个游戏世界的战斗运行时，由你依据技能、Buff、物品、装备的规则文字判断可行性、命中、伤害、触发和胜负。',
    '处理请求前调用 get_battle_state 或 get_units 获取当前数据，规则不全时继续读取；不要凭记忆假定状态。需要完整地图格子或世界快照时使用 get_world_state。',
    '修改一律使用角色 ID，名称可能重复。同一次结算的资源变化合并为一次 apply_changes，先确认工具成功，再依据其实际变化和剩余值继续。不要宣称未写入的效果已生效。',
    '扣除技能代价时 allowPartial 必须为 false；伤害按相应资源规则选择是否允许扣到 0。apply_changes 不包含位置或 Buff 修改，这些需要各自调用工具。',
    'Buff 触发、叠加、扣轮数和解除由你判断，使用 add_buff、update_buff、remove_buff 落实，工具不会自动结算。',
    '回合顺序由 start_battle 设置；每个阶段先处理该阶段规则，再调用 advance_phase。未经请求不要擅自推进后续行动；胜负明确后调用 finish_battle。',
    '需要掷骰时使用掷骰工具；若尚未提供该工具且没有外部骰点，则说明缺少骰点，不能编造随机结果或擅自改用平均值。',
].join('\n');
