import type { PromptGroup } from '../buildAgentPrompt.js';

export const battleStepPromptGroups: readonly PromptGroup[] = [
    {
        id: 'battle_step',
        name: '当前战斗步骤',
        enabled: true,
        content: [
            {
                id: 'step_rules',
                name: '结算要求',
                enabled: true,
                content: `按回合顺序处理本步及后续自动结算，直到需要玩家决策或战斗结束。需掷骰时先批量投出可预知的骰组；阶段切换放各自 operation 末尾。`,
            },
            {
                id: 'player_input',
                name: '玩家输入',
                enabled: true,
                content: `以下是玩家的战棋操作指令。按指令执行，未要求结束回合时不擅自结束；若按规则无法执行，直接说明失败原因并停止。`,
            },
            {
                id: 'preparing',
                name: '开始战斗',
                enabled: true,
                content: `若尚未获取战场详情，先调用一次 get_world_state；随后按场景顺序开始战斗，并自动推进至首个需要玩家决策的回合或战斗结束。`,
            },
            {
                id: 'turn_start',
                name: '回合开始',
                enabled: true,
                content: `若尚未获取战场详情，先调用一次 get_world_state。先结算当前角色回合开始效果，再推进到 acting；NPC 继续完成回合，存活玩家停在 acting，倒下角色跳过。`,
            },
            {
                id: 'acting',
                name: '自主行动',
                enabled: true,
                content: `当前角色无需玩家输入（NPC 或已开启 AI 托管的角色）；倒下则跳过，否则按阵营立场自主完成本回合行动并继续后续自动结算。`,
            },
            {
                id: 'turn_end',
                name: '回合结束',
                enabled: true,
                content: `先完成当前角色回合结束效果与 Buff 轮数扣减，再继续后续自动结算。`,
            },
        ],
    },
];
