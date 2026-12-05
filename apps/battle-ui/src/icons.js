import '../data.js';

export const ICONS = globalThis.AIRPCombatIcons;

export const TABS = [
  ['skills', '技能'], ['reactions', '反应'], ['items', '物品'], ['equipments', '装备'], ['buffs', '效果'],
];
export const DEFAULT_ICONS = { skills: 'spark', reactions: 'shield', items: 'potion', equipments: 'armor', buffs: 'bolt' };
export const REACTION_POLICY_ORDER = ['auto', 'ask', 'off'];
export const REACTION_POLICY_META = {
  auto: { short: '自动', full: '自动' },
  ask: { short: '询问', full: '每次询问' },
  off: { short: '关闭', full: '关闭' },
};
export const STANDARD_RESOURCES = new Set(['HP', 'MP', 'SP', 'MOVE', 'ACTION', 'BONUS_ACTION', 'REACTION', 'SHIELD']);
export const BUFF_CATEGORIES = { buff: '增益', debuff: '减益', passive: '被动', special: '特殊' };
export const BUFF_CATEGORY_ICONS = { buff: 'shield', debuff: 'flame', passive: 'sun', special: 'spark' };
export const BUFF_SOURCES = { physical: '物理', magic: '魔法', mental: '精神', environment: '环境' };
export const ACTION_COST_LABELS = { ACTION: '动作', BONUS_ACTION: '附赠动作', REACTION: '反应' };
export const SETTLE_REASON_PRESETS = ['双方停手', '战术撤退', '剧情转折'];
export const STATS = [
  ['strength', '力量'], ['dexterity', '敏捷'], ['constitution', '体质'],
  ['intelligence', '智力'], ['wisdom', '感知'], ['charisma', '魅力'],
  ['armorClass', '护甲'], ['speedCells', '速度'],
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

export const own = (table, key) => Object.hasOwn(table, key) ? table[key] : undefined;

export const icon = (key, fallback = 'spark') =>
  `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${own(ICONS, key) ?? ICONS[fallback]}</svg>`;

export const buffIconKey = buff => own(ICONS, buff.iconKey) ? buff.iconKey
  : own(BUFF_CATEGORY_ICONS, buff.category) ?? DEFAULT_ICONS.buffs;

export const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
