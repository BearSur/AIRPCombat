import type { BuffInstanceOptions } from '../Unit/BuffInstance.js';
import type { EquipmentOptions } from '../Unit/equipment.js';
import type { ItemOptions } from '../Unit/item.js';
import type { SkillOptions } from '../Unit/skill.js';
import type { Stats } from '../Unit/Unit.js';

type RuleText = Readonly<Record<string, string>>;

interface IconDefinition {
    readonly iconKey: string;
}

type SkillDefinition = Omit<SkillOptions, 'id' | 'definitionId' | 'effect' | 'specialRules'> & IconDefinition & {
    readonly effect: RuleText;
    readonly specialRules?: RuleText;
};

type ItemDefinition = Omit<ItemOptions, 'id' | 'definitionId' | 'count' | 'effect' | 'specialRules'> & IconDefinition & {
    readonly effect?: RuleText;
    readonly specialRules?: RuleText;
};

type EquipmentDefinition = Omit<EquipmentOptions, 'id' | 'definitionId' | 'isEquipped' | 'effect' | 'specialRules'> & IconDefinition & {
    readonly effect?: RuleText;
    readonly specialRules?: RuleText;
};

type BuffDefinition = Pick<BuffInstanceOptions, 'name' | 'description'> & IconDefinition & {
    readonly effect: RuleText;
};

const skills = {
    'longsword-attack': {
        name: '长剑攻击', iconKey: 'sword', type: '主动', description: '挥剑攻击相邻敌人。', target: '一名敌人', range: '1 格',
        cost: '1 ACTION', targeting: { mode: 'unit' },
        effect: { 攻击: '掷 1d20+4 对目标 AC，命中后掷 1d8+2 点物理伤害。' },
    },
    'shield-bash': {
        name: '盾击', iconKey: 'bash', type: '主动', description: '用盾牌攻击并推开敌人。', target: '一名敌人', range: '1 格',
        cost: '1 ACTION', targeting: { mode: 'unit' },
        effect: {
            攻击: '掷 1d20+4 对目标 AC，命中后掷 1d4+2 点物理伤害。',
            推开: '命中后将目标沿远离战士的方向推开 1 格；目标格越界、被存活角色占用或高度差超过 1 时不推动，伤害仍生效。',
        },
    },
    'flame-spell': {
        name: '火焰术', iconKey: 'flame', type: '主动', description: '以火焰攻击并点燃一个目标。', target: '一名敌人', range: '不超过 6 格',
        cost: '1 ACTION 和 3 MP；未命中仍消耗', targeting: { mode: 'unit' },
        effect: {
            攻击: '掷 1d20+4 对目标 AC，命中后掷 1d6+2 点火焰伤害。',
            燃烧: '命中且目标仍存活时添加燃烧：definitionId=burning，remainingRounds=2，sourceId 为法师 ID；所属角色每次 turn_start 受到固定 1 点 HP 伤害，每次 turn_end 轮数减 1，到 0 移除。同来源再次点燃只刷新为 2 轮，不叠加。',
        },
    },
    'slow-spell': {
        name: '减速术', iconKey: 'snow', type: '主动', description: '限制一个目标的移动。', target: '一名敌人', range: '不超过 5 格',
        cost: '1 ACTION 和 2 MP；抵抗成功仍消耗', targeting: { mode: 'unit' },
        effect: {
            豁免: '目标掷 1d20+1，总值达到 12 则抵抗；否则添加减速。',
            减速: 'definitionId=slowed，remainingRounds=2，sourceId 为法师 ID；存在时每次 turn_start 只恢复 2 MOVE；每次 turn_end 轮数减 1，到 0 移除。同来源刷新为 2 轮，不叠加。',
        },
    },
    'staff-strike': {
        name: '法杖敲击', iconKey: 'staff', type: '主动', description: '没有魔力时也能近战。', target: '一名敌人', range: '1 格',
        cost: '1 ACTION', targeting: { mode: 'unit' },
        effect: { 攻击: '掷 1d20+2 对目标 AC，命中后掷 1d4 点物理伤害。' },
    },
    'dagger-strike': {
        name: '短刀攻击', iconKey: 'dagger', type: '主动', description: '贴近敌人后刺击。', target: '一名敌人', range: '1 格',
        cost: '1 ACTION', targeting: { mode: 'unit' },
        effect: { 攻击: '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害。' },
    },
    'shortbow-shot': {
        name: '短弓射击', iconKey: 'bow', type: '主动', description: '从远处射击敌人。', target: '一名敌人', range: '2～7 格',
        cost: '1 ACTION', targeting: { mode: 'unit' },
        effect: { 攻击: '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害；贴身距离 1 时不能使用。' },
    },
} satisfies Readonly<Record<string, SkillDefinition>>;

interface UnitDefinition {
    readonly name: string;
    readonly level?: number;
    readonly portraitKey: string;
    readonly stats: Stats;
    readonly maxHp: number;
    readonly maxMp?: number;
    readonly skillIds: readonly (keyof typeof skills)[];
    readonly items?: readonly { definitionId: keyof typeof items; count?: number }[];
    readonly equipments?: readonly { definitionId: keyof typeof equipments; isEquipped?: boolean }[];
}

const units = {
    warrior: {
        name: '战士', level: 3, portraitKey: 'garion-0076', maxHp: 28,
        stats: { strength: 15, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 11, charisma: 10, armorClass: 16, speedCells: 4 },
        skillIds: ['longsword-attack', 'shield-bash'],
    },
    mage: {
        name: '法师', level: 3, portraitKey: 'garion-0058', maxHp: 18, maxMp: 10,
        stats: { strength: 8, dexterity: 14, constitution: 12, intelligence: 15, wisdom: 12, charisma: 10, armorClass: 12, speedCells: 4 },
        skillIds: ['flame-spell', 'slow-spell', 'staff-strike'],
    },
    'goblin-bruiser': {
        name: '哥布林打手', level: 2, portraitKey: 'garion-0091', maxHp: 20,
        stats: { strength: 12, dexterity: 14, constitution: 13, intelligence: 8, wisdom: 10, charisma: 8, armorClass: 13, speedCells: 4 },
        skillIds: ['dagger-strike'],
    },
    'goblin-archer': {
        name: '哥布林弓手', level: 2, portraitKey: 'garion-0047', maxHp: 14,
        stats: { strength: 8, dexterity: 13, constitution: 11, intelligence: 8, wisdom: 10, charisma: 8, armorClass: 13, speedCells: 4 },
        skillIds: ['shortbow-shot'],
    },
} satisfies Readonly<Record<string, UnitDefinition>>;

export type UnitDefinitionId = keyof typeof units;

const items = {
    'healing-potion': {
        name: '治疗药水', iconKey: 'potion', description: '饮用后恢复生命值。',
        targeting: { mode: 'unit' },
        effect: { 治疗: '恢复饮用者20点HP。' },
        specialRules: { 使用方式: '自己饮用或喂给相邻单位。', 使用代价: '消耗一个动作。', 物品消耗: '使用后数量减少1。' },
    },
} satisfies Readonly<Record<string, ItemDefinition>>;

const equipments = {
    'flame-sword': {
        name: '烈焰剑', iconKey: 'sword', type: '剑', slot: '主手', description: '剑刃蕴含火焰力量。',
        effect: { 火焰伤害: '穿戴时，使用此剑命中目标额外造成1d6点火焰伤害。' },
        specialRules: { 穿戴要求: '需要军用武器熟练。' },
    },
} satisfies Readonly<Record<string, EquipmentDefinition>>;

export const contentCatalog: {
    readonly units: Readonly<Record<string, UnitDefinition>> & Readonly<Record<UnitDefinitionId, UnitDefinition>>;
    readonly skills: Readonly<Record<string, SkillDefinition>> & Readonly<Record<keyof typeof skills, SkillDefinition>>;
    readonly buffs: Readonly<Record<string, BuffDefinition>>;
    readonly items: Readonly<Record<string, ItemDefinition>> & Readonly<Record<keyof typeof items, ItemDefinition>>;
    readonly equipments: Readonly<Record<string, EquipmentDefinition>> & Readonly<Record<keyof typeof equipments, EquipmentDefinition>>;
} = {
    units,
    skills,
    buffs: {
        burning: {
            name: '燃烧', iconKey: 'flame', description: '回合开始时受到火焰伤害。',
            effect: { 回合开始: '所属角色存活时，每次 turn_start 受到固定 1 点火焰伤害。' },
        },
        slowed: {
            name: '减速', iconKey: 'snow', description: '回合开始时获得的移动力减少。',
            effect: { 移动力: 'advance_phase 从 turn_start 推进到 acting 时自动将 MOVE 上限限制为 2。' },
        },
        defending: {
            name: '防御姿态', iconKey: 'shield', description: '收紧架势专注防护，等待反击时机。',
            effect: { 防御: '基础 AC +2（或所受直接伤害减免 25%，向下取整），持续至所属角色下次 turn_start；期间相邻敌方近战攻击未命中或擦伤时，可消耗 1 REACTION 以普攻反击。' },
        },
        focused: {
            name: '专注蓄力', iconKey: 'target', description: '稳住重心凝神蓄力，强化本回合下一次攻击。',
            effect: { 蓄力: '本回合内下一次攻击检定 +2，命中后最终伤害 +25%（向下取整，至少 +1）；攻击结算后或本回合结束时移除。' },
        },
        channeling: {
            name: '吟唱蓄势',
            iconKey: 'spark',
            description: '正在凝聚跨回合技能的力量，准备在下次行动时释放。',
            effect: { 吟唱: '持续凝聚大招力量，于指定时机释放；期间受到打断反应或强控时吟唱中断。' },
        },
    },
    items,
    equipments,
};
