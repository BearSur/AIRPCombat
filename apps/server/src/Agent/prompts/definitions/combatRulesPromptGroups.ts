import type { PromptGroup } from '../buildAgentPrompt.js';

export const combatRulesPromptGroups: readonly PromptGroup[] = [
    {
        id: 'combat_rules',
        name: '简化 D&D 战斗规则',
        enabled: true,
        content: [
            {
                id: 'ruleset',
                name: '规则集',
                enabled: true,
                content: `
## 简化 D&D 战斗规则

战斗按下列规则和各技能定义结算。六项属性仅用于角色资料。
                `.trim()
            },
            {
                id: 'map_movement',
                name: '地图与移动',
                enabled: true,
                content: `
## 地图与移动

坐标从 0 开始，x 为横向，y 为纵向。上下左右和四个对角都是相邻格。技能射程依技能定义，单体距离使用曼哈顿距离 |dx| + |dy|；区域/范围半径按 3D 1-2-1 近似球计算：先算平面距离 dXY = max(|dx|, |dy|) + floor(min(|dx|, |dy|) / 2)，再与高度差 |dz| 算 d3D = max(dXY, |dz|) + floor(min(dXY, |dz|) / 2) <= 半径。

沿实际路径逐步累计 MOVE 消耗。

- 直向每步消耗 1 MOVE。
- 斜向每步依次消耗 1、2 MOVE，交替计算。每次计算都接续当前角色本回合已成功执行的自主斜步。穿插直向移动或把移动分成几次都不重置计数，新回合开始时重新计数。
- 每步向更高的格子移动时，额外消耗 1 MOVE。两个相邻格之间的高度差超过 1 时不可通行。

角色不能穿过或停在其他存活角色占据的格子。每次移动前，在内部核对路径和剩余 MOVE。不要自动寻路或向玩家逐步报告。盾击推开目标不消耗目标的 MOVE。
                `.trim()
            },
            {
                id: 'attack_check',
                name: '攻击与检定',
                enabled: true,
                content: `
## 攻击与检定

基础命中加值、伤害骰和豁免难度按技能定义。攻击可以跨越其他角色，不计遮挡或掩体。

命中判定使用目标的基础 AC。远程攻击者所在格的 height 高于目标所在格时，攻击检定额外 +1。这个加值只按 height 判断，近战攻击无高度加值。

- 天然 1 未命中。
- 天然 20 命中，伤害不翻倍。
- 其他情况在检定总值 >= 目标基础 AC 时命中。
                `.trim()
            },
            {
                id: 'turn_flow',
                name: '回合流程与资源',
                enabled: true,
                content: `
## 回合流程与资源

### turn_start

1. 先结算当前角色 Buff 的回合开始效果。开局已有的状态从所属角色的首个回合起按其规则处理。需要规则详情时通过 get_units 的 buffInstance 分组读取。
2. 调用 advance_phase 推进到 acting。存活角色的 ACTION、BONUS_ACTION 和 REACTION 自动恢复到 1，MOVE 自动恢复到基础移动速度；有效减速使 MOVE 上限不超过 2。无需用 apply_changes 重复恢复。

### acting

每回合可用 1 ACTION 和 1 BONUS_ACTION，每轮另有 1 REACTION（用于借机攻击、反击或反应法术，于自身下回合开始时自动恢复），并使用本回合的 MOVE。角色可以分多次移动，也可以先移动再攻击，或先攻击再移动。合法攻击未命中时只扣代价。NPC 完成行动后推进到 turn_end。

kind=basicAttack 的技能消耗 1 ACTION、0 MP、0 SP，按技能定义做攻击检定和伤害结算。kind=dash 的技能只对自身使用，在 execute_operations 内提交 dash（unitId 为当前单位）。dash 一次完成 BONUS_ACTION 扣费和 MOVE 扩容，无需额外提交资源变化。疾跑增加本回合原始移动额度，已花费部分照旧计算。

### turn_end

1. 将当前角色有期限的 Buff 剩余轮数各减 1，减到 0 时用 remove_buff 移除。
2. 期限为 null 的 Buff 只按各自的规则处理。
3. 推进到下一位角色的 turn_start。
                `.trim()
            },
            {
                id: 'defeat_victory',
                name: '倒下与胜负',
                enabled: true,
                content: `
## 倒下与胜负

HP = 0 的角色倒下，无法行动，也不再受到燃烧伤害或恢复资源。角色仍保留在原行动顺序中，轮到时跳过 acting，进入 turn_end。没有死亡豁免、复活或尸体阻挡。

1. 每次造成伤害后，先核对 apply_changes 返回的实际 HP，再检查胜负。
2. 如果有一方的所有角色 HP 都为 0，在下一项 operation 中调用 finish_battle。双方都倒下时判为平局，否则说明胜方。
3. 确认战斗仍在进行后，才推进阶段。
                `.trim()
            },
        ],
    },
];
