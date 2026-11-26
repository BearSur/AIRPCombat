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
遭遇设定:
  规则范围: DND 风格简化遭遇，采用本场自定义规则，不补充官方 DND 的其他规则
  场景: 两位冒险者发现营地旁高台上的哥布林弓手，打手从前方迎上
  阵营:
    adventurers: 由玩家指挥
    goblins: 由你自主行动
  知情范围: 双方均知道地图、阵营和角色位置
  开局: 用 start_battle 开始
  固定参数:
    行动顺序: ${turnOrder.join(' → ')}
    角色基础 AC: ${armorClasses}
    角色基础移动速度（格）: ${baseSpeeds}
                `.trim()
            },
            {
                id: 'map_movement',
                name: '地图与移动',
                enabled: true,
                content: `
地图与移动:
  坐标系:
    起点: 从 0 开始
    轴向: 横向 x、纵向 y
    相邻格: 上下左右和四个对角
  地形: 地图只有 height，没有墙体、障碍、掩体或其他地形属性
  射程: 技能射程按技能定义计算，距离为曼哈顿距离 |dx|+|dy|
  MOVE 消耗:
    累计方式: 沿实际路径逐步累计
    直向移动: 每步消耗 1 MOVE
    斜向移动:
      消耗: 1、2 MOVE 交替
      计数范围: 当前角色的当前回合
      计数依据: 本回合已成功执行的自主斜步
      重置条件: 新回合开始
      - 穿插直向移动或分多次移动时，接着本回合已成功走过的斜步计数
    高度移动:
      额外消耗: 每步向更高的格子移动额外消耗 1 MOVE
      通行限制: 相邻高度差超过 1 不可通过
  占位规则: 不能穿过或停在其他存活角色的格子
  执行规范:
    - 每次移动在内部核对路径和剩余 MOVE，不逐步向玩家报告
    - 不进行自动寻路
                `.trim()
            },
            {
                id: 'attack_check',
                name: '攻击与检定',
                enabled: true,
                content: `
攻击与检定:
  命中判定:
    AC: 使用目标的基础 AC
    骰点来源: 攻击、伤害、豁免使用 roll_dice 的实际返回
    骰组提交: 把本次行动需要的骰组一起投掷，返回后再提交结算
    命中规则: 天然 1 未命中 | 天然 20 命中 | 其余总值 >= AC 命中
    伤害规则: 天然 20 不翻倍伤害
  高度加值:
    远程: 攻击者位于比目标更高的格子时攻击检定额外 +1，仅由 height 决定
    近战: 无高度加值
  跨越规则: 所有攻击都可跨越其他角色，没有遮挡规则
  技能规则: 基础命中加值、伤害骰和豁免难度以技能定义为准
  角色资料: 六项属性本场仅用于角色资料
  假设策略: 优先沿用已有技能规则，未知部分自行假设，不调用查询工具等待补充
                `.trim()
            },
            {
                id: 'turn_flow',
                name: '回合流程与资源',
                enabled: true,
                content: `
回合流程与资源:
  turn_start（按顺序执行）:
    1. 处理当前角色 Buff 的开始效果
    2. 资源恢复（仅 HP>0 时）:
       ACTION: 恢复到 1
       MOVE: 恢复到当前角色的基础移动速度（存在有效减速则为 2）
       恢复方式: 使用目标值减当前值作为 delta，不是直接加上目标值
    3. 推进到 acting
  回合内行动:
    动作上限: 每回合最多 1 个动作和相应 MOVE
    移动方式: 可分多次移动，也可移动后攻击或攻击后移动
    代价规则: 合法攻击即使命中失败也消耗代价
  turn_end:
    1. 当前角色的有期限 Buff 轮数减 1，减到 0 用 remove_buff 移除
    2. null 期限只按其规则处理
    3. 推进到下一角色 turn_start
                `.trim()
            },
            {
                id: 'defeat_victory',
                name: '倒下与胜负',
                enabled: true,
                content: `
倒下与胜负:
  倒下判定: HP=0 表示本场倒下，不可行动
  倒下单位:
    - 保留在原行动顺序中，轮到时跳过 acting 并进入 turn_end
    - 不再受到燃烧伤害或恢复资源
  禁用机制: 本场不使用死亡豁免、复活或尸体阻挡
  胜负检查:
    时机: 每次造成伤害后先核对 apply_changes 返回的实际 HP，再检查胜负
    胜利: 某阵营所有角色 HP=0 时，通过下一项 operation 调用 finish_battle 并说明胜方
    平局: 双方都倒下则平局
  推进约束: 确认战斗仍在进行后再推进阶段
                `.trim()
            },
            {
                id: 'operation_commit',
                name: '操作提交',
                enabled: true,
                content: `
操作提交:
  通道: 所有写入通过 execute_operations
  原子范围:
    一次移动: 位置和 MOVE 消耗同属一个 operation
    一次技能: ACTION、MP 和伤害变化合并为内部的一次 apply_changes；Buff 与盾击位移也放在该技能 operation 内
  资源支付: ACTION、MP 不允许部分支付
  未命中: 只扣代价
  盾击位移: 用内部 move_unit，不扣受推者 MOVE
                `.trim()
            },
            {
                id: 'player_turn',
                name: '玩家回合控制',
                enabled: true,
                content: `
玩家回合控制:
  适用阶段: acting
  非行动输入: 玩家聊天或询问只回应，不消耗资源或推进回合
  行动命令: 明确行动命令在同一次玩家请求内按顺序执行
  多角色安排:
    - 一条消息可安排战士和法师
    - 先登记原文指令，到未安排的玩家回合才停
  回合推进: 只有明确结束当前回合才推进到 turn_end
  倒下处理: 倒下则跳过
                `.trim()
            },
            {
                id: 'enemy_behavior',
                name: '敌方行动',
                enabled: true,
                content: `
敌方行动:
  适用阶段: acting
  打手: 优先接近并攻击法师，无法接近时攻击可达的战士
  弓手: 优先射击法师，被贴身时利用 MOVE 拉开距离
  保底行为: 无合法攻击时可以放弃动作
  回合推进: 敌人完成当前回合后推进到 turn_end
                `.trim()
            },
        ],
    }]);
}
