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
                content: '忠实保留原文已提供的角色名称、等级、数值、初始资源、技能名称、触发条件、效果和特殊规则。只为缺失的必填字段按输入描述的实力差距合理补齐（含 level），不擅自篡改原文设定。',
            },
            {
                id: 'skill_rules',
                name: '技能效果与特例',
                enabled: true,
                content: `
技能效果和特殊规则可使用任意清晰的自然语言，完整保留原意。把技能的特例写在该技能中，基础战斗规则由战斗系统提供。

- 每个主动技能和战斗消耗品都应填写准确的 targeting 供前端选靶：单体指向角色填 unit，空地落点（跳跃/传送）填 cell，范围技能/投掷物填 area 并写清 radius（默认圆形；支持 shape=circle/ring/line/cone/sector，其中 ring 可设 innerRadius 默认 1，line 可设 width 默认 1 且 radius 表示长度，cone 默认 60 度、sector 默认 90 度，方向型形状默认 origin=self 从自身朝方向格展开，远程落点延伸填 origin=target），自身施放填 self（战吼/自身光环/旋风斩可附带 radius 与 shape=circle/ring）；仅在确实支持多种目标类型时填 any，不要图省事省略。
- 主动技能的射程写成明确格数（按 3D 1-2-1 距离判定，如「1 格」「不超过 6 格」「2～7 格」），不要只写「近距离/中距离」。
- 若角色卡中有反击、招架、护盾术等反应类能力，写明消耗 1 REACTION 与具体触发条件。
- 若技能有冷却轮数或每场使用次数限制（如每场限 1 次的大招或保命技），填写 cooldownRounds 或 maxUses。
                `.trim(),
            },
            {
                id: 'initial_content',
                name: '开局物品、装备与状态',
                enabled: true,
                content: `
将角色卡或遭遇中明确持有的普通物品填入 items，装备填入 equipments，开战前已生效的状态填入 initialBuffs。未提及的内容省略。与目录规则一致的内容使用 kind=catalog 和对应的 definitionId，独有内容或规则变体使用 kind=custom，保留名称、描述、效果和特殊规则。

- 物品 count 默认 1。战斗消耗品若原文未写明使用代价，在 specialRules 中默认写明「使用消耗 1 BONUS_ACTION，使用后数量减 1」（原文有说明则以原文为准）。
- 装备只有明确在身上穿戴或手持时才填 isEquipped=true，备用装备填 false。保留装备的穿戴部位和规则；若原文未写明穿脱代价，战斗中穿戴、卸下或切换装备默认消耗 1 ACTION。装备附加效果写入装备，普攻保留基础检定和伤害。
- 开局状态必须填 remainingRounds。持续到指定解除条件或战斗结束时填 null，自定义状态写清触发时机和解除条件，可按需填写 stacks、maxStacks、category（buff / debuff / special）与 sourceType（physical / magic / mental / environment）。来源是参战角色且能确定时，为来源角色填写本次提交内唯一的 unitKey，并通过 sourceUnitKey 引用。地形等来源可以写入描述。
                `.trim(),
            },
            {
                id: 'resources',
                name: '初始资源与消耗',
                enabled: true,
                content: '为每个角色提交 mp 和 sp，并保留输入给定的数值。资源只给出上限时，初始值等于上限。缺失数值时按角色的魔力和体能补充；不会施法的角色可以有 0 MP。若角色卡包含开局护盾（SHIELD）或专属资源（如怒气、剑意、弹药），填入 customResources。技能的 cost 必须写清动作类型与资源消耗（如「1 ACTION，2 MP」「1 BONUS_ACTION」「1 REACTION」）；主动技能未写明动作消耗时默认填 1 ACTION；只有真正不消耗任何动作和资源的被动或自由效果才写「无」。',
            },
            {
                id: 'basic_skills',
                name: '基础技能',
                enabled: true,
                content: '为每个角色确定一个基础普攻并标记 kind=basicAttack：若角色已有不消耗 MP/SP 的常规武器或徒手攻击，直接将其标记为 kind=basicAttack，不要再额外重复生成新的普攻；仅在完全缺少常规攻击时，按其武器或徒手方式补一个。普攻消耗 1 ACTION、0 MP、0 SP，必须写明目标、射程格数、命中检定、伤害骰和 targeting。标准的疾跑（dash）、防御（defend）、蓄力（focus）与撤退（retreat）均由系统自动补齐，无需重复提交（仅在角色卡明确定义了专属名称时标记对应 kind）。其他技能省略 kind。',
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
                content: '使用明确指定的地图，否则从目录选最符合场景的地图。场景字段填写本场的叙事背景，若输入明确了战斗性质（如切磋、压制、标准战、守卫战或死斗）也一并保留。战斗标题（title）需精炼有冲击力（2～6 字电影章节感短名，如「林道截杀」「旧庙血夜」），若原文标题已简洁有力则保留，若偏流水账或带括号备注则提炼精简。',
            },
            {
                id: 'roster_and_order',
                name: '阵营、站位与行动顺序',
                enabled: true,
                content: '保留明确指定的阵营、控制方、站位和先后顺序。teamId 统一使用简洁的英文小写标识（双方对战默认用 player 与 enemy，存在中立或第三方势力时用 neutral 或对应英文标识），同一阵营保持一致。没有指定先后顺序时，让玩家角色先行动。坐标从零开始，存活角色各占一格；未明确指定坐标时，将参战单位放在地图中腹开阔区域（避开贴边死角），按遭遇描述拉开合理距离（近身对峙约 2～4 格，远距遭遇约 5～8 格），同阵营适当分散站位。',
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
