import { arr, bool, int, lit, num, obj, oneOf, opt, str, union } from '@earendil-works/pi-schema';
import { contentCatalog } from '../content/catalog.js';
import { buffCategories, buffSourceTypes } from '../Unit/BuffInstance.js';
import { actionCostTypes, basicSkillKinds } from '../Unit/skill.js';
import { areaOrigins, areaShapes, selfAreaShapes } from '../Unit/targeting.js';

export const iconKeys = [...new Set([
    ...Object.values(contentCatalog.skills).map(skill => skill.iconKey),
    // 武器与战斗
    'sword', 'dagger', 'axe', 'hammer', 'spear', 'bow', 'crossbow', 'arrow', 'volley',
    'fist', 'claw', 'bite', 'slash', 'target', 'shield', 'bash', 'horn', 'parry', 'whirl',
    // 魔法与元素
    'flame', 'snow', 'bolt', 'wind', 'earth', 'vine', 'drop', 'poison', 'acid',
    'psychic', 'ward', 'wave', 'orb', 'sun', 'moon', 'spark', 'heal', 'music',
    // 状态与效果
    'chain', 'dizzy', 'bleed', 'fear', 'heart', 'rage', 'sleep', 'silence', 'crack', 'skull', 'eye', 'eyeoff',
    // 装备与穿戴
    'boots', 'helm', 'armor', 'gloves', 'ring', 'amulet', 'cloak', 'staff', 'quiver',
    // 物品与补给
    'potion', 'bomb', 'scroll', 'herb', 'rope', 'key', 'gem', 'coin', 'book', 'torch', 'bread', 'bag',
    // 动作与机动
    'hand', 'back', 'jump', 'portal', 'wing', 'hood', 'paw', 'feet', 'exit',
])];

export const text = str({ pattern: '\\S' });
export const nonnegative = int({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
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
export const skillFields = {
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
};
export const skill = obj(skillFields);

const customDefinition = {
    kind: lit('custom'),
    name: text,
    description: text,
    specialRules: opt(text),
};
export const catalogItemFields = { kind: lit('catalog'), definitionId: oneOf(Object.keys(contentCatalog.items)), count: opt(positive) };
export const customItemFields = {
    ...customDefinition, count: opt(positive), targeting: opt(actionTargeting), effect: opt(text), iconKey: opt(oneOf(iconKeys)),
};
export const encounterItem = union([obj(catalogItemFields), obj(customItemFields)]);
export const catalogEquipmentFields = { kind: lit('catalog'), definitionId: oneOf(Object.keys(contentCatalog.equipments)), isEquipped: opt(bool()) };
export const customEquipmentFields = {
    ...customDefinition, type: text, slot: text, isEquipped: opt(bool()), effect: opt(text), iconKey: opt(oneOf(iconKeys)),
};
export const encounterEquipment = union([obj(catalogEquipmentFields), obj(customEquipmentFields)]);
const buffInstanceFields = {
    remainingRounds: union([positive, lit(null)], { description: '剩余轮数。持续到解除条件成立或战斗结束时填 null。' }),
    sourceUnitKey: opt(str({ pattern: '\\S', description: '来源是参战单位时，可填写该单位的 unitKey。' })),
    stacks: opt(positive),
    maxStacks: opt(positive),
    category: opt(oneOf([...buffCategories])),
    sourceType: opt(oneOf([...buffSourceTypes])),
    iconKey: opt(oneOf(iconKeys)),
};
export const encounterBuff = obj({ ...customDefinition, kind: opt(lit('custom')), ...buffInstanceFields, effect: text });


export const portraitTagsSchema = obj({
    对象类型: opt(text),
    外表种族: opt(text),
    外表性别: opt(text),
    外表年龄: opt(text),
    外表气质: opt(text),
    发型: opt(arr(text)),
    发色: opt(text),
    衣服着装: opt(arr(text)),
    战斗定位: opt(arr(text)),
    怪物大类: opt(text),
    身体形态: opt(text),
    具体物种: opt(arr(text)),
    属性元素: opt(arr(text)),
    体型: opt(text),
    其他外貌: opt(arr(text)),
}, { description: '内置立绘配图标签：人形填外表种族/外表性别/外表年龄/战斗定位/衣服着装等；怪物填怪物大类/身体形态/具体物种等。已有程序绑定立绘的角色可省略。' });

export const unitFields = {
    name: text,
    level: opt(positive),
    portraitTags: opt(portraitTagsSchema),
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
};

const unitDefinition = obj(unitFields);
export type UnitDefinition = import('@earendil-works/pi-schema').Static<typeof unitDefinition>;
