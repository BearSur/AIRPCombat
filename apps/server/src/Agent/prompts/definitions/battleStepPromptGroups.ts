import type { PromptGroup } from '../buildAgentPrompt.js';

export const battleStepPromptGroups: readonly PromptGroup[] = [
    {
        id: 'battle_step',
        name: '当前战斗步骤',
        enabled: true,
        content: [
            {
                id: 'current_turn',
                name: '当前回合',
                enabled: true,
                content: `当前 round={{round}}，phase={{phase}}，currentUnitId={{currentUnitId}}。按回合顺序处理本条指令及后续自动结算，到下一未安排的玩家回合或战斗结束才停。需要掷骰时，先确定行动及各骰组的用途，用一次 roll_dice 调用提交已知的骰组，再根据实际结果提交依赖骰点的操作。阶段切换放在各自 operation 最后。若工具返回失败则说明失败并停止追加工具调用。`,
            },
            {
                id: 'player_input',
                name: '玩家输入',
                enabled: true,
                content: `以下是玩家的聊天消息，不一定是行动指令。普通聊天、询问、假设和讨论只回答，不修改状态或推进回合。行动命令中的未知游戏细节直接自行假设，不追问。明确安排多个角色时，先用 declare_player_actions 登记原文片段，再按回合顺序执行整条连续指令，到没有安排指令的玩家回合才停。仅说结束当前回合不能授权下一角色；未要求结束当前回合时不擅自结束。不要把内部调度信息复述给玩家。\n玩家消息：{{playerInput}}`,
            },
            {
                id: 'preparing',
                name: '开始战斗',
                enabled: true,
                content: `按场景顺序开始战斗，并完成首位玩家的回合开始结算。`,
            },
            {
                id: 'turn_start',
                name: '回合开始',
                enabled: true,
                content: `先结算当前角色回合开始效果和行动资源；NPC 继续行动并完成回合，玩家则在 acting 停下，倒下角色跳过。`,
            },
            {
                id: 'acting',
                name: 'NPC 行动',
                enabled: true,
                content: `当前角色无需玩家输入；倒下则跳过，否则自主完成 NPC 行动，随后继续自动结算。`,
            },
            {
                id: 'turn_end',
                name: '回合结束',
                enabled: true,
                content: `先完成当前角色回合结束效果与 Buff 轮数，再继续后续自动部分。`,
            },
        ],
    },
];
