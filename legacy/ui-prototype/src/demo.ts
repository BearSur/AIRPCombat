/** 从左到右显示的操作页。 */
export const pages = ['技能', '物品', '装备', '状态'] as const

/** 底部面板可切换的页签。 */
export type Page = (typeof pages)[number]

/** 队伍可查看的角色数据。 */
export interface Hero {
  /** 显示名称。 */
  name: string
  /** 角色定位。 */
  role: string
  /** 当前生命与上限。 */
  health: number
  /** 当前法力与上限。 */
  mana: number
  /** 当前行动点与上限。 */
  actionPoints: number
}

/** 集中维护肖像索引和队伍信息。 */
export const heroes = [
  { name: '埃兰', role: '灰烬剑士', health: 137, mana: 42, actionPoints: 11 },
  { name: '布兰', role: '边境游侠', health: 123, mana: 38, actionPoints: 8 },
  { name: '维兰', role: '霜纹术士', health: 136, mana: 54, actionPoints: 9 },
  { name: '瑟蕾娅', role: '晨星祭司', health: 94, mana: 68, actionPoints: 12 },
] as const satisfies readonly Hero[]

/** 侧栏角色从上到下的显示顺序。 */
export const partyOrder = [3, 2, 0, 1]

/** 回合条中的肖像和敌我标记。 */
export interface Combatant {
  /** 鼠标悬停和辅助技术使用的名称。 */
  name: string
  /** 肖像图集索引，空值显示未知单位纹章。 */
  portrait: number | null
  /** 玩家队伍中的角色索引。 */
  hero?: number
  /** 敌对单位以红色外框显示。 */
  hostile?: boolean
}

/** 本地演示的固定先攻顺序。 */
export const initiative: readonly Combatant[] = [
  ...heroes.map((hero, index) => ({ name: hero.name, portrait: index, hero: index })),
  { name: '血裔斥候', portrait: 4, hostile: true },
  { name: '暮影刺客', portrait: 5, hostile: true },
  { name: '影刃护卫', portrait: 5, hostile: true },
  { name: '血裔猎手', portrait: 4, hostile: true },
  { name: '未知敌人', portrait: null, hostile: true },
  { name: '血裔哨兵', portrait: 4, hostile: true },
  { name: '暮影斥候', portrait: 5, hostile: true },
  { name: '夜幕术士', portrait: 6, hostile: true },
  { name: '蕾娜', portrait: 7 },
]

/** 操作列表中能查看详情的一条记录。 */
export interface Entry {
  /** 行标题。 */
  name: string
  /** 行尾的分类或数值。 */
  tag: string
  /** 左侧宝石的颜色。 */
  color: string
  /** 点击时展示的描述。 */
  description: string
}

/** 每个面板使用的静态演示条目。 */
export const entries: Record<Page, readonly Entry[]> = {
  技能: [
    { name: '烈焰冲击', tag: '范围伤害', color: '#ff391a', description: '对指定位置引爆火焰，对附近的敌人造成火焰伤害。' },
    { name: '寒冰箭', tag: '单体控制', color: '#28d6ff', description: '以冰霜击中一个敌人，并降低其移动速度。' },
    { name: '疾风步', tag: '位移', color: '#2798ff', description: '迅速移动到附近一个可到达的位置。' },
    { name: '雷霆连击', tag: '连击', color: '#be54ff', description: '连续挥出两次雷电附魔的攻击。' },
    { name: '坚韧护盾', tag: '防御', color: '#ffe34a', description: '以护盾吸收下一次攻击造成的部分伤害。' },
    { name: '治愈术', tag: '恢复', color: '#45ee77', description: '恢复一位队友的生命值。' },
    { name: '破甲斩', tag: '近战', color: '#fc4433', description: '重击一名近身敌人，削弱其护甲。' },
    { name: '火焰风暴召唤术', tag: '法术', color: '#ff9b33', description: '在目标区域召唤持续燃烧的火焰风暴。' },
  ],
  物品: [
    { name: '红玉药剂', tag: '×3', color: '#fc4433', description: '饮用后恢复生命值。' },
    { name: '星露药剂', tag: '×2', color: '#28d6ff', description: '饮用后恢复法力值。' },
    { name: '烟雾瓶', tag: '×2', color: '#bd98fc', description: '投掷后在原地形成一片遮蔽视线的烟雾。' },
    { name: '缠线绷带', tag: '×4', color: '#45ee77', description: '为受伤的队友包扎，缓解流血。' },
  ],
  装备: [
    { name: '刻纹长剑', tag: '主手', color: '#ff9b33', description: '刃身镌刻灰烬誓言的单手剑。' },
    { name: '荆枝短弓', tag: '副手', color: '#45ee77', description: '以荆木制成的短弓，适合在狭窄地形使用。' },
    { name: '旅团胸甲', tag: '护甲', color: '#ffe34a', description: '以搭扣固定的轻型铁甲。' },
    { name: '夜风披肩', tag: '饰品', color: '#28d6ff', description: '用纤细银线编织的旅行披肩。' },
  ],
  状态: [
    { name: '生命', tag: 'HP', color: '#ff391a', description: '承受伤害时消耗，归零时倒地。' },
    { name: '法力', tag: 'MP', color: '#28d6ff', description: '施展法术时消耗。' },
    { name: '行动点', tag: 'AP', color: '#45ee77', description: '移动、攻击和其他行动所需的资源。' },
  ],
}
