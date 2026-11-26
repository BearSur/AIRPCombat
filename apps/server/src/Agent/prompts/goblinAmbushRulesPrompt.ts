import type { Encounter } from '../../Battle/encounters/goblinAmbush.js';
import { buildAgentPrompt } from './prompt.js';

export function buildGoblinAmbushRulesPrompt(encounter: Encounter): string {
    const { world, turnOrder } = encounter;
    const armorClasses = world.units.map(unit => `${unit.name}=${unit.stats.armorClass}`).join('，');
    const baseSpeeds = world.units.map(unit => `${unit.name}=${unit.stats.speedCells}`).join('，');
    return buildAgentPrompt([{
        id: 'combat_rules',
        name: '哥布林伏击规则',
        enabled: true,
        content: [
            {
                id: 'setup',
                name: '遭遇设定',
                enabled: true,
                content: `
## 遭遇设定

两位冒险者发现了营地旁高台上的哥布林弓手，哥布林打手从前方迎了上来。玩家指挥冒险者（adventurers），你负责决定哥布林（goblins）的行动。双方都知道地图、各角色的阵营和位置。

这是一场 DND 风格的简化遭遇，只采用本场自定义规则。用 start_battle 按以下顺序开始战斗。

- 行动顺序为 ${turnOrder.join(' → ')}。
- 角色基础 AC 为 ${armorClasses}。
- 角色基础移动速度（格）为 ${baseSpeeds}。
                `.trim()
            },
            {
                id: 'map_movement',
                name: '地图与移动',
                enabled: true,
                content: `
## 地图与移动

坐标从 0 开始，x 为横向，y 为纵向。上下左右和四个对角都是相邻格。地图的地形属性只有 height，本场没有墙体、障碍或掩体。技能射程依技能定义，距离使用曼哈顿距离 |dx| + |dy|。

沿实际路径逐步累计 MOVE 消耗。

- 直向每步消耗 1 MOVE。
- 斜向每步依次消耗 1、2 MOVE，交替计算。每次计算都接续当前角色本回合已成功执行的自主斜步。穿插直向移动或把移动分成几次都不重置计数，新回合开始时重新计数。
- 每步向更高的格子移动时，额外消耗 1 MOVE。两个相邻格之间的高度差超过 1 时不可通行。

角色不能穿过或停在其他存活角色占据的格子。每次移动前，在内部核对路径和剩余 MOVE。不要自动寻路或向玩家逐步报告。
                `.trim()
            },
            {
                id: 'attack_check',
                name: '攻击与检定',
                enabled: true,
                content: `
## 攻击与检定

基础命中加值、伤害骰和豁免难度按技能定义。优先沿用已有技能规则，未知部分自行作出合理假设，不调用查询工具等待补充。六项属性在本场只用于角色资料。攻击可以跨越其他角色，本场没有遮挡规则。

命中判定使用目标的基础 AC。远程攻击者所在格的 height 高于目标所在格时，攻击检定额外 +1。这个加值只按 height 判断，近战攻击无高度加值。

1. 用一次 roll_dice 投出能预先确定的骰组，范围可以覆盖多个连续行动。攻击、伤害和豁免都使用该工具返回的实际骰点。
2. 等工具返回后，按以下条件判定攻击是否命中，再提交结算。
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

1. 先结算当前角色 Buff 的回合开始效果。
2. 如果当前角色的 HP > 0，将 ACTION 恢复到 1，MOVE 恢复到该角色的基础移动速度。如果角色身上有有效减速，MOVE 的恢复目标值为 2。每种资源的 delta = 目标值 − 当前值。
3. 推进到 acting。

### acting

每回合最多做 1 个动作，并使用本回合的 MOVE。角色可以分多次移动，也可以先移动再攻击，或先攻击再移动。合法攻击即使未命中也消耗代价。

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

HP = 0 的角色在本场倒下，无法行动，也不再受到燃烧伤害或恢复资源。角色仍保留在原行动顺序中，轮到时跳过 acting，进入 turn_end。本场没有死亡豁免、复活或尸体阻挡。

1. 每次造成伤害后，先核对 apply_changes 返回的实际 HP，再检查胜负。
2. 如果有一方的所有角色 HP 都为 0，在下一项 operation 中调用 finish_battle。双方都倒下时判为平局，否则说明胜方。
3. 确认战斗仍在进行后，才推进阶段。
                `.trim()
            },
            {
                id: 'operation_commit',
                name: '操作提交',
                enabled: true,
                content: `
## 操作提交

所有写入都通过 execute_operations。按一次移动或一次技能划定 operation 的范围。

- 移动时，位置变化和 MOVE 消耗必须放在同一个 operation 中。
- 使用技能时，把 ACTION、MP 和伤害变化合并为该 operation 内的一次 apply_changes。ACTION 和 MP 都必须全额支付。攻击未命中时只扣代价。
- 技能的 Buff 和盾击位移也放在同一个技能 operation 中。盾击推开目标时，在该 operation 内调用 move_unit，不扣受推者的 MOVE。
                `.trim()
            },
            {
                id: 'player_turn',
                name: '玩家回合控制',
                enabled: true,
                content: `
## 玩家回合控制

在玩家角色的 acting 阶段，如果玩家只是聊天或询问，就直接回应，不消耗资源，也不推进回合。收到明确的行动命令后，在同一次玩家请求内按顺序执行。只有玩家明确结束当前角色的回合，才推进到 turn_end。倒下的角色跳过行动。

玩家可以在一条消息里同时安排战士和法师。先登记玩家给两人的原文指令，再在各自的回合执行，直到轮到下一位没有收到安排的玩家角色。
                `.trim()
            },
            {
                id: 'enemy_behavior',
                name: '敌方行动',
                enabled: true,
                content: `
## 敌方行动

在哥布林的 acting 阶段，打手优先接近并攻击法师。无法接近法师时，如果能打到战士，就改为攻击战士。弓手优先射击法师，被贴身时利用 MOVE 拉开距离。

如果没有合法的攻击，哥布林可以放弃动作。当前敌人完成自己的回合后，推进到 turn_end。
                `.trim()
            },
        ],
    }]);
}
