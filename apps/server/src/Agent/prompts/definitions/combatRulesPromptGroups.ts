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

战斗按下列基础规则与各角色实际的技能、装备、物品、状态定义结算；具体条目有特例时，以具体条目为准。六项属性仅用于角色资料与对应规则参照。
                `.trim()
            },
            {
                id: 'map_movement',
                name: '地图与移动',
                enabled: true,
                content: `
## 地图与移动

坐标从 0 开始，x 为横向，y 为纵向；上下左右和四个对角均为相邻格。
- 技能射程与区域/范围半径统一按 3D 1-2-1 近似球距离计算：先算平面距离 dXY = max(|dx|, |dy|) + floor(min(|dx|, |dy|) / 2)，再与高度差 |dz| 算 d3D = max(dXY, |dz|) + floor(min(dXY, |dz|) / 2) <= 射程或半径（同高度时 |dz| = 0，直接等于平面 1-2-1 距离，八方向相邻格距离均为 1）。

沿实际路径逐步累计 MOVE 消耗：
- 直向每步消耗 1 MOVE。
- 斜向每步依次消耗 1、2 MOVE 交替计算；接续当前角色本回合已成功执行的自主斜步，穿插直向移动或分次移动均不重置计数，新回合开始时重新计数。
- 每步向更高的格子移动时额外消耗 1 MOVE；相邻两格高度差超过 1 时不可通行。

角色不能穿过或停在其他存活角色占据的格子。每次移动前在内部核对地形高度、路径与剩余 MOVE，不要自动寻路或逐步报告。强制位移（击退、拖拽、传送等）不消耗目标的 MOVE。
                `.trim()
            },
            {
                id: 'attack_check',
                name: '攻击与检定',
                enabled: true,
                content: `
## 攻击与检定

基础命中加值、伤害骰和豁免难度按技能或装备定义。攻击可以跨越其他角色，不计遮挡或掩体。

命中判定对照目标的基础 AC。远程攻击者所在格的 height 高于目标所在格时，攻击检定额外 +1（仅按 height 判断，近战无高度加值）。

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

1. 先结算当前角色 Buff 的回合开始效果（开局已有状态从所属角色首个回合起按其规则处理）。
2. 调用 advance_phase 推进到 acting。存活角色的 ACTION、BONUS_ACTION 和 REACTION 自动恢复到 1，MOVE 自动恢复到基础移动速度（有效减速使 MOVE 上限不超过 2），无需再用 apply_changes 恢复。MP、SP 等消耗资源不会自动恢复，仅按技能、物品或状态规则变化。

### acting

每回合可用 1 ACTION、1 BONUS_ACTION 与本回合 MOVE，每轮另有 1 REACTION。不默认触发借机攻击，仅当技能、装备或状态明确定义反应触发条件时才消耗 REACTION。角色可以分多次移动，也可以先移动再攻击或先攻击再移动；合法攻击未命中时照常扣除代价。NPC 完成行动后推进到 turn_end。

- **普攻与疾跑**：kind=basicAttack 消耗 1 ACTION、0 MP、0 SP，按其定义结算；kind=dash 仅对自身使用，在 execute_operations 内调用 dash（一次完成 BONUS_ACTION 扣费和 MOVE 翻倍，保留已花费部分）。
- **默认行动代价**：条目未写明动作消耗时，主动技能默认消耗 1 ACTION，使用消耗品默认消耗 1 BONUS_ACTION，战斗中穿戴、卸下或切换装备默认消耗 1 ACTION。
- **装备生效**：结算攻击、防御、检定与被动效果时，仅生效 isEquipped=true 的装备，忽略未穿戴的备用装备。

### turn_end

1. 优先按各 Buff 自身规则结算回合结束效果与持续时间。
2. 未写明扣减时机时，将当前角色有期限的 Buff 剩余轮数各减 1，减到 0 时用 remove_buff 移除；本回合 acting 期间刚对自己施加的增益跳过本次 turn_end 的首次扣减。期限为 null 的 Buff 仅按其规则处理。
3. 推进到下一位角色的 turn_start。
                `.trim()
            },
            {
                id: 'defeat_victory',
                name: '倒下与胜负',
                enabled: true,
                content: `
## 倒下与胜负

HP = 0 的角色倒下。默认无死亡豁免，倒下单位不阻挡移动与攻击；除非技能、物品或状态另有说明，倒下后无法行动，也不再触发常规回合开始资源恢复与持续效果。倒下角色保留在原行动顺序中，轮到时跳过 acting 进入 turn_end。

1. 每次造成伤害后，先核对 apply_changes 返回的实际 HP，再检查胜负。
2. 如果有一方的所有角色 HP 都为 0，在下一项 operation 中调用 finish_battle（双方都倒下时判为平局，否则说明胜方）。
3. 确认战斗仍在进行后，才继续推进阶段。
                `.trim()
            },
        ],
    },
];
