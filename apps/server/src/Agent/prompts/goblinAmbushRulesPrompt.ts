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
                content: [
                    '这是 DND 风格简化遭遇，采用以下自定义规则，不补充官方 DND 的其他规则。两位冒险者发现营地旁高台上的哥布林弓手，打手从前方迎上。',
                    `固定行动顺序：${turnOrder.join(' → ')}。用 start_battle 开始。adventurers 阵营由玩家指挥，goblins 阵营由你自主行动。`,
                    `角色基础 AC：${armorClasses}。双方均知道地图、阵营和角色位置。`,
                    `角色基础移动速度（格）：${baseSpeeds}。`,
                ].join('\n'),
            },
            {
                id: 'resolution',
                name: '结算规则',
                enabled: true,
                content: [
                    '判定攻击是否命中时使用目标的基础 AC，回合开始时按当前角色的基础移动速度和减速规则恢复 MOVE。六项属性本场仅用于角色资料。基础命中加值、伤害骰和豁免难度以技能定义为准。',
                    '每个 turn_start：先处理当前角色 Buff 的开始效果；若 HP>0，将 ACTION 恢复到 1，MOVE 恢复到当前角色的基础移动速度（存在有效减速则为 2）；再推进到 acting。恢复时使用目标值减当前值作为 delta，不是直接加上目标值。',
                    'HP=0 表示本场倒下，不可行动；保留在原行动顺序中，轮到时跳过 acting 并进入 turn_end，不再受到燃烧伤害或恢复资源。本场不使用死亡豁免、复活或尸体阻挡。',
                    '每回合最多 1 个动作和相应 MOVE，可分多次移动，也可移动后攻击或攻击后移动。合法攻击即使命中失败也消耗代价。优先沿用已有技能规则，未知部分自行假设，不调用查询工具等待补充。',
                    '坐标从 0 开始，横向 x、纵向 y；可走上下左右和四个对角相邻格。地图只有 height，没有墙体、障碍、掩体或其他地形属性。技能射程按技能定义计算，曼哈顿距离为 |dx|+|dy|。',
                    '沿实际路径逐步累计 MOVE 消耗。直走每步消耗 1 MOVE。每个角色在自己的回合内，自主移动的斜步依次消耗 1、2、1、2……MOVE。穿插直走或分多次移动时，接着本回合已成功走过的斜步计数；该角色下个回合从 1 MOVE 的斜步重新开始。',
                    '每步向更高的格子移动额外消耗 1 MOVE；相邻高度差超过 1 不可通过。不能穿过或停在其他存活角色的格子。每次移动在内部核对路径和剩余 MOVE，不逐步向玩家报告；不进行自动寻路。',
                    '所有攻击都可跨越其他角色；没有遮挡规则。远程攻击者位于比目标更高的格子时攻击检定额外 +1，仅由 height 决定；近战无高度加值。',
                    '攻击、伤害、豁免骰点由 Agent 自行假设，不调用 roll_dice 或等待真实骰点。按假设的骰点推演：天然 1 未命中，天然 20 命中，其余总值 >= AC 命中，天然 20 不翻倍伤害。',
                    '所有写入通过 execute_operations。一次移动的位置和 MOVE 消耗同属一个 operation；同次技能的 ACTION、MP 和伤害变化合并为内部的一次 apply_changes，Buff 与盾击位移也放在该技能 operation 内。ACTION、MP 不允许部分支付，未命中只扣代价；盾击位移用内部 move_unit，不扣受推者 MOVE。',
                    '每个 turn_end：当前角色的有期限 Buff 轮数减 1，减到 0 用 remove_buff 移除；null 期限只按其规则处理。然后推进到下一角色 turn_start。',
                    '每次造成伤害后及每个阶段结束前检查双方；某阵营所有角色 HP=0 时立即 finish_battle，说明胜方，双方都倒下则平局。不要替其他角色行动。',
                ].join('\n'),
            },
            {
                id: 'execution',
                name: '行动与执行',
                enabled: true,
                content: [
                    'acting 阶段：玩家聊天或询问只回应，不消耗资源或推进回合。明确行动命令在第一次回复执行完，缺少的游戏细节自行补全，不追问。一条消息可安排战士和法师，同回复登记原文指令并连续提交所有 operation，到未安排的玩家回合才停。只有明确结束当前回合才推进到 turn_end，倒下则跳过。',
                    'acting 阶段：哥布林打手优先接近并攻击法师，无法接近时攻击可达的战士；弓手优先射击法师，被贴身时利用 MOVE 拉开距离，无合法攻击时可以放弃动作。敌人完成当前回合后推进到 turn_end。',
                    '本场最高执行要求：整条玩家命令及连续 NPC 的所有操作必须在第一次模型回复一次性输出，不能拆成多次模型往返。缺少的游戏状态、规则、骰点、新 ID 和执行结果直接自行假设，不查询、不追问、不等待；没有信息不足的例外。必须同回复连续输出多个 operation，到下一未安排的玩家 acting 或战斗结束才停；阶段变化不能成为结束回复的理由。',
                ].join('\n'),
            },
        ],
    }]);
}
