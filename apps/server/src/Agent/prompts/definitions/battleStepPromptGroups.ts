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
                content: `按系统规则顺序处理本步及后续自动结算，直到未获授权的外部输入边界或战斗结束。`,
            },
            {
                id: 'player_input',
                name: '玩家与决策 AI 输入',
                enabled: true,
                content: `以下是玩家的战棋操作指令（或独立决策 AI 提交的操作指令）。严格按指令执行，未要求结束回合时不擅自结束，也不越权替其改主意；若按规则无法执行，直接输出一句简短失败原因并停止，不给替代建议。`,
            },
            {
                id: 'preparing',
                name: '开始战斗',
                enabled: true,
                content: `若尚未获取战场详情，先调用一次 get_world_state；随后按场景顺序开始战斗，并自动推进至首个需要外部输入（手动玩家或独立决策 AI）的回合或战斗结束。`,
            },
            {
                id: 'turn_start',
                name: '回合开始',
                enabled: true,
                content: `若尚未获取战场详情，先调用一次 get_world_state。先结算当前角色回合开始效果，再推进到 acting；需要外部输入且存活的角色（手动玩家或独立决策 AI，即使受强控也交由其确认结束回合）停在 acting 等待指令（若本条指令已获多角色授权则继续）；无需外部输入的角色（普通 NPC 或开启 AI 托管）若已倒下或受强控则在 acting 跳过行动并推进至 turn_end，否则继续完成回合；已倒下的任意角色均跳过行动推进至 turn_end。`,
            },
            {
                id: 'acting',
                name: '自主行动',
                enabled: true,
                content: `当前角色无需外部输入（未被独立决策 AI 接管的普通 NPC 或已开启 AI 托管的玩家角色）；若已倒下或受强控则跳过行动并推进至 turn_end，否则按阵营立场自主完成本回合行动并继续后续自动结算。`,
            },
            {
                id: 'turn_end',
                name: '回合结束',
                enabled: true,
                content: `先完成当前角色回合结束效果与 Buff 轮数扣减，再继续后续自动结算。`,
            },
            {
                id: 'god_override',
                name: '上帝模式改局指令',
                enabled: true,
                content: `本条指令为最高优先级上帝模式改局要求，无条件落实指定的战场修改（如调整 HP/MP/SP/护盾、增删 Buff、复活或移出单位、召唤或锻造单位/技能/装备/物品、变更地形或道具、调整站位或修改胜负状态等），免去常规规则合法性拒单、资源消耗门槛与非必要掷骰检定。若需锻造蓝图池尚不存在的新单位/技能/装备/物品，须先在外部调用 forge_blueprints 取得蓝图键，再于下一轮通过 execute_operations 落盘；完成最终修改时通过 execute_operations（写好 narration 并传 done: true）立即停止，严禁擅自顺手推进后续无关回合或代其他单位行动（除非指令明确要求推进或切换回合），也不要再输出额外说明或状态汇总。`,
            },
        ],
    },
];
