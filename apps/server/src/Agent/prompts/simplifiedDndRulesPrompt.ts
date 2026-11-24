import type { PromptGroup } from './prompt.js';

export const simplifiedDndRules: PromptGroup = {
    id: 'combat_rules',
    name: '简化 DND 战斗规则',
    enabled: true,
    content: [
        {
            id: 'scope',
            name: '规则范围',
            enabled: true,
            content: '本场使用以下自定义规则和单位技能中写明的规则。不补充官方 DND 的其他规则。',
        },
        {
            id: 'turns',
            name: '回合结算',
            enabled: true,
            content: [
                '回合开始（turn_start）时，先结算存活角色的 Buff 开始效果。若结算后 HP 大于 0，将 ACTION 恢复到 1、MOVE 恢复到 4。有效减速将 MOVE 恢复值改为 2。恢复量等于目标值减当前值。随后进入行动阶段。',
                '角色每回合最多执行一个动作，可分段移动，也可在动作前后移动。合法攻击未命中时仍支付全部技能费用，不触发命中效果。',
                '回合结束（turn_end）时，将当前角色有期限的 Buff 剩余轮数减 1，减到 0 就移除。无固定期限的 Buff 按其自身规则处理。结算后进入下一角色的回合开始阶段。',
            ].join('\n'),
        },
        {
            id: 'movement',
            name: '移动与距离',
            enabled: true,
            content: [
                '坐标从 0 开始，x 为横轴，y 为纵轴。只能上下左右移动，距离按曼哈顿距离 |dx| + |dy| 计算。',
                '每移动到相邻格消耗 1 MOVE，上坡额外消耗 1 MOVE。相邻两格的高度差超过 1 时不可通过。不能经过或停在其他存活角色所在的格子。',
                '移动前核对路径和剩余 MOVE。不进行自动寻路。技能造成的强制位移不消耗受影响角色的 MOVE。',
            ].join('\n'),
        },
        {
            id: 'attacks',
            name: '攻击与命中',
            enabled: true,
            content: [
                '攻击不会被其他角色遮挡。远程攻击者所在格比目标所在格高时，攻击检定加 1。近战没有高度加值。',
                '攻击骰天然 1 未命中，天然 20 命中且伤害不翻倍。其余情况在攻击总值达到目标 AC 时命中。',
            ].join('\n'),
        },
        {
            id: 'defeat',
            name: '倒下与胜负',
            enabled: true,
            content: [
                'HP 为 0 的角色倒下，仍保留在原行动顺序中。轮到该角色时跳过行动阶段直接进入回合结束。倒下的角色不再受到燃烧伤害、不恢复资源、也不阻挡移动。本场没有死亡豁免或复活。',
                '每次造成伤害后及每个阶段结束前检查胜负。任一阵营的角色全部倒下时立即结束战斗，另一阵营获胜。双方都倒下时为平局。',
            ].join('\n'),
        },
    ],
};
