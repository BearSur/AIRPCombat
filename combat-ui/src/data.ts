import type { IconName } from './icons'

export const MAP = {
  src: './map.png',
  width: 1080,
  height: 1620,
  cell: 54,
  cols: 20,
  rows: 30,
  name: '落叶林小径',
} as const

export type Side = 'ally' | 'enemy'
export type Cost = 'action' | 'bonus' | 'reaction' | 'free'
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic'

export const COST_LABEL: Record<Cost, string> = {
  action: '动作',
  bonus: '附赠动作',
  reaction: '反应',
  free: '自由',
}

export const RARITY_LABEL: Record<Rarity, string> = {
  common: '普通',
  uncommon: '优良',
  rare: '稀有',
  epic: '史诗',
}

export interface Condition {
  id: string
  name: string
  icon: IconName
  kind: 'buff' | 'debuff'
  rounds?: number
  source: string
  text: string
  concentration?: boolean
}

export interface Skill {
  id: string
  name: string
  icon: IconName
  group: string
  cost: Cost
  /** 施放距离，单位为格（5 尺）；0 表示自身。 */
  range: number
  area?: { shape: 'circle' | 'self'; radius: number }
  slot?: number
  dice?: string
  save?: string
  damage?: string
  text: string
  cooldown?: number
}

export interface Item {
  id: string
  name: string
  icon: IconName
  count: number
  cost: Cost
  rarity: Rarity
  text: string
  range?: number
  area?: { shape: 'circle'; radius: number }
}

export interface Gear {
  slot: string
  name: string
  icon: IconName
  rarity: Rarity
  stats: string
  text: string
}

export interface Unit {
  id: string
  name: string
  epithet: string
  title: string
  level: number
  side: Side
  sigil: IconName
  /** 纹章底色。 */
  tincture: string
  hp: number
  maxHp: number
  tempHp: number
  ac: number
  speed: number
  moved: number
  initiative: number
  pos: { x: number; y: number }
  abilities: [number, number, number, number, number, number]
  proficiency: number
  spellDc?: number
  slots?: { level: number; used: number; total: number }[]
  economy: { action: boolean; bonus: boolean; reaction: boolean }
  conditions: Condition[]
  resist?: string[]
  skills: Skill[]
  items: Item[]
  gear: Gear[]
}

export const ABILITY_NAMES = ['力量', '敏捷', '体质', '智力', '感知', '魅力'] as const

const bless: Condition = {
  id: 'bless',
  name: '祝福术',
  icon: 'star',
  kind: 'buff',
  rounds: 7,
  source: '布兰·铁砧',
  text: '攻击检定与豁免检定额外加 1d4。',
}

export const UNITS: Unit[] = [
  {
    id: 'seraphine',
    name: '赛勒丝',
    epithet: '余烬之女',
    title: '提夫林术士',
    level: 5,
    side: 'ally',
    sigil: 'flame',
    tincture: '#6E2A3A',
    hp: 22,
    maxHp: 32,
    tempHp: 5,
    ac: 13,
    speed: 30,
    moved: 0,
    initiative: 19,
    pos: { x: 6, y: 19 },
    abilities: [8, 14, 14, 10, 12, 18],
    proficiency: 3,
    spellDc: 15,
    slots: [
      { level: 1, used: 2, total: 4 },
      { level: 2, used: 1, total: 3 },
      { level: 3, used: 0, total: 2 },
    ],
    economy: { action: true, bonus: true, reaction: true },
    conditions: [
      bless,
      {
        id: 'mage-armor',
        name: '法师护甲',
        icon: 'shield',
        kind: 'buff',
        source: '自身法术',
        text: '未着甲时护甲等级为 13 + 敏捷调整值，持续 8 小时。',
      },
      {
        id: 'false-life',
        name: '虚假生命',
        icon: 'heart',
        kind: 'buff',
        source: '自身法术',
        text: '获得 5 点临时生命值，持续 1 小时。',
      },
      {
        id: 'singed',
        name: '烟熏',
        icon: 'smoke',
        kind: 'debuff',
        rounds: 1,
        source: '地精头目的炼金之火',
        text: '下一次感知（察觉）检定具有劣势。',
      },
    ],
    resist: ['火焰'],
    skills: [
      { id: 'firebolt', name: '火焰箭', icon: 'flame', group: '戏法', cost: 'action', range: 24, dice: '+7 命中', damage: '2d10 火焰', text: '向一个生物投出火焰微粒。若目标为易燃物且未被穿戴或携带，则会被点燃。' },
      { id: 'prestidigitation', name: '魔法伎俩', icon: 'feather', group: '戏法', cost: 'action', range: 2, text: '一个无伤大雅的小把戏：点燃蜡烛、清洁衣物，或在掌心燃起一簇温暖的火光。' },
      { id: 'magic-missile', name: '魔法飞弹', icon: 'darts', group: '一环', cost: 'action', range: 24, slot: 1, damage: '3 × (1d4+1) 力场', text: '三支闪光飞镖自动命中你能看见的目标，可以分给同一或不同的生物。' },
      { id: 'shield', name: '护盾术', icon: 'shield', group: '一环', cost: 'reaction', range: 0, slot: 1, text: '被攻击命中时施放。直到你下回合开始，护甲等级 +5，且免疫魔法飞弹。' },
      { id: 'misty-step', name: '迷踪步', icon: 'mist', group: '二环', cost: 'bonus', range: 6, slot: 2, text: '被银色薄雾包裹，传送至 30 尺内一个你能看见的未占据位置。' },
      { id: 'scorching-ray', name: '灼热射线', icon: 'bolt', group: '二环', cost: 'action', range: 24, slot: 2, dice: '+7 命中', damage: '3 × 2d6 火焰', text: '射出三道火焰射线，每道分别进行远程法术攻击。' },
      { id: 'fireball', name: '火球术', icon: 'burst', group: '三环', cost: 'action', range: 30, area: { shape: 'circle', radius: 4 }, slot: 3, save: '敏捷 DC 15', damage: '8d6 火焰', text: '一点明亮的光芒射向指定位置，随即爆裂成一团咆哮的火焰。豁免成功伤害减半。' },
      { id: 'quicken', name: '瞬发法术', icon: 'hourglass', group: '超魔', cost: 'free', range: 0, text: '消耗 2 点术法点，将一个施法时间为一个动作的法术改为附赠动作施放。', cooldown: 0 },
    ],
    items: [
      { id: 'potion', name: '治疗药水', icon: 'potion', count: 3, cost: 'bonus', rarity: 'common', text: '恢复 2d4 + 2 点生命值。' },
      { id: 'potion-greater', name: '高等治疗药水', icon: 'potion', count: 1, cost: 'bonus', rarity: 'uncommon', text: '恢复 4d4 + 4 点生命值。' },
      { id: 'alch-fire', name: '炼金之火', icon: 'flask', count: 2, cost: 'action', rarity: 'common', range: 4, text: '投掷后碎裂，目标每回合开始时受到 1d4 火焰伤害，直到被扑灭。' },
      { id: 'smoke', name: '烟幕弹', icon: 'smoke', count: 1, cost: 'action', rarity: 'uncommon', range: 6, area: { shape: 'circle', radius: 2 }, text: '在落点产生 10 尺半径的浓烟，区域内严重遮蔽，持续 1 分钟。' },
      { id: 'scroll-counter', name: '卷轴：反制法术', icon: 'scroll', count: 1, cost: 'reaction', rarity: 'rare', text: '打断一个正在施放的法术。三环或更低的法术自动失败。' },
      { id: 'holy-water', name: '圣水', icon: 'drop', count: 2, cost: 'action', rarity: 'common', range: 4, text: '对邪魔或亡灵造成 2d6 光耀伤害。' },
      { id: 'caltrops', name: '铁蒺藜', icon: 'star', count: 1, cost: 'action', rarity: 'common', range: 1, text: '覆盖 5 尺见方区域，进入者需进行敏捷豁免。' },
      { id: 'rations', name: '旅行口粮', icon: 'leaf', count: 4, cost: 'free', rarity: 'common', text: '一日份干粮。战斗中无用，但总比没有好。' },
    ],
    gear: [
      { slot: '主手', name: '灰烬橡木法杖', icon: 'staff', rarity: 'uncommon', stats: '法术攻击 +1', text: '杖头嵌着一块从未冷却的煤。' },
      { slot: '副手', name: '空', icon: 'hand', rarity: 'common', stats: '—', text: '腾出一只手，用于施法的姿势成分。' },
      { slot: '头部', name: '旅者兜帽', icon: 'helm', rarity: 'common', stats: '—', text: '沾满秋叶的旧兜帽。' },
      { slot: '身体', name: '朱砂丝织法袍', icon: 'cloak', rarity: 'rare', stats: '火焰抗性', text: '用火蜥蜴的鳞片丝线缝制。' },
      { slot: '颈部', name: '余烬护符', icon: 'amulet', rarity: 'rare', stats: '法术豁免 DC +1', text: '据说曾属于一位被放逐的炼狱公爵。' },
      { slot: '戒指', name: '守护指环', icon: 'ring', rarity: 'uncommon', stats: '护甲等级 +1', text: '内圈刻着一行褪色的誓言。' },
      { slot: '戒指', name: '空', icon: 'ring', rarity: 'common', stats: '—', text: '' },
      { slot: '足部', name: '精灵软靴', icon: 'boots', rarity: 'uncommon', stats: '潜行优势', text: '踏在落叶上也悄无声息。' },
    ],
  },
  {
    id: 'aileen',
    name: '艾琳',
    epithet: '灰鬃誓卫',
    title: '人类圣武士',
    level: 5,
    side: 'ally',
    sigil: 'sun',
    tincture: '#2F4A6B',
    hp: 44,
    maxHp: 52,
    tempHp: 0,
    ac: 18,
    speed: 30,
    moved: 0,
    initiative: 12,
    pos: { x: 6, y: 15 },
    abilities: [17, 10, 15, 8, 12, 16],
    proficiency: 3,
    spellDc: 14,
    slots: [
      { level: 1, used: 1, total: 4 },
      { level: 2, used: 0, total: 2 },
    ],
    economy: { action: true, bonus: true, reaction: true },
    conditions: [bless, { id: 'aura', name: '守护灵光', icon: 'sun', kind: 'buff', source: '自身特性', text: '10 尺内友方的豁免检定 +3。' }],
    skills: [
      { id: 'longsword', name: '长剑', icon: 'sword', group: '武器', cost: 'action', range: 1, dice: '+6 命中', damage: '1d8+3 挥砍', text: '两次攻击。' },
      { id: 'smite', name: '神圣斩击', icon: 'sun', group: '一环', cost: 'free', range: 1, slot: 1, damage: '+2d8 光耀', text: '近战命中后消耗法术位，造成额外光耀伤害。' },
      { id: 'lay-hands', name: '圣疗', icon: 'hand', group: '职业特性', cost: 'action', range: 1, text: '从 25 点治疗池中恢复生命值。' },
      { id: 'shield-faith', name: '虔诚护盾', icon: 'shield', group: '一环', cost: 'bonus', range: 12, slot: 1, text: '护甲等级 +2，需要专注。' },
    ],
    items: [{ id: 'potion', name: '治疗药水', icon: 'potion', count: 2, cost: 'bonus', rarity: 'common', text: '恢复 2d4 + 2 点生命值。' }],
    gear: [
      { slot: '主手', name: '誓约长剑', icon: 'sword', rarity: 'uncommon', stats: '+1 命中与伤害', text: '' },
      { slot: '副手', name: '橡木鸢盾', icon: 'shield', rarity: 'common', stats: '护甲等级 +2', text: '' },
      { slot: '身体', name: '板条甲', icon: 'armor', rarity: 'common', stats: '护甲等级 16', text: '' },
    ],
  },
  {
    id: 'victor',
    name: '维克托',
    epithet: '林间猎鹰',
    title: '半精灵游侠',
    level: 5,
    side: 'ally',
    sigil: 'bow',
    tincture: '#3D5A3A',
    hp: 31,
    maxHp: 41,
    tempHp: 0,
    ac: 15,
    speed: 35,
    moved: 0,
    initiative: 16,
    pos: { x: 3, y: 18 },
    abilities: [12, 18, 14, 10, 15, 9],
    proficiency: 3,
    spellDc: 13,
    slots: [{ level: 1, used: 2, total: 4 }, { level: 2, used: 0, total: 2 }],
    economy: { action: true, bonus: true, reaction: true },
    conditions: [bless, { id: 'mark', name: '猎人印记', icon: 'eye', kind: 'buff', rounds: 58, source: '自身法术', text: '对标记目标的武器伤害 +1d6。', concentration: true }],
    skills: [
      { id: 'longbow', name: '长弓', icon: 'bow', group: '武器', cost: 'action', range: 30, dice: '+9 命中', damage: '1d8+4 穿刺', text: '两次攻击。' },
      { id: 'hunters-mark', name: '猎人印记', icon: 'eye', group: '一环', cost: 'bonus', range: 18, slot: 1, text: '标记一个目标。' },
    ],
    items: [],
    gear: [{ slot: '主手', name: '紫杉长弓', icon: 'bow', rarity: 'common', stats: '—', text: '' }],
  },
  {
    id: 'bran',
    name: '布兰',
    epithet: '铁砧之子',
    title: '矮人牧师',
    level: 5,
    side: 'ally',
    sigil: 'hammer',
    tincture: '#5A4320',
    hp: 9,
    maxHp: 43,
    tempHp: 0,
    ac: 18,
    speed: 25,
    moved: 0,
    initiative: 9,
    pos: { x: 5, y: 21 },
    abilities: [14, 8, 16, 10, 17, 11],
    proficiency: 3,
    spellDc: 14,
    slots: [{ level: 1, used: 3, total: 4 }, { level: 2, used: 1, total: 3 }, { level: 3, used: 1, total: 2 }],
    economy: { action: true, bonus: true, reaction: true },
    conditions: [
      { id: 'bless-conc', name: '专注：祝福术', icon: 'star', kind: 'buff', rounds: 7, source: '自身法术', text: '正在维持祝福术。受到伤害时需进行体质豁免。', concentration: true },
      { id: 'poison', name: '中毒', icon: 'drop', kind: 'debuff', rounds: 2, source: '座狼撕咬', text: '攻击检定和属性检定具有劣势。' },
    ],
    skills: [
      { id: 'warhammer', name: '战锤', icon: 'hammer', group: '武器', cost: 'action', range: 1, dice: '+5 命中', damage: '1d8+2 钝击', text: '' },
      { id: 'healing-word', name: '治愈真言', icon: 'heart', group: '一环', cost: 'bonus', range: 12, slot: 1, text: '恢复 1d4 + 3 生命值。' },
    ],
    items: [],
    gear: [{ slot: '主手', name: '符文战锤', icon: 'hammer', rarity: 'uncommon', stats: '+1', text: '' }],
  },
  {
    id: 'boss',
    name: '格里克',
    epithet: '断牙酋长',
    title: '地精头目',
    level: 4,
    side: 'enemy',
    sigil: 'skull',
    tincture: '#4A2620',
    hp: 21,
    maxHp: 36,
    tempHp: 0,
    ac: 17,
    speed: 30,
    moved: 0,
    initiative: 11,
    pos: { x: 10, y: 8 },
    abilities: [12, 14, 12, 10, 8, 10],
    proficiency: 2,
    economy: { action: true, bonus: true, reaction: true },
    conditions: [{ id: 'burning', name: '灼烧', icon: 'flame', kind: 'debuff', rounds: 2, source: '赛勒丝的火焰箭', text: '回合开始时受到 1d4 火焰伤害。' }],
    skills: [{ id: 'scimitar', name: '弯刀', icon: 'sword', group: '武器', cost: 'action', range: 1, dice: '+4 命中', damage: '1d6+2 挥砍', text: '两次攻击。' }],
    items: [],
    gear: [],
  },
  {
    id: 'archer-a',
    name: '地精弓手',
    epithet: '甲',
    title: '地精弓手',
    level: 1,
    side: 'enemy',
    sigil: 'arrow',
    tincture: '#4A2620',
    hp: 7,
    maxHp: 7,
    tempHp: 0,
    ac: 13,
    speed: 30,
    moved: 0,
    initiative: 17,
    pos: { x: 13, y: 5 },
    abilities: [8, 14, 10, 10, 8, 8],
    proficiency: 2,
    economy: { action: true, bonus: true, reaction: true },
    conditions: [{ id: 'cover', name: '半身掩护', icon: 'shield', kind: 'buff', source: '岩石', text: '护甲等级与敏捷豁免 +2。' }],
    skills: [{ id: 'shortbow', name: '短弓', icon: 'bow', group: '武器', cost: 'action', range: 16, dice: '+4 命中', damage: '1d6+2 穿刺', text: '' }],
    items: [],
    gear: [],
  },
  {
    id: 'worg',
    name: '座狼',
    epithet: '灰脊',
    title: '巨型座狼',
    level: 2,
    side: 'enemy',
    sigil: 'paw',
    tincture: '#3A3530',
    hp: 26,
    maxHp: 26,
    tempHp: 0,
    ac: 13,
    speed: 50,
    moved: 0,
    initiative: 14,
    pos: { x: 8, y: 12 },
    abilities: [16, 13, 13, 7, 11, 8],
    proficiency: 2,
    economy: { action: true, bonus: true, reaction: true },
    conditions: [],
    skills: [{ id: 'bite', name: '撕咬', icon: 'paw', group: '天生武器', cost: 'action', range: 1, dice: '+5 命中', damage: '2d6+3 穿刺', text: '目标需通过力量豁免，否则倒地。' }],
    items: [],
    gear: [],
  },
  {
    id: 'bugbear',
    name: '熊地精',
    epithet: '蛮颅',
    title: '熊地精蛮兵',
    level: 3,
    side: 'enemy',
    sigil: 'axe',
    tincture: '#4A2620',
    hp: 27,
    maxHp: 27,
    tempHp: 0,
    ac: 16,
    speed: 30,
    moved: 0,
    initiative: 7,
    pos: { x: 11, y: 11 },
    abilities: [15, 14, 13, 8, 11, 9],
    proficiency: 2,
    economy: { action: true, bonus: true, reaction: true },
    conditions: [{ id: 'prone', name: '倒地', icon: 'chain', kind: 'debuff', source: '艾琳的盾击', text: '近战攻击对其具有优势，起身需要一半移动力。' }],
    skills: [{ id: 'morningstar', name: '晨星锤', icon: 'axe', group: '武器', cost: 'action', range: 2, dice: '+4 命中', damage: '2d8+2 穿刺', text: '' }],
    items: [],
    gear: [],
  },
  {
    id: 'archer-b',
    name: '地精弓手',
    epithet: '乙',
    title: '地精弓手',
    level: 1,
    side: 'enemy',
    sigil: 'arrow',
    tincture: '#4A2620',
    hp: 3,
    maxHp: 7,
    tempHp: 0,
    ac: 13,
    speed: 30,
    moved: 0,
    initiative: 5,
    pos: { x: 14, y: 14 },
    abilities: [8, 14, 10, 10, 8, 8],
    proficiency: 2,
    economy: { action: true, bonus: true, reaction: true },
    conditions: [{ id: 'frightened', name: '恐慌', icon: 'skull', kind: 'debuff', rounds: 1, source: '战场', text: '能看见恐惧来源时攻击检定具有劣势。' }],
    skills: [{ id: 'shortbow', name: '短弓', icon: 'bow', group: '武器', cost: 'action', range: 16, dice: '+4 命中', damage: '1d6+2 穿刺', text: '' }],
    items: [],
    gear: [],
  },
]

export const ROUND_START = 3

/** 同名敌人用甲乙区分。 */
export const label = (u: Unit) => (u.side === 'enemy' && u.epithet.length === 1 ? `${u.name}${u.epithet}` : u.name)

export function mod(score: number) {
  const m = Math.floor((score - 10) / 2)
  return m >= 0 ? `+${m}` : `${m}`
}
