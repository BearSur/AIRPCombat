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
    description: '用主手武器或徒手攻击一名敌人。',
    target: '一名敌人',
    range: '武器射程（徒手 1 格）',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'unit' },
    effect: '按主手武器射程与伤害结算（未持武器时徒手 1d4+力量调整值）。',
    iconKey: 'sword',
} satisfies EncounterSkill;

const defaultDash = {
    kind: 'dash',
    name: '疾跑',
    type: '主动',
    description: '本回合总移动力翻倍。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '本回合总移动力翻倍。',
    iconKey: 'boots',
} satisfies EncounterSkill;

const defaultDefend = {
    kind: 'defend',
    name: '防御',
    type: '主动',
    description: '直至下回合开始，敌人对你的攻击检定处于劣势。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '直至下回合开始，敌人对你的攻击检定处于劣势。',
    iconKey: 'shield',
} satisfies EncounterSkill;

const defaultDisengage = {
    kind: 'disengage',
    name: '脱离',
    type: '主动',
    description: '本回合移动与跳跃不触发借机攻击。',
    target: '自身',
    range: '自身',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'self' },
    effect: '本回合移动与跳跃不触发借机攻击。',
    iconKey: 'back',
} satisfies EncounterSkill;

const defaultHelp = {
    kind: 'help',
    name: '协助',
    type: '主动',
    description: '帮自己或相邻友军摆脱倒地、着火、睡眠、普通束缚等浅层异常。',
    target: '自身或相邻友军',
    range: '自身或 1 格',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'unit' },
    effect: '帮自己或相邻友军摆脱倒地、着火、睡眠、普通束缚等浅层异常。',
    iconKey: 'heal',
} satisfies EncounterSkill;

const defaultJump = {
    kind: 'jump',
    name: '跳跃',
    type: '主动',
    description: '消耗移动力跃向空地（高差 > 2 级会受坠落伤害，贴脸起跳触发借机）。',
    target: '一处空地',
    range: '受剩余 MOVE 限制',
    cost: '1 BONUS_ACTION + MOVE',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'cell' },
    effect: '消耗移动力跃向空地（高差 > 2 级会受坠落伤害，贴脸起跳触发借机）。',
    iconKey: 'jump',
} satisfies EncounterSkill;

const defaultShove = {
    kind: 'shove',
    name: '推挤',
    type: '主动',
    description: '推开相邻角色或可推物件，可撞墙或推下高台。',
    target: '相邻角色或可推物件',
    range: '1 格',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'unit' },
    effect: '推开相邻角色或可推物件，可撞墙或推下高台。',
    iconKey: 'hand',
} satisfies EncounterSkill;

const defaultInteract = {
    kind: 'interact',
    name: '交互',
    type: '主动',
    description: '操作相邻场景物件（拉机关、开箱、调查等）。',
    target: '相邻场景物件',
    range: '1 格',
    cost: '默认 1 BONUS_ACTION（或从物件规则）',
    costSpec: { action: 'BONUS_ACTION', conditional: true },
    targeting: { mode: 'unit' },
    effect: '操作相邻场景物件（拉机关、开箱、调查等）。',
    iconKey: 'gloves',
} satisfies EncounterSkill;

const defaultGrab = {
    kind: 'grab',
    name: '拾取',
    type: '主动',
    description: '搬起相邻物件，或抓举相邻角色（友军/强控免检，敌方对抗，可衔接【投掷】）。',
    target: '相邻物件或角色',
    range: '1 格',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'unit' },
    effect: '搬起相邻物件，或抓举相邻角色（友军/强控免检，敌方对抗，可衔接【投掷】）。',
    iconKey: 'hand',
} satisfies EncounterSkill;

const defaultThrow = {
    kind: 'throw',
    name: '投掷',
    type: '主动',
    description: '扔出已举起的物件或敌人，或投掷手边武器/道具。',
    target: '角色、物件或空地',
    range: '按力量与重量裁定',
    cost: '1 ACTION，0 MP，0 SP',
    costSpec: { action: 'ACTION' },
    targeting: { mode: 'any' },
    effect: '扔出已举起的物件或敌人，或投掷手边武器/道具。',
    iconKey: 'target',
} satisfies EncounterSkill;

const defaultImprovise = {
    kind: 'improvise',
    name: '见机行事',
    type: '主动',
    description: '选定任意目标，由裁判询问并灵活裁决你的创意行动。',
    target: '任意目标',
    range: '视想法与场景而定',
    cost: '动态裁定',
    costSpec: { action: 'NONE', conditional: true },
    targeting: { mode: 'any' },
    effect: '选定任意目标，由裁判询问并灵活裁决你的创意行动。',
    iconKey: 'spark',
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
    defaultGrab, defaultThrow, defaultImprovise,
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
