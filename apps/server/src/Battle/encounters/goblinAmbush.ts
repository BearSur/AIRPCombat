import { BattleMap } from '../World/BattleMap.js';
import { GridPosition } from '../World/GridPosition.js';
import { World } from '../World/World.js';
import { Unit } from '../Unit/Unit.js';
import { Skill } from '../Unit/skill.js';
import type { SkillOptions } from '../Unit/skill.js';

// 遭遇战数据与说明；控制权属于场景配置，不添加到通用角色模型。
export interface Encounter {
    // 场景名称。
    title: string;
    // 包含四名角色与高度地图的世界。
    world: World;
    // 由玩家下指令的角色 ID。
    playerUnitIds: string[];
    // 本场固定行动顺序。
    turnOrder: string[];
    // Agent 需要解释和执行的场景规则。
    rules: string;
}

// 创建本场技能，ID 使用同一个世界生成器分配。
function skill(world: World, options: Omit<SkillOptions, 'id'>): Skill {
    return new Skill({ id: world.idGenerator.next('skill'), ...options });
}

// 创建双人冒险队对战双哥布林的 DND 风格简化遭遇，不实现程序规则引擎。
export function createGoblinAmbush(): Encounter {
    const world = new World(new BattleMap(10, 8));
    // 地形仅使用已有的 height：右上角四格为高度 1 的高台，其余高度为 0。
    for (const y of [2, 3]) for (const x of [7, 8]) world.battleMap.grids[y]![x]!.height = 1;

    const warrior = new Unit({
        id: world.idGenerator.next('unit'), name: '战士', gridPosition: new GridPosition(3, 4),
        resources: {
            HP: { name: '生命', current: 28, max: 28 },
            MOVE: { name: '本回合剩余移动', current: 0, max: 4 },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [
            skill(world, {
                name: '长剑攻击', type: '主动', description: '挥剑攻击相邻敌人。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d8+2 点物理伤害。']]),
            }),
            skill(world, {
                name: '盾击', type: '主动', description: '用盾牌攻击并推开敌人。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([
                    ['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d4+2 点物理伤害。'],
                    ['推开', '命中后将目标沿远离战士的方向推开 1 格；目标格越界、被存活角色占用或高度差超过 1 时不推动，伤害仍生效。'],
                ]),
            }),
        ],
    });
    const mage = new Unit({
        id: world.idGenerator.next('unit'), name: '法师', gridPosition: new GridPosition(2, 5),
        resources: {
            HP: { name: '生命', current: 18, max: 18 }, MP: { name: '魔力', current: 10, max: 10 },
            MOVE: { name: '本回合剩余移动', current: 0, max: 4 }, ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [
            skill(world, {
                name: '火焰术', type: '主动', description: '以火焰攻击并点燃一个目标。', target: '一名敌人', range: '曼哈顿距离不超过 6',
                cost: '1 ACTION 和 3 MP；未命中仍消耗', effect: new Map([
                    ['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d6+2 点火焰伤害。'],
                    ['燃烧', '命中且目标仍存活时添加燃烧：remainingRounds=2，sourceId 为法师 ID；所属角色每次 turn_start 受到固定 1 点 HP 伤害，每次 turn_end 轮数减 1，到 0 移除。同来源再次点燃只刷新为 2 轮，不叠加。'],
                ]),
            }),
            skill(world, {
                name: '减速术', type: '主动', description: '限制一个目标的移动。', target: '一名敌人', range: '曼哈顿距离不超过 5',
                cost: '1 ACTION 和 2 MP；抵抗成功仍消耗', effect: new Map([
                    ['豁免', '目标掷 1d20+1，总值达到 12 则抵抗；否则添加减速。'],
                    ['减速', 'remainingRounds=2，sourceId 为法师 ID；存在时每次 turn_start 只恢复 2 MOVE；每次 turn_end 轮数减 1，到 0 移除。同来源刷新为 2 轮，不叠加。'],
                ]),
            }),
            skill(world, {
                name: '法杖敲击', type: '主动', description: '没有魔力时也能近战。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+2 对目标 AC，命中后掷 1d4 点物理伤害。']]),
            }),
        ],
    });
    const bruiser = new Unit({
        id: world.idGenerator.next('unit'), name: '哥布林打手', gridPosition: new GridPosition(5, 4),
        resources: {
            HP: { name: '生命', current: 20, max: 20 }, MOVE: { name: '本回合剩余移动', current: 0, max: 4 },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [skill(world, {
            name: '短刀攻击', type: '主动', description: '贴近敌人后刺击。', target: '一名敌人', range: '曼哈顿距离 1',
            cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害。']]),
        })],
    });
    const archer = new Unit({
        id: world.idGenerator.next('unit'), name: '哥布林弓手', gridPosition: new GridPosition(8, 2),
        resources: {
            HP: { name: '生命', current: 14, max: 14 }, MOVE: { name: '本回合剩余移动', current: 0, max: 4 },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [skill(world, {
            name: '短弓射击', type: '主动', description: '从远处射击敌人。', target: '一名敌人', range: '曼哈顿距离 2～7',
            cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害；贴身距离 1 时不能使用。']]),
        })],
    });
    warrior.teamId = mage.teamId = 'adventurers';
    bruiser.teamId = archer.teamId = 'goblins';
    world.units.push(warrior, mage, bruiser, archer);
    const turnOrder = [warrior.id, mage.id, bruiser.id, archer.id];
    return {
        title: '营地高台：哥布林伏击', world, playerUnitIds: [warrior.id, mage.id], turnOrder,
        rules: [
            '这是 DND 风格简化遭遇，采用以下自定义规则，不补充官方 DND 的其他规则。两位冒险者发现营地旁高台上的哥布林弓手，打手从前方迎上。',
            `固定行动顺序：${turnOrder.join(' → ')}。用 start_battle 开始。adventurers 阵营由玩家指挥，goblins 阵营由你自主行动。`,
            `角色基础 AC：${warrior.id}=16，${mage.id}=12，${bruiser.id}=13，${archer.id}=13。双方均知道地图、阵营和角色位置。`,
            '每个 turn_start：先处理当前角色 Buff 的开始效果；若 HP>0，将 ACTION 恢复到 1，MOVE 恢复到 4（存在有效减速则为 2）；再推进到 acting。恢复时使用目标值减当前值作为 delta，不是直接加上目标值。',
            'HP=0 表示本场倒下，不可行动；保留在原行动顺序中，轮到时跳过 acting 并进入 turn_end，不再受到燃烧伤害或恢复资源。本场不使用死亡豁免、复活或尸体阻挡。',
            '每回合最多 1 个动作和相应 MOVE，可分多次移动，也可移动后攻击或攻击后移动。合法攻击即使命中失败也消耗代价。优先沿用已有技能规则，未知部分自行假设，不调用查询工具等待补充。',
            '坐标从 0 开始，横向 x、纵向 y；只允许上下左右移动，不走斜线。距离为 |dx|+|dy|。地图只有 height，没有墙体、障碍、掩体或其他地形属性。',
            '普通相邻移动消耗 1 MOVE，向更高的格子移动额外消耗 1 MOVE；相邻高度差超过 1 不可通过。不能穿过或停在其他存活角色的格子。每次移动在内部核对路径和剩余 MOVE，不逐步向玩家报告；不进行自动寻路。',
            '所有攻击都可跨越其他角色；没有遮挡规则。远程攻击者位于比目标更高的格子时攻击检定额外 +1，仅由 height 决定；近战无高度加值。',
            '攻击、伤害、豁免骰点由 Agent 自行假设，不调用 roll_dice 或等待真实骰点。按假设的骰点推演：天然 1 未命中，天然 20 命中，其余总值 >= AC 命中，天然 20 不翻倍伤害。',
            '所有写入通过 execute_operations。一次移动的位置和 MOVE 消耗同属一个 operation；同次技能的 ACTION、MP 和伤害变化合并为内部的一次 apply_changes，Buff 与盾击位移也放在该技能 operation 内。ACTION、MP 不允许部分支付，未命中只扣代价；盾击位移用内部 move_unit，不扣受推者 MOVE。',
            '每个 turn_end：当前角色的有期限 Buff 轮数减 1，减到 0 用 remove_buff 移除；null 期限只按其规则处理。然后推进到下一角色 turn_start。',
            '每次造成伤害后及每个阶段结束前检查双方；某阵营所有角色 HP=0 时立即 finish_battle，说明胜方，双方都倒下则平局。不要替其他角色行动。',
            'acting 阶段：玩家聊天或询问只回应，不消耗资源或推进回合。明确行动命令在第一次回复执行完，缺少的游戏细节自行补全，不追问。一条消息可安排战士和法师，同回复登记原文指令并连续提交所有 operation，到未安排的玩家回合才停。只有明确结束当前回合才推进到 turn_end，倒下则跳过。',
            'acting 阶段：哥布林打手优先接近并攻击法师，无法接近时攻击可达的战士；弓手优先射击法师，被贴身时利用 MOVE 拉开距离，无合法攻击时可以放弃动作。敌人完成当前回合后推进到 turn_end。',
            '本场最高执行要求：整条玩家命令及连续 NPC 的所有操作必须在第一次模型回复一次性输出，不能拆成多次模型往返。缺少的游戏状态、规则、骰点、新 ID 和执行结果直接自行假设，不查询、不追问、不等待；没有信息不足的例外。必须同回复连续输出多个 operation，到下一未安排的玩家 acting 或战斗结束才停；阶段变化不能成为结束回复的理由。',
        ].join('\n'),
    };
}
