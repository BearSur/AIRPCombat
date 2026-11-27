import { arr, int, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';
import { contentCatalog } from '../content/catalog.js';
import { portraitCatalog } from '../content/portraitCatalog.js';
import { createBattleResources } from '../Unit/Resource.js';
import { basicSkillKinds, Skill } from '../Unit/skill.js';
import { Unit } from '../Unit/Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { loadBattleMap, mapCatalog } from '../World/mapCatalog.js';
import { World } from '../World/World.js';
import type { Encounter } from './Encounter.js';

const portraitKeys = portraitCatalog.map(({ id }) => id);
const iconKeys = [...new Set([...Object.values(contentCatalog.skills).map(skill => skill.iconKey), 'boots'])];

export const encounterOptions = {
    maps: Object.entries(mapCatalog).map(([id, { title, description, width, height }]) => ({
        id, title, description, width, height,
    })),
    portraits: portraitCatalog.map(({ id, name, description, tags }) => ({ id, name, description, tags })),
    iconKeys,
};

const text = str({ pattern: '\\S' });
const nonnegative = int({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const resource = obj({ max: nonnegative, current: opt(nonnegative) });
const skill = obj({
    kind: opt(oneOf([...basicSkillKinds])),
    name: text,
    type: text,
    description: text,
    target: text,
    range: text,
    cost: text,
    effect: text,
    specialRules: opt(text),
    iconKey: opt(oneOf(iconKeys)),
});

export const customEncounterSchema = obj({
    title: text,
    scene: opt(text),
    mapId: oneOf(Object.keys(mapCatalog)),
    units: arr(obj({
        name: text,
        teamId: text,
        controller: oneOf(['player', 'agent']),
        position: obj({ x: nonnegative, y: nonnegative }),
        portraitKey: opt(oneOf(portraitKeys)),
        stats: obj({
            strength: nonnegative, dexterity: nonnegative, constitution: nonnegative,
            intelligence: nonnegative, wisdom: nonnegative, charisma: nonnegative,
            armorClass: nonnegative, speedCells: nonnegative,
        }),
        hp: resource,
        mp: opt(resource),
        sp: opt(resource),
        skills: arr(skill),
    }), { minItems: 2, description: '按行动顺序列出所有参战单位。' }),
});

type CustomEncounter = Static<typeof customEncounterSchema>;
type EncounterSkill = Static<typeof skill>;

const defaultBasicAttack = {
    kind: 'basicAttack',
    name: '普攻',
    type: '近战攻击',
    description: '使用手边的武器或徒手进行一次攻击。',
    target: '一名敌人',
    range: '曼哈顿距离不超过 1',
    cost: '1 ACTION，0 MP，0 SP',
    effect: '命中检定 1d20+2，命中后造成 1d4 点伤害。',
    iconKey: 'sword',
} satisfies EncounterSkill;

const defaultDash = {
    kind: 'dash',
    name: '疾跑',
    type: '主动',
    description: '加快本回合的移动。',
    target: '自身',
    range: '自身',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    effect: '使本回合总移动额度翻倍，保留已经花费的移动。',
    iconKey: 'boots',
} satisfies EncounterSkill;

function skillsWithBasics(skills: readonly EncounterSkill[]): EncounterSkill[] {
    const completedSkills = skills.map(skill => {
        if (skill.kind === 'basicAttack') return { ...skill, cost: defaultBasicAttack.cost };
        if (skill.kind === 'dash') {
            return {
                ...skill,
                target: defaultDash.target,
                range: defaultDash.range,
                cost: defaultDash.cost,
                effect: defaultDash.effect,
                specialRules: undefined,
            };
        }
        return skill;
    });
    if (!skills.some(skill => skill.kind === 'basicAttack')) completedSkills.push(defaultBasicAttack);
    if (!skills.some(skill => skill.kind === 'dash')) completedSkills.push(defaultDash);
    return completedSkills;
}

// 调用方先通过开局工具的参数 schema 校验，本函数检查跨字段约束并创建运行时对象。
export function createCustomEncounter(input: CustomEncounter): Encounter {
    const { battleMap, presentation } = loadBattleMap(input.mapId);
    const world = new World(battleMap);
    const playerUnitIds: string[] = [];
    const portraits = new Map<string, string>();
    const skillIcons = new Map<string, string>();
    const occupiedCells = new Set<string>();
    const livingTeams = new Set<string>();

    for (const definition of input.units) {
        const { x, y } = definition.position;
        const cell = `${x},${y}`;
        if (!battleMap.grids[y]?.[x]) throw new Error(`「${definition.name}」站位 (${cell}) 超出地图范围`);
        const resources = createBattleResources(definition.stats.speedCells, definition.hp, definition.mp, definition.sp);
        const isAlive = (definition.hp.current ?? definition.hp.max) > 0;
        if (isAlive) {
            if (occupiedCells.has(cell)) throw new Error(`站位 (${cell}) 上有多个存活角色`);
            occupiedCells.add(cell);
            livingTeams.add(definition.teamId);
        }

        const unit = new Unit({
            id: world.idGenerator.next('unit'),
            name: definition.name,
            gridPosition: new GridPosition(x, y),
            stats: definition.stats,
            resources,
            skills: skillsWithBasics(definition.skills).map(skill => {
                const id = world.idGenerator.next('skill');
                if (skill.iconKey) skillIcons.set(id, skill.iconKey);
                return new Skill({
                    id, kind: skill.kind, name: skill.name, type: skill.type, description: skill.description,
                    target: skill.target, range: skill.range, cost: skill.cost,
                    effect: new Map([['效果', skill.effect]]),
                    specialRules: skill.specialRules ? new Map([['特殊规则', skill.specialRules]]) : undefined,
                });
            }),
        });
        unit.teamId = definition.teamId;
        if (definition.controller === 'player') playerUnitIds.push(unit.id);
        if (definition.portraitKey) portraits.set(unit.id, definition.portraitKey);
        world.units.push(unit);
    }

    if (livingTeams.size < 2) throw new Error('至少需要两个有存活角色的阵营');
    if (!world.units.some(unit => playerUnitIds.includes(unit.id) && (unit.resources.HP?.current ?? 0) > 0)) {
        throw new Error('至少需要一个存活的玩家角色');
    }

    return {
        title: input.title, scene: input.scene, world, map: presentation, playerUnitIds,
        turnOrder: world.units.map(unit => unit.id), portraits, skillIcons,
    };
}
