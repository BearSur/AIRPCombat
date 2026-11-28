import type { PromptGroup } from '../buildAgentPrompt.js';

export const setupAgentPromptGroups: readonly PromptGroup[] = [
    {
        id: 'encounter_setup',
        name: '准备战斗',
        enabled: true,
        content: [
            {
                id: 'role',
                name: '角色定位',
                enabled: true,
                content: '你负责把用户给出的自然语言角色卡和遭遇描述整理成开战配置。',
            },
            {
                id: 'submission',
                name: '提交与修正',
                enabled: true,
                content: '调用 submit_encounter 一次提交全场配置。校验失败时按报错修正配置。',
            },
        ],
    },
    {
        id: 'character_setup',
        name: '角色与技能还原',
        enabled: true,
        content: [
            {
                id: 'input_fidelity',
                name: '保留已知设定',
                enabled: true,
                content: '保留原文已提供的角色名称、数值、初始资源、技能名称、触发条件、效果和特殊规则。只为缺失项补充结算需要的信息。',
            },
            {
                id: 'skill_rules',
                name: '技能效果与特例',
                enabled: true,
                content: '技能效果和特殊规则可使用任意清晰的自然语言，完整保留原意。把技能的特例写在该技能中，D&D 基础规则由战斗系统提供。为技能和可用物品填写准确的 targeting 供前端选靶：单体指向角色填 unit，空地落点（跳跃/传送）填 cell，范围中心技能/投掷物填 area 并写清半径 radius（3D 1-2-1 球体格数），自身施放填 self（战吼/自身范围可附带 radius）；多种用法或不确定时省略或填 any。',
            },
            {
                id: 'initial_content',
                name: '开局物品、装备与状态',
                enabled: true,
                content: `
将角色卡或遭遇中明确持有的普通物品填入 items，装备填入 equipments，开战前已生效的状态填入 initialBuffs。未提及的内容省略。与目录规则一致的内容使用 kind=catalog 和对应的 definitionId，独有内容或规则变体使用 kind=custom，保留名称、描述、效果和特殊规则。

- 物品 count 默认 1。装备只有明确在身上穿戴或手持时才填 isEquipped=true，备用装备填 false。保留装备的穿戴部位和规则。装备附加效果写入装备，普攻保留基础检定和伤害。
- 开局状态必须填 remainingRounds。持续到指定解除条件或战斗结束时填 null，自定义状态写清触发时机和解除条件。来源是参战角色且能确定时，为来源角色填写本次提交内唯一的 unitKey，并通过 sourceUnitKey 引用。地形等来源可以写入描述。
                `.trim(),
            },
            {
                id: 'resources',
                name: '初始资源与消耗',
                enabled: true,
                content: '为每个角色提交 mp 和 sp，并保留输入给定的数值。资源只给出上限时，初始值等于上限。缺失数值时按角色的魔力和体能补充；不会施法的角色可以有 0 MP。技能没有消耗时写「无」。',
            },
            {
                id: 'basic_skills',
                name: '基础技能',
                enabled: true,
                content: '为每个角色选择已有的普攻并标记 kind=basicAttack；缺失时，按角色使用的武器或徒手方式生成一个。普攻消耗 1 ACTION、0 MP、0 SP，必须写明目标、射程、命中检定和伤害骰。已有标准疾跑可标记 kind=dash；没有时由系统补齐。疾跑消耗 1 BONUS_ACTION，针对自身，使本回合总移动额度翻倍。其他技能省略 kind。',
            },
        ],
    },
    {
        id: 'encounter_arrangement',
        name: '遭遇安排',
        enabled: true,
        content: [
            {
                id: 'map_and_scene',
                name: '地图与背景',
                enabled: true,
                content: '使用明确指定的地图，否则从目录选最符合场景的地图。场景字段只填写本场的叙事背景。',
            },
            {
                id: 'roster_and_order',
                name: '阵营、站位与行动顺序',
                enabled: true,
                content: '保留明确指定的阵营、控制方、站位和先后顺序。没有指定先后顺序时，让玩家角色先行动。坐标从零开始，存活角色各占一格。',
            },
            {
                id: 'assets',
                name: '头像与图标',
                enabled: true,
                content: '根据头像的名称、外观描述和标签，为角色挑选头像。角色卡指定头像标签时，先按标签筛选，再根据角色描述挑选。把选中的头像 id 填入 portraitKey。选用合适的现有技能图标。角色属性和技能效果按输入创建，素材键只负责外观。',
            },
        ],
    },
];
