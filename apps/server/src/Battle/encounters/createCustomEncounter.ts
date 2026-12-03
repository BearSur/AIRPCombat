import { loadMapSeeds } from '../plugins/terrainProps/index.js';
import type { BattlePlugin } from '../plugins/types.js';
import type { ResolvedModBundle } from '../mods/types.js';
import { arr, bool, int, lit, num, obj, oneOf, opt, str, union } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';
import { contentCatalog } from '../content/catalog.js';
import { portraitCatalog } from '../content/portraitCatalog.js';
import { BuffInstance, buffCategories, buffSourceTypes } from '../Unit/BuffInstance.js';
import { Equipment } from '../Unit/equipment.js';
import { Item } from '../Unit/item.js';
import { createBattleResources } from '../Unit/Resource.js';
import { actionCostTypes, basicSkillKinds, cloneSkillCostSpec, Skill } from '../Unit/skill.js';
import { areaOrigins, areaShapes, selfAreaShapes } from '../Unit/targeting.js';
import type { ActionTargeting } from '../Unit/targeting.js';
import { Unit } from '../Unit/Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { loadBattleMap, mapCatalog } from '../World/mapCatalog.js';
import { World } from '../World/World.js';
import type { Encounter } from './Encounter.js';

const portraitKeys = portraitCatalog.map(({ id }) => id);
const iconKeys = [...new Set([
    ...Object.values(contentCatalog.skills).map(skill => skill.iconKey),
    'boots', 'shield', 'target', 'back', 'heal', 'jump', 'hand',
])];

export const encounterOptions = {
    maps: Object.entries(mapCatalog).map(([id, { title, description, width, height }]) => ({
        id, title, description, width, height,
    })),
    portraits: portraitCatalog.map(({ id, name, description, tags }) => ({ id, name, description, tags })),
    iconKeys,
};

const text = str({ pattern: '\\S' });
const nonnegative = int({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const positive = int({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const resource = obj({ max: nonnegative, current: opt(nonnegative) });
const discreteTargetingFields = { maxTargets: opt(positive), allowDuplicate: opt(bool()) };
const actionTargeting = union([
    obj({ mode: lit('unit'), ...discreteTargetingFields }),
    obj({ mode: lit('cell'), ...discreteTargetingFields }),
    obj({
        mode: lit('area'), radius: positive, shape: opt(oneOf(areaShapes)),
        innerRadius: opt(positive), width: opt(positive),
        angleDegrees: opt(num({ exclusiveMinimum: 0, maximum: 360 })), origin: opt(oneOf(areaOrigins)),
    }),
    obj({ mode: lit('self'), radius: opt(positive), shape: opt(oneOf(selfAreaShapes)), innerRadius: opt(positive) }),
    obj({ mode: lit('any') }),
], { description: '交互选靶模式：unit 选存活角色；cell 选空地落点；两者可用 maxTargets 指定最多选几个目标（默认 1），allowDuplicate 指定是否可重复选同一目标（默认 false）。area 选范围中心格或方向格并填 radius（直线中为长度）；self 对自身施放，可填 radius 展开圆形或环形；不明确时省略或填 any。shape 默认 circle，ring 的 innerRadius 默认 1，line 的 width 默认 1，cone/sector 的 angleDegrees 默认 60/90，方向型 origin 默认 self，填 target 则从方向格延伸。' });
const skill = obj({
    kind: opt(oneOf([...basicSkillKinds])),
    name: text,
    type: text,
    description: text,
    target: text,
    range: text,
    cost: text,
    costSpec: opt(obj({
        action: opt(oneOf([...actionCostTypes])),
        actionAmount: opt(positive),
        resources: opt(arr(obj({ resource: text, amount: positive }))),
        conditional: opt(bool()),
    }, { description: '结构化消耗。action 指定行动类型，actionAmount 可选指定消耗数量（默认 1，不设上限），resources 列出各资源键和数量，conditional 为真时交由裁判判断消耗。' })),
    targeting: opt(actionTargeting),
    effect: text,
    specialRules: opt(text),
    iconKey: opt(oneOf(iconKeys)),
    cooldownRounds: opt(positive),
    remainingCooldown: opt(nonnegative),
    maxUses: opt(positive),
    remainingUses: opt(nonnegative),
});

const customDefinition = {
    kind: lit('custom'),
    name: text,
    description: text,
    specialRules: opt(text),
};
const encounterItem = union([
    obj({ kind: lit('catalog'), definitionId: oneOf(Object.keys(contentCatalog.items)), count: opt(positive) }),
    obj({ ...customDefinition, count: opt(positive), targeting: opt(actionTargeting), effect: opt(text) }),
]);
const encounterEquipment = union([
    obj({ kind: lit('catalog'), definitionId: oneOf(Object.keys(contentCatalog.equipments)), isEquipped: opt(bool()) }),
    obj({ ...customDefinition, type: text, slot: text, isEquipped: opt(bool()), effect: opt(text) }),
]);
const buffInstanceFields = {
    remainingRounds: union([positive, lit(null)], { description: '剩余轮数。持续到解除条件成立或战斗结束时填 null。' }),
    sourceUnitKey: opt(str({ pattern: '\\S', description: '来源是参战单位时，可填写该单位的 unitKey。' })),
    stacks: opt(positive),
    maxStacks: opt(positive),
    category: opt(oneOf([...buffCategories])),
    sourceType: opt(oneOf([...buffSourceTypes])),
};
const encounterBuff = obj({ ...customDefinition, kind: opt(lit('custom')), ...buffInstanceFields, effect: text });

export const customEncounterSchema = obj({
    title: text,
    scene: opt(text),
    mapId: oneOf(Object.keys(mapCatalog)),
    units: arr(obj({
        name: text,
        level: opt(positive),
        unitKey: opt(str({ pattern: '\\S', description: '本次提交中唯一的角色引用键，供状态来源引用。' })),
        teamId: text,
        controller: oneOf(['player', 'agent']),
        position: obj({ x: nonnegative, y: nonnegative }),
        portraitKey: opt(oneOf(portraitKeys)),
        stats: obj({
            strength: nonnegative, dexterity: nonnegative, constitution: nonnegative,
            intelligence: nonnegative, wisdom: nonnegative, charisma: nonnegative,
            armorClass: nonnegative, speedCells: nonnegative,
            actionsPerTurn: opt(nonnegative),
            bonusActionsPerTurn: opt(nonnegative),
            reactionsPerRound: opt(nonnegative),
        }),
        hp: resource,
        mp: opt(resource),
        sp: opt(resource),
        customResources: opt(arr(obj({
            key: text, name: text, max: nonnegative, current: opt(nonnegative), description: opt(text),
        }))),
        skills: arr(skill),
        items: opt(arr(encounterItem)),
        equipments: opt(arr(encounterEquipment)),
        initialBuffs: opt(arr(encounterBuff)),
    }), { minItems: 2, description: '按行动顺序列出所有参战单位。' }),
});

type CustomEncounter = Static<typeof customEncounterSchema>;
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
    target: '一名相邻存活角色',
    range: '1 格',
    cost: '1 BONUS_ACTION，0 MP，0 SP',
    costSpec: { action: 'BONUS_ACTION' },
    targeting: { mode: 'unit' },
    effect: '与相邻 1 格目标对抗：推挤方掷 1d20 + 力量调整值，敌方掷 1d20 + max(力量调整值, 敏捷调整值)，推挤方总值严格大于目标则成功（推友军或非石化的受强控敌方免检定必成功）。成功后将目标沿远离推挤者方向强制位移 1 + max(0, floor(力量调整值 / 2)) 格，不触发借机攻击，并按规则结算碰撞与坠落伤害。',
    iconKey: 'hand',
} satisfies EncounterSkill;

const defaultStandardBasicSkills = [
    defaultDash, defaultDefend, defaultDisengage, defaultHelp, defaultJump, defaultShove,
];

function skillsWithBasics(skills: readonly EncounterSkill[]): EncounterSkill[] {
    const completedSkills = skills.map(skill => {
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

function getCatalogDefinition<Definition>(catalog: Readonly<Record<string, Definition>>, definitionId: string): Definition {
    const definition = Object.hasOwn(catalog, definitionId) ? catalog[definitionId] : undefined;
    if (definition === undefined) throw new Error(`内容目录中找不到定义「${definitionId}」`);
    return definition;
}

function customRules({ effect, specialRules }: { effect?: string; specialRules?: string }) {
    return {
        effect: effect === undefined ? undefined : new Map([['效果', effect]]),
        specialRules: specialRules === undefined ? undefined : new Map([['特殊规则', specialRules]]),
    };
}

function catalogRules({ effect, specialRules }: {
    effect?: Readonly<Record<string, string>>;
    specialRules?: Readonly<Record<string, string>>;
}) {
    return { effect: new Map(Object.entries(effect ?? {})), specialRules: new Map(Object.entries(specialRules ?? {})) };
}

// 直接构造开局时也校验选靶配置，并报告出错的技能或物品。
function validateTargeting(targeting: ActionTargeting | undefined, source: string): void {
    if (targeting?.mode === 'unit' || targeting?.mode === 'cell') {
        const { maxTargets, allowDuplicate } = targeting;
        if (maxTargets !== undefined && (!Number.isSafeInteger(maxTargets) || maxTargets < 1)) {
            throw new Error(`${source}的目标上限 maxTargets 必须是正整数`);
        }
        if (allowDuplicate !== undefined && typeof allowDuplicate !== 'boolean') {
            throw new Error(`${source}的重复选靶开关 allowDuplicate 必须是布尔值`);
        }
        return;
    }
    if (targeting?.mode !== 'area' && targeting?.mode !== 'self') return;
    const { radius, shape, innerRadius } = targeting;
    const allowedShapes = targeting.mode === 'self' ? selfAreaShapes : areaShapes;
    if (shape !== undefined && !allowedShapes.some(allowed => allowed === shape)) {
        throw new Error(`${source}的范围形状 shape 必须是 ${allowedShapes.join('、')} 之一`);
    }
    if (radius === undefined ? targeting.mode === 'area' : !Number.isSafeInteger(radius) || radius < 1) {
        throw new Error(`${source}的范围半径或长度 radius 必须是正整数`);
    }
    if (innerRadius !== undefined && (!Number.isSafeInteger(innerRadius) || innerRadius < 1)) {
        throw new Error(`${source}的环形内半径 innerRadius 必须是正整数`);
    }
    if (shape === 'ring' && radius !== undefined && (innerRadius ?? 1) > radius) {
        throw new Error(`${source}的环形内半径 innerRadius 不能超过 radius`);
    }
    if (targeting.mode === 'area') {
        const { width, angleDegrees, origin } = targeting;
        if (width !== undefined && (!Number.isSafeInteger(width) || width < 1)) {
            throw new Error(`${source}的直线宽度 width 必须是正整数`);
        }
        if (angleDegrees !== undefined && !(angleDegrees > 0 && angleDegrees <= 360)) {
            throw new Error(`${source}的范围角度 angleDegrees 必须大于 0 且不超过 360 度`);
        }
        if (origin !== undefined && !areaOrigins.includes(origin)) {
            throw new Error(`${source}的范围起点 origin 必须是 self 或 target`);
        }
    }
}

function createInitialItem(item: Static<typeof encounterItem>, id: string): Item {
    if (item.kind === 'custom') {
        validateTargeting(item.targeting, `物品「${item.name}」`);
        return new Item({ ...item, id, ...customRules(item) });
    }
    const definition = getCatalogDefinition(contentCatalog.items, item.definitionId);
    return new Item({ ...definition, id, definitionId: item.definitionId, count: item.count, ...catalogRules(definition) });
}

function createInitialEquipment(equipment: Static<typeof encounterEquipment>, id: string): Equipment {
    if (equipment.kind === 'custom') return new Equipment({ ...equipment, id, ...customRules(equipment) });
    const definition = getCatalogDefinition(contentCatalog.equipments, equipment.definitionId);
    return new Equipment({
        ...definition, id, definitionId: equipment.definitionId, isEquipped: equipment.isEquipped, ...catalogRules(definition),
    });
}

function createInitialBuff(buff: Static<typeof encounterBuff>, id: string, sourceId: string | undefined): BuffInstance {
    return new BuffInstance({ ...buff, id, sourceId, ...customRules(buff) });
}

// 调用方先通过开局工具的参数 schema 校验，本函数检查跨字段约束并创建运行时对象。
export function createCustomEncounter(input: CustomEncounter, portraitUrlsByKey?: ReadonlyMap<string, string>,
    plugins?: readonly BattlePlugin[], resolvedMods?: ResolvedModBundle): Encounter {
    const { battleMap, presentation, seeds } = loadBattleMap(input.mapId);
    const world = new World(battleMap, undefined, plugins, resolvedMods);
    loadMapSeeds(world, seeds);
    const playerUnitIds: string[] = [];
    const portraits = new Map<string, string>();
    const portraitUrls = new Map<string, string>();
    const skillIcons = new Map<string, string>();
    const occupiedCells = new Set<string>();
    const livingTeams = new Set<string>();
    const unitIdsByKey = new Map<string, string>();
    const unitsWithIds = input.units.map(definition => {
        const id = world.idGenerator.next('unit');
        if (definition.unitKey !== undefined) {
            if (unitIdsByKey.has(definition.unitKey)) throw new Error(`重复的角色引用键「${definition.unitKey}」`);
            unitIdsByKey.set(definition.unitKey, id);
        }
        return { definition, id };
    });

    for (const { definition, id: unitId } of unitsWithIds) {
        const { x, y } = definition.position;
        const cell = `${x},${y}`;
        if (!battleMap.grids[y]?.[x]) throw new Error(`「${definition.name}」站位 (${cell}) 超出地图范围`);
        const resources = createBattleResources(
            definition.stats.speedCells, definition.hp, definition.mp, definition.sp, definition.stats,
        );
        const standardKeys = new Set(Object.keys(resources));
        for (const { key, name, max, current = max, description } of definition.customResources ?? []) {
            if (standardKeys.has(key)) throw new Error(`「${definition.name}」的专属资源键「${key}」与系统资源冲突`);
            if (Object.hasOwn(resources, key)) throw new Error(`「${definition.name}」的专属资源键「${key}」重复`);
            if (current > max) throw new Error(`「${definition.name}」的专属资源「${key}」的 current 不能超过 max`);
            Object.defineProperty(resources, key, {
                value: { name, max, current, ...(description === undefined ? {} : { description }) },
                writable: true, enumerable: true, configurable: true,
            });
        }
        const isAlive = (definition.hp.current ?? definition.hp.max) > 0;
        if (isAlive) {
            if (occupiedCells.has(cell)) throw new Error(`站位 (${cell}) 上有多个存活角色`);
            occupiedCells.add(cell);
            livingTeams.add(definition.teamId);
        }

        for (const skill of definition.skills) validateTargeting(skill.targeting, `技能「${skill.name}」`);
        const unit = new Unit({
            id: unitId,
            name: definition.name,
            level: definition.level,
            gridPosition: new GridPosition(x, y),
            stats: definition.stats,
            resources,
            skills: skillsWithBasics(definition.skills).map(skill => {
                const id = world.idGenerator.next('skill');
                if (skill.iconKey) skillIcons.set(id, skill.iconKey);
                return new Skill({
                    id, kind: skill.kind, name: skill.name, type: skill.type, description: skill.description,
                    target: skill.target, range: skill.range, cost: skill.cost, targeting: skill.targeting,
                    costSpec: skill.costSpec,
                    effect: new Map([['效果', skill.effect]]),
                    specialRules: skill.specialRules ? new Map([['特殊规则', skill.specialRules]]) : undefined,
                    cooldownRounds: skill.cooldownRounds, remainingCooldown: skill.remainingCooldown,
                    maxUses: skill.maxUses, remainingUses: skill.remainingUses,
                });
            }),
            items: definition.items?.map(item => createInitialItem(item, world.idGenerator.next('item'))),
            equipments: definition.equipments?.map(equipment =>
                createInitialEquipment(equipment, world.idGenerator.next('equipment'))),
            buffInstance: definition.initialBuffs?.map(buff => {
                const sourceId = buff.sourceUnitKey === undefined ? undefined : unitIdsByKey.get(buff.sourceUnitKey);
                if (buff.sourceUnitKey !== undefined && sourceId === undefined) {
                    throw new Error(`「${definition.name}」的开局状态引用了未知角色「${buff.sourceUnitKey}」`);
                }
                return createInitialBuff(buff, world.idGenerator.next('buff'), sourceId);
            }),
        });
        unit.teamId = definition.teamId;
        if (definition.controller === 'player') playerUnitIds.push(unit.id);
        if (definition.portraitKey) portraits.set(unit.id, definition.portraitKey);
        const portraitUrl = definition.unitKey && portraitUrlsByKey?.get(definition.unitKey);
        if (portraitUrl) portraitUrls.set(unit.id, portraitUrl);
        world.units.push(unit);
    }

    if (livingTeams.size < 2) throw new Error('至少需要两个有存活角色的阵营');
    if (!world.units.some(unit => playerUnitIds.includes(unit.id) && (unit.resources.HP?.current ?? 0) > 0)) {
        throw new Error('至少需要一个存活的玩家角色');
    }

    return {
        title: input.title, scene: input.scene, world, map: presentation, playerUnitIds,
        turnOrder: world.units.map(unit => unit.id), portraits, portraitUrls, skillIcons,
    };
}
