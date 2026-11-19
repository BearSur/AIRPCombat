'use strict';

/* ---------- 线性图标（24 网格，描边） ---------- */
const I = {
  sword: '<path d="M20 4l-1.2 4.2L10 17l-3-3 8.8-8.8z"/><path d="M5 12.5l6.5 6.5"/><path d="M7.5 16.5L4 20"/>',
  dagger: '<path d="M18.5 5.5L17.8 9 12 14.8 9.2 12 15 6.2z"/><path d="M7.5 10.5l6 6"/><path d="M10 14l-5 5"/>',
  axe: '<path d="M5 20L15.5 9.5"/><path d="M12.5 6.5c2-2.6 5.4-3.6 8-3 .6 2.6-.4 6-3 8z"/>',
  hammer: '<path d="M4 20l8.5-8.5"/><path d="M10.5 7.5l4-4 6 6-4 4z"/>',
  bow: '<path d="M5 4c8.5 0 15 6.5 15 15"/><path d="M5 4l15 15" opacity=".45"/><path d="M4 20L16 8M16 8h-3.5M16 8v3.5"/>',
  arrow: '<path d="M4 20L19 5"/><path d="M19 5h-5.5M19 5v5.5"/><path d="M4 20v-3.5M4 20h3.5"/>',
  volley: '<path d="M3 15L13 5M13 5H9M13 5v4"/><path d="M7 19L17 9M17 9h-4M17 9v4"/><path d="M11 21l9-9M20 12h-3.5M20 12v3.5"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  shield: '<path d="M12 3l7 2.8V11c0 4.8-3 8-7 10-4-2-7-5.2-7-10V5.8z"/>',
  bash: '<path d="M14 4l6 2.4V11c0 4-2.5 6.8-6 8.5-3.5-1.7-6-4.5-6-8.5V6.4z"/><path d="M2 9h3.5M2 13h3.5M3 17h3"/>',
  horn: '<path d="M4 10v4h3l7 4V6l-7 4z"/><path d="M17 9.5a3.5 3.5 0 010 5"/><path d="M19.5 7a7 7 0 010 10"/>',
  boots: '<path d="M8 3h5v9l6 3v5H6v-7l2-1.5z"/><path d="M6 17h13"/>',
  parry: '<path d="M5 5l14 14M19 5L5 19"/><path d="M4 8V4h4M20 8V4h-4"/><path d="M7 15l2 2M17 15l-2 2"/>',
  wind: '<path d="M3 8h10a3 3 0 10-3-3"/><path d="M3 12h15a3 3 0 11-3 3"/><path d="M3 16h7"/>',
  vine: '<path d="M5 20c0-6 3-9 7-10s7-4 7-7"/><path d="M9 13c-3 0-5-2-5-4 2 0 4 1 5 4z"/><path d="M14 9c0-2.5 1.5-4 4-4 0 2.5-1.5 4-4 4z"/>',
  heal: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M7.5 12h9"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  bolt: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
  flame: '<path d="M12 3c.8 3.6 5.5 5.6 5.5 10.5a5.5 5.5 0 01-11 0c0-2.6 1.6-3.8 2-6.3 1.6 1 2.6 2.6 2.7 4C12.7 9 12.6 6 12 3z"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
  moon: '<path d="M19.5 14.5A8 8 0 019.5 4.5a8 8 0 1010 10z"/>',
  spark: '<path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8z"/><path d="M19 2.5v3.5M17.25 4.25h3.5"/>',
  drop: '<path d="M12 3.5s6 6.6 6 10.8a6 6 0 01-12 0C6 10.1 12 3.5 12 3.5z"/>',
  eyeoff: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 20L20 4"/>',
  hand: '<path d="M4 12h10"/><path d="M10 7l5 5-5 5"/><path d="M19 4.5v15"/>',
  back: '<path d="M20 12H6"/><path d="M10 7l-5 5 5 5"/><path d="M20 7v10" opacity=".5"/>',
  whirl: '<path d="M19.5 12a7.5 7.5 0 11-2.6-5.7"/><path d="M19.5 3.5v4h-4"/><path d="M12 9.5v5M9.5 12h5" opacity=".6"/>',
  potion: '<path d="M10 3h4M10.5 3v5.2L6.3 15a4 4 0 003.4 6h4.6a4 4 0 003.4-6l-4.2-6.8V3"/><path d="M7.6 14.5h8.8"/>',
  bomb: '<circle cx="11" cy="14" r="6"/><path d="M15.2 9.8l2.6-2.6"/><path d="M19 3.5v1.8M21 5.5h-1.8M17.8 4.2l1 1"/>',
  scroll: '<path d="M7 4h11v12.5a3.5 3.5 0 01-3.5 3.5H6.5A2.5 2.5 0 014 17.5V16h11v1.5"/><path d="M7 4a2 2 0 00-2 2v10"/><path d="M10 8h5M10 11.5h5"/>',
  herb: '<path d="M5 19C5 10.5 10.5 5 19 5c0 8.5-5.5 14-14 14z"/><path d="M5 19l9-9"/>',
  rope: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="4"/><path d="M19.5 12c0 4 1.5 6 1.5 8"/>',
  key: '<circle cx="8" cy="8" r="4"/><path d="M11 11l9 9M16 16l2-2M18.5 18.5l2-2"/>',
  gem: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l-1.5 5L12 20l4.5-11L15 4"/>',
  coin: '<ellipse cx="12" cy="8" rx="7" ry="3"/><path d="M5 8v4c0 1.7 3.1 3 7 3s7-1.3 7-3V8"/><path d="M5 12v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4"/>',
  helm: '<path d="M5 15a7 7 0 0114 0v4h-4.5v-4h-5v4H5z"/><path d="M12 5v5"/>',
  armor: '<path d="M8 4l4 2 4-2 4 3-2 4v9H6v-9L4 7z"/><path d="M12 6v14"/>',
  gloves: '<path d="M7 21v-6l-2-4V7.5a1.2 1.2 0 012.4 0V10V5a1.2 1.2 0 012.4 0v5V4a1.2 1.2 0 012.4 0v6V5.5a1.2 1.2 0 012.4 0V14l-1.6 7z"/>',
  ring: '<circle cx="12" cy="14.5" r="5.5"/><path d="M9.5 7.5L12 4l2.5 3.5z"/>',
  amulet: '<path d="M5 3c0 5 3.5 8 7 9.5C15.5 11 19 8 19 3"/><path d="M12 13l3.5 3.5L12 20l-3.5-3.5z"/>',
  cloak: '<path d="M9 3h6l4.5 18h-15z"/><path d="M9 3c0 3 6 3 6 0"/><path d="M12 6v15" opacity=".5"/>',
  staff: '<path d="M6 21L16.5 7.5"/><circle cx="18" cy="5.5" r="2.5"/>',
  book: '<path d="M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5z"/><path d="M20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0z"/>',
  hourglass: '<path d="M6 3h12M6 21h12"/><path d="M7.5 3c0 5 4.5 6 4.5 9s-4.5 4-4.5 9M16.5 3c0 5-4.5 6-4.5 9s4.5 4 4.5 9"/><path d="M9.5 18.5h5"/>',
  feet: '<path d="M8 3.5c1.8 0 2.8 2 2.8 4.6S9.7 12 8 12 5.2 10.7 5.2 8.1 6.2 3.5 8 3.5z"/><path d="M6 14.5h4v1.8a2 2 0 01-4 0z"/><path d="M16 7.5c1.8 0 2.8 2 2.8 4.6S17.7 16 16 16s-2.8-1.3-2.8-3.9 1-4.6 2.8-4.6z"/><path d="M14 18.5h4v.3a2 2 0 01-4 0z"/>',
  skull: '<path d="M12 3a7.5 7.5 0 00-7.5 7.5c0 2.8 1.4 4.4 3 5.4V19h9v-3.1c1.6-1 3-2.6 3-5.4A7.5 7.5 0 0012 3z"/><circle cx="9" cy="11" r="1.6"/><circle cx="15" cy="11" r="1.6"/><path d="M10.5 19v-2M13.5 19v-2"/>',
};

/* ---------- 动作类型 ---------- */
const AT = {
  action:   { n: '动作',     c: 'act' },
  bonus:    { n: '附赠动作', c: 'bonus' },
  reaction: { n: '反应',     c: 'react' },
};

/* ---------- 状态 ---------- */
const ST = {
  guard:      { n: '守势',     ic: 'shield',  good: 1, d: '护甲 +2。' },
  blessed:    { n: '祝福',     ic: 'sun',     good: 1, d: '攻击命中 +10%。' },
  rally:      { n: '鼓舞',     ic: 'horn',    good: 1, d: '攻击命中 +10%。' },
  hidden:     { n: '隐匿',     ic: 'eyeoff',  good: 1, d: '下一次攻击命中 +20%。' },
  disengaged: { n: '撤离',     ic: 'back',    good: 1, d: '本回合移动不会引发借机攻击。' },
  hasted:     { n: '疾行',     ic: 'wind',    good: 1, d: '本回合移动距离增加。' },
  marked:     { n: '猎物印记', ic: 'target',  good: 0, d: '受到的攻击命中 +15%，伤害 +3。' },
  rooted:     { n: '缠绕',     ic: 'vine',    good: 0, d: '无法移动。' },
  stun:       { n: '眩晕',     ic: 'bolt',    good: 0, d: '跳过下一个回合。' },
  burning:    { n: '燃烧',     ic: 'flame',   good: 0, d: '回合开始时受到 3 点火焰伤害。' },
  poisoned:   { n: '中毒',     ic: 'drop',    good: 0, d: '回合开始时受到 2 点毒素伤害。' },
  chilled:    { n: '冰冻',     ic: 'snow',    good: 0, d: '移动距离减半。' },
};

/* ---------- 技能 ----------
   kind: attack | aoe | nova | heal | buff | debuff | self | teleport | charge | shove | passive
   range / radius 以格计（1 格 = 1.5 米）                                         */
const SK = {
  strike:   { n: '挥砍',     ic: 'sword',   a: 'action', kind: 'attack', range: 1, dmg: [7, 13], el: '劈砍', d: '用主手武器进行一次近战攻击。' },
  cleave:   { n: '横扫',     ic: 'whirl',   a: 'action', sp: 8, kind: 'nova', radius: 1, dmg: [6, 10], el: '劈砍', cd: 2, d: '旋身横斩，伤害周围 1 格内所有敌人。' },
  bash:     { n: '盾击',     ic: 'bash',    a: 'bonus',  sp: 6, kind: 'attack', range: 1, dmg: [3, 6], el: '钝击', status: 'stun', st: 1, cd: 3, d: '以盾猛击，命中后目标眩晕 1 回合。' },
  charge:   { n: '冲锋',     ic: 'boots',   a: 'action', sp: 12, kind: 'charge', range: 6, dmg: [9, 15], el: '劈砍', cd: 2, d: '冲向 9 米内的敌人并发动攻击，不消耗移动。' },
  rally:    { n: '战吼',     ic: 'horn',    a: 'bonus',  sp: 10, kind: 'buff', radius: 4, status: 'rally', st: 2, cd: 4, d: '6 米内的盟友获得「鼓舞」，持续 2 回合。' },
  riposte:  { n: '反击',     ic: 'parry',   a: 'reaction', kind: 'passive', d: '被近战攻击时，自动对攻击者反击一次。' },

  shoot:    { n: '射击',     ic: 'arrow',   a: 'action', kind: 'attack', range: 12, dmg: [6, 11], el: '穿刺', d: '用长弓进行一次远程攻击。' },
  volley:   { n: '箭雨',     ic: 'volley',  a: 'action', sp: 10, kind: 'aoe', range: 12, radius: 1, dmg: [5, 9], el: '穿刺', cd: 2, d: '向一片区域倾泻箭矢，伤害 1 格半径内所有敌人。' },
  mark:     { n: '猎人印记', ic: 'target',  a: 'bonus',  mp: 4, kind: 'debuff', range: 12, status: 'marked', st: 3, d: '标记一名敌人，使其更容易被命中且受到额外伤害。' },
  snare:    { n: '缠绕箭',   ic: 'vine',    a: 'action', mp: 6, kind: 'attack', range: 10, dmg: [3, 6], el: '穿刺', status: 'rooted', st: 2, cd: 2, d: '命中后藤蔓缠绕目标，使其 2 回合内无法移动。' },
  swift:    { n: '疾行',     ic: 'wind',    a: 'bonus',  sp: 5, kind: 'self', effect: 'dash', status: 'hasted', st: 1, d: '本回合移动距离增加一倍速度。' },
  overwatch:{ n: '警戒射击', ic: 'bow',     a: 'reaction', kind: 'passive', d: '敌人离开你的视线掩护时，可进行一次射击。' },

  hammer:   { n: '战锤',     ic: 'hammer',  a: 'action', kind: 'attack', range: 1, dmg: [6, 11], el: '钝击', d: '用战锤进行一次近战攻击。' },
  cure:     { n: '治疗之触', ic: 'heal',    a: 'action', mp: 8, kind: 'heal', range: 4, heal: [10, 16], d: '恢复 6 米内一名盟友的生命值。' },
  bless:    { n: '祝福',     ic: 'sun',     a: 'bonus',  mp: 10, kind: 'buff', radius: 5, status: 'blessed', st: 3, cd: 3, d: '7.5 米内的盟友获得「祝福」，持续 3 回合。' },
  smite:    { n: '圣光惩击', ic: 'bolt',    a: 'action', mp: 6, kind: 'attack', range: 1, dmg: [12, 20], el: '光耀', cd: 1, d: '灌注圣光的一击，造成大量光耀伤害。' },
  ward:     { n: '庇护之盾', ic: 'shield',  a: 'reaction', mp: 5, kind: 'passive', d: '9 米内盟友被攻击时，自动为其抵消 4 点伤害。' },

  firebolt: { n: '火焰箭',   ic: 'flame',   a: 'action', mp: 4, kind: 'attack', range: 10, dmg: [8, 14], el: '火焰', status: 'burning', st: 2, d: '射出一道火焰，命中后目标燃烧 2 回合。' },
  missile:  { n: '奥术飞弹', ic: 'spark',   a: 'action', mp: 8, kind: 'attack', range: 12, dmg: [10, 15], el: '力场', sure: 1, d: '三枚追踪飞弹，必定命中。' },
  frost:    { n: '冰霜新星', ic: 'snow',    a: 'action', mp: 12, kind: 'aoe', range: 8, radius: 2, dmg: [7, 12], el: '寒冷', status: 'chilled', st: 2, cd: 3, d: '在目标区域引爆寒霜，伤害并冻结 2 格半径内的敌人。' },
  venom:    { n: '毒刃',     ic: 'dagger',  a: 'action', sp: 5, kind: 'attack', range: 1, dmg: [5, 9], el: '穿刺', status: 'poisoned', st: 3, d: '淬毒匕首，命中后目标中毒 3 回合。' },
  shadow:   { n: '影步',     ic: 'moon',    a: 'bonus',  sp: 6, kind: 'teleport', range: 6, cd: 2, d: '瞬移到 9 米内一处可见的空地。' },
  counter:  { n: '法术反制', ic: 'book',    a: 'reaction', mp: 8, kind: 'passive', d: '敌人施法时可尝试打断。' },

  dash:     { n: '冲刺',     ic: 'feet',    a: 'action', kind: 'self', effect: 'dash', d: '本回合移动距离增加一倍速度。' },
  disengage:{ n: '撤离',     ic: 'back',    a: 'bonus',  sp: 3, kind: 'self', status: 'disengaged', st: 1, d: '本回合移动不会引发借机攻击。' },
  shove:    { n: '推撞',     ic: 'hand',    a: 'bonus',  kind: 'shove', range: 1, d: '将相邻敌人推开 1 格。' },
  hide:     { n: '躲藏',     ic: 'eyeoff',  a: 'bonus',  kind: 'self', status: 'hidden', st: 2, d: '进入隐匿，下一次攻击命中 +20%。' },
};
const GENERAL = ['dash', 'disengage', 'shove', 'hide'];

/* ---------- 物品 ---------- */
const IT = {
  potion:   { n: '治疗药水',     ic: 'potion', tint: 'hp', a: 'bonus', kind: 'self', hp: [10, 16], d: '饮用后恢复生命值。' },
  potion2:  { n: '高等治疗药水', ic: 'potion', tint: 'hp', a: 'bonus', kind: 'self', hp: [22, 30], q: 'rare', d: '饮用后恢复大量生命值。' },
  mana:     { n: '法力药剂',     ic: 'potion', tint: 'mp', a: 'bonus', kind: 'self', mp: [10, 10], d: '恢复 10 点魔力值。' },
  stamina:  { n: '精力合剂',     ic: 'potion', tint: 'sp', a: 'bonus', kind: 'self', sp: [15, 15], d: '恢复 15 点精力值。' },
  firebomb: { n: '火焰瓶',       ic: 'bomb',   a: 'action', kind: 'aoe', range: 6, radius: 1, dmg: [6, 10], el: '火焰', status: 'burning', st: 2, d: '投掷后爆燃，伤害并点燃 1 格半径内的敌人。' },
  antidote: { n: '解毒草',       ic: 'herb',   a: 'bonus', kind: 'self', cure: 'poisoned', d: '咀嚼后解除中毒。' },
  scroll:   { n: '迅捷卷轴',     ic: 'scroll', a: 'bonus', kind: 'self', effect: 'dash', q: 'rare', d: '诵读后本回合移动距离增加一倍。' },
  rope:     { n: '麻绳',         ic: 'rope',   kind: 'none', d: '15 米长的麻绳。战斗中无法使用。' },
};

/* ---------- 装备 ---------- */
const SLOTS = [
  ['main', '主手', 'sword'], ['off', '副手', 'shield'], ['ranged', '远程', 'bow'],
  ['head', '头部', 'helm'], ['body', '躯干', 'armor'], ['cloak', '披风', 'cloak'],
  ['hands', '手部', 'gloves'], ['feet', '足部', 'boots'], ['neck', '项链', 'amulet'],
  ['ring1', '戒指', 'ring'], ['ring2', '戒指', 'ring'],
];
const EQ = {
  longsword: { n: '老兵长剑',   ic: 'sword',  d: '劈砍 1d8+4' },
  oakshield: { n: '橡木鸢盾',   ic: 'shield', d: '护甲 +2' },
  xbow:      { n: '轻弩',       ic: 'bow',    d: '穿刺 1d8+1' },
  chain:     { n: '锁子甲',     ic: 'armor',  d: '护甲 16' },
  wolfcloak: { n: '狼皮斗篷',   ic: 'cloak',  q: 'rare', d: '寒冷抗性' },
  gaunt:     { n: '铁护手',     ic: 'gloves', d: '推撞成功率 +10%' },
  irongreave:{ n: '行军靴',     ic: 'boots',  d: '速度 +1.5 米' },
  sigring:   { n: '家徽戒指',   ic: 'ring',   q: 'rare', d: '魅力检定 +1' },

  longbow:   { n: '银叶长弓',   ic: 'bow',    q: 'rare', d: '穿刺 1d8+5，射程 18 米' },
  shortsword:{ n: '精灵短剑',   ic: 'dagger', d: '穿刺 1d6+3' },
  leather:   { n: '镶钉皮甲',   ic: 'armor',  d: '护甲 12 + 敏捷' },
  hood:      { n: '林行者兜帽', ic: 'helm',   d: '察觉 +2' },
  elfboots:  { n: '精灵之靴',   ic: 'boots',  q: 'epic', d: '移动无声，速度 +1.5 米' },
  leafamu:   { n: '叶脉护符',   ic: 'amulet', q: 'rare', d: '首次命中 +1d4' },

  warhammer: { n: '矮人战锤',   ic: 'hammer', q: 'rare', d: '钝击 1d8+3' },
  towershld: { n: '符文塔盾',   ic: 'shield', q: 'rare', d: '护甲 +2，法术豁免 +1' },
  plate:     { n: '半身板甲',   ic: 'armor',  d: '护甲 17' },
  ironhelm:  { n: '铁盔',       ic: 'helm',   d: '暴击免疫' },
  holysym:   { n: '圣徽',       ic: 'amulet', q: 'epic', d: '治疗量 +2' },

  oakstaff:  { n: '星纹法杖',   ic: 'staff',  q: 'epic', d: '法术伤害 +2' },
  knife:     { n: '淬毒匕首',   ic: 'dagger', d: '穿刺 1d4+3' },
  robe:      { n: '夜蓝长袍',   ic: 'cloak',  q: 'rare', d: '魔力上限 +6' },
  silkglove: { n: '丝绸手套',   ic: 'gloves', d: '巧手 +2' },
  moonring:  { n: '月石戒指',   ic: 'ring',   q: 'epic', d: '每回合首次施法 MP -1' },
  grimoire:  { n: '魔导书',     ic: 'book',   d: '已记录 14 个法术' },

  gem:       { n: '紫水晶',     ic: 'gem',    q: 'rare', d: '价值 120 金币' },
  key:       { n: '生锈钥匙',   ic: 'key',    d: '在废弃哨塔中找到。' },
  coins:     { n: '金币袋',     ic: 'coin',   d: '84 金币' },
};

/* ---------- 单位 ----------
   p: 头像在 Character.png 中的序号（4×2，从左到右、从上到下）                        */
const UNITS = [
  { id: 'ald', name: '艾德里克', cls: '人类 · 战士', lvl: 5, side: 'ally', p: 0, x: 6, y: 15,
    hp: [38, 52], mp: [8, 12], sp: [26, 40], ac: 18, speed: 6, hit: 6, abil: [17, 12, 16, 10, 12, 13],
    skills: ['strike', 'charge', 'cleave', 'bash', 'rally', 'riposte'],
    items: [['potion', 3], ['potion2', 1], ['stamina', 2], ['firebomb', 1], ['antidote', 1], ['rope', 1]],
    equip: { main: 'longsword', off: 'oakshield', ranged: 'xbow', body: 'chain', cloak: 'wolfcloak', hands: 'gaunt', feet: 'irongreave', ring1: 'sigring' },
    pack: ['coins', 'key'],
    status: [['guard', 3]] },
  { id: 'lys', name: '莉瑟兰', cls: '精灵 · 游侠', lvl: 5, side: 'ally', p: 1, x: 5, y: 17,
    hp: [34, 40], mp: [18, 24], sp: [30, 36], ac: 15, speed: 7, hit: 7, abil: [11, 18, 13, 12, 15, 10],
    skills: ['shoot', 'volley', 'snare', 'mark', 'swift', 'overwatch'],
    items: [['potion', 2], ['mana', 1], ['stamina', 1], ['scroll', 1]],
    equip: { main: 'shortsword', ranged: 'longbow', head: 'hood', body: 'leather', feet: 'elfboots', neck: 'leafamu' },
    pack: ['gem'],
    status: [['blessed', 3], ['hidden', 2]] },
  { id: 'brm', name: '布罗姆', cls: '矮人 · 牧师', lvl: 5, side: 'ally', p: 2, x: 8, y: 16,
    hp: [46, 48], mp: [22, 40], sp: [14, 28], ac: 17, speed: 5, hit: 5, abil: [14, 9, 16, 11, 17, 12],
    skills: ['hammer', 'smite', 'cure', 'bless', 'ward'],
    items: [['potion', 1], ['mana', 2], ['antidote', 2]],
    equip: { main: 'warhammer', off: 'towershld', head: 'ironhelm', body: 'plate', neck: 'holysym' },
    pack: ['coins'],
    status: [] },
  { id: 'ser', name: '塞拉', cls: '人类 · 术士', lvl: 5, side: 'ally', p: 3, x: 4, y: 16,
    hp: [17, 30], mp: [34, 46], sp: [12, 24], ac: 13, speed: 6, hit: 6, abil: [8, 15, 12, 14, 11, 18],
    skills: ['firebolt', 'missile', 'frost', 'venom', 'shadow', 'counter'],
    items: [['potion', 1], ['mana', 2], ['firebomb', 2]],
    equip: { main: 'oakstaff', off: 'knife', body: 'robe', hands: 'silkglove', ring1: 'moonring' },
    pack: ['grimoire', 'gem'],
    status: [['poisoned', 3]] },

  { id: 'gruk', name: '獠牙 格鲁克', cls: '兽人 · 狂战士', lvl: 4, side: 'foe', p: 4, x: 8, y: 11,
    hp: [44, 44], ac: 14, speed: 6, dmg: [7, 12], status: [] },
  { id: 'grosh', name: '格罗什', cls: '兽人 · 掠夺者', lvl: 3, side: 'foe', p: 5, x: 5, y: 10,
    hp: [31, 38], ac: 13, speed: 6, dmg: [6, 10], status: [['burning', 1]] },
  { id: 'veil', name: '蒙面人', cls: '人类 · 刺客', lvl: 4, side: 'foe', p: 6, x: 11, y: 10,
    hp: [26, 26], ac: 15, speed: 7, dmg: [5, 11], status: [['hidden', 2]] },
  { id: 'varg', name: '疤脸 瓦尔格', cls: '半兽人 · 头目', lvl: 6, side: 'foe', p: 7, x: 10, y: 12,
    hp: [58, 62], ac: 16, speed: 5, dmg: [8, 14], status: [] },
];

const INITIATIVE = ['ald', 'gruk', 'lys', 'veil', 'ser', 'brm', 'varg', 'grosh'];
