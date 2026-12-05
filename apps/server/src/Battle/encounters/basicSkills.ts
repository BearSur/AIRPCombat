import type { Unit } from '../Unit/Unit.js';
import type { World } from '../World/World.js';
import { terrainState } from '../plugins/terrainProps/state.js';
import { isEvacuationPoint } from '../plugins/terrainProps/types.js';
import { Skill, cloneSkillCostSpec } from '../Unit/skill.js';
import type { Static } from '@earendil-works/pi-schema';
import type { skill } from './entitySchemas.js';
type EncounterSkill = Static<typeof skill>;

const defaultBasicAttack = {
    kind: 'basicAttack',
    name: '普攻',
    type: '常规攻击',
    description: '使用当前穿戴的主手武器或徒手进行一次攻击。',
    target: '一名敌人',
    range: '按当前穿戴主手武器射程（徒手为 1 格）',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'unit' },
    effect: '采用当前穿戴主手武器的射程、伤害骰与伤害类型，并附加对应属性调整值（常规近战加力量，轻型/灵巧武器取力量或敏捷较高值，远程武器加敏捷）；未穿戴武器时徒手攻击（射程 1 格，命中 1d20 + 力量调整值，伤害 1d4 + 力量调整值，至少 1 点）。',
    iconKey: 'sword',
} satisfies EncounterSkill;

const defaultDash = {
    kind: 'dash',
    name: '疾跑',
    type: '主动',
    description: '加快本回合的移动。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '使本回合总移动额度翻倍，保留已经花费的移动。',
    iconKey: 'boots',
} satisfies EncounterSkill;

const defaultDefend = {
    kind: 'defend',
    name: '防御',
    type: '主动',
    description: '收紧架势专注规避与防护。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '进入防御姿态直至下次 turn_start：所有针对自身的攻击检定处于劣势（投 2d20 取低值）。',
    iconKey: 'shield',
} satisfies EncounterSkill;

const defaultDisengage = {
    kind: 'disengage',
    name: '脱离',
    type: '主动',
    description: '小心撤步摆脱近身威胁，避免露出破绽。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '本回合自主移动与跳跃不触发敌方借机攻击。',
    iconKey: 'back',
} satisfies EncounterSkill;

const defaultHelp = {
    kind: 'help',
    name: '协助',
    type: '主动',
    description: '伸手拉一把或拍醒相邻友军，帮其摆脱浅层负面状态。',
    target: '一名相邻友军',
    range: '1 格',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'unit' },
    effect: '帮助相邻 1 格内一名友军摆脱浅层负面状态。仅可处理：唤醒睡眠或轻度恍惚、扶起倒地/失衡/踉跄、拍灭普通着火、协助挣脱普通物理束缚/网缚/纠缠；不可解除石化、冻结、麻痹、眩晕、变形、中毒、流血、诅咒、沉默、致盲及 HP 归 0 的倒下状态。',
    iconKey: 'heal',
} satisfies EncounterSkill;

const defaultJump = {
    kind: 'jump',
    name: '跳跃',
    type: '主动',
    description: '跃向目标空地，可用于上下地形或跨越低矮落差。',
    target: '一处空地',
    range: '受本回合剩余 MOVE 限制',
    cost: '1 BONUS_ACTION，消耗 MOVE = 平面距离 + max(0, 上升高度)，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'cell' },
    effect: '跃至目标空地：总 MOVE 消耗为平面 1-2-1 距离加上 max(0, 目标高度 - 起点高度)，无固定距离上限，但直线路径不可穿过高于起终点较高侧的地形。主动跳落高差不超过 2 级无伤，高差 >= 3 时超出 2 级的部分每级承受 1d3 坠落伤害；起跳离开敌方相邻近战范围时触发借机攻击。',
    iconKey: 'jump',
} satisfies EncounterSkill;

const defaultShove = {
    kind: 'shove',
    name: '推挤',
    type: '主动',
    description: '发力推开相邻目标，可用于制造地形碰撞、坠落或帮队友脱身。',
    target: '相邻 1 格内的存活角色或可推动场景物件',
    range: '1 格',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'unit' },
    effect: '对角色进行推挤对抗：推挤方掷 1d20 + 力量调整值，敌方掷 1d20 + max(力量调整值, 敏捷调整值)，推挤方总值严格大于目标则成功（推友军或非石化的受强控敌方免检定必成功）。成功后将目标沿远离推挤者方向强制位移 1 + max(0, floor(力量调整值 / 2)) 格，不触发借机攻击，并按规则结算碰撞与坠落伤害。对可推动物件，按重量和物件规则决定直接推动或进行力量检定，沿同一方向按上述格数推动，结算沿途碾压、滚落或碰撞。',
    iconKey: 'hand',
} satisfies EncounterSkill;

const defaultInteract = {
    kind: 'interact',
    name: '交互',
    type: '主动',
    description: '与相邻的场景物件互动（如拉动机关、开启容器、操作装置或检查物品）。',
    target: '相邻 1 格内的一处场景物件',
    range: '1 格',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'unit' },
    effect: '对相邻 1 格内的一处场景物件执行互动，默认消耗 1 BONUS_ACTION（若物件自身规则另有说明则从其规则），由裁判按物件描述与当前战局结算结果。',
    iconKey: 'gloves',
} satisfies EncounterSkill;

export function availableSkills(unit: Unit, world: World) {
    const skills = unit.skills.filter(skill => skill.kind !== 'evacuate');
    if (terrainState(world)?.props.some(isEvacuationPoint)) skills.push(evacuationSkill(unit.id));
    return skills;
}

function evacuationSkill(unitId: string) {
    return new Skill({
        id: 'evacuate:' + unitId, kind: 'evacuate', name: '撤离', type: '主动', iconKey: 'exit',
        description: '从所在的撤离点离开战场。', target: '自身', range: '自身', targeting: { mode: 'self' },
        cost: '1 ACTION + 1 BONUS_ACTION', costSpec: { action: 'ACTION', resources: [{ resource: 'BONUS_ACTION', amount: 1 }] },
        effect: new Map([['效果', '成功撤离后离开战场。']]),
    });
}

const defaultStandardBasicSkills = [
    defaultDash, defaultDefend, defaultDisengage, defaultHelp, defaultJump, defaultShove, defaultInteract,
];

export function skillsWithBasics(skills: readonly EncounterSkill[]): EncounterSkill[] {
    const completedSkills = skills.filter(skill => skill.kind !== 'evacuate').map(skill => {
        if (skill.kind !== undefined && skill.costSpec !== undefined) cloneSkillCostSpec(skill.costSpec, skill.name);
        if (skill.kind === 'basicAttack') {
            return {
                ...skill, cost: defaultBasicAttack.cost, costSpec: defaultBasicAttack.costSpec,
                targeting: skill.targeting ?? { mode: 'unit' },
            };
        }
        const standard = defaultStandardBasicSkills.find(candidate => candidate.kind === skill.kind);
        if (!standard) return skill;
        return {
            ...skill,
            target: standard.target,
            range: standard.range,
            cost: standard.cost,
            costSpec: standard.costSpec,
            targeting: { ...standard.targeting },
            effect: standard.effect,
            specialRules: undefined,
        };
    });
    if (!skills.some(skill => skill.kind === 'basicAttack')) completedSkills.push(defaultBasicAttack);
    for (const standard of defaultStandardBasicSkills) {
        if (!skills.some(skill => skill.kind === standard.kind)) completedSkills.push(standard);
    }
    return completedSkills;
}
