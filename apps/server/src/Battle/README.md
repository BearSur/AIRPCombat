# 战斗实体 ID

## 内存回滚快照

`WorldSnapshot` 用于 operation 执行前捕获世界，执行失败时同步原地恢复：

```ts
import { WorldSnapshot } from './World/WorldSnapshot.js';

const snapshot = new WorldSnapshot(world);
// 执行本次操作中的修改；失败时调用：
snapshot.restore();
```

覆盖单位属性、资源、位置、技能、物品、装备、Buff、地图、战斗流程和五类 ID 计数。恢复时保留快照时的原对象、数组和 Map 引用，撤销新增成员并找回已移除成员；已有工具和 `BattleFlow` 可继续使用。同一快照可重复恢复，多个快照相互独立。

快照绑定创建时的世界，仅用于进程内回滚，不提供 JSON 存档、持久化或 Agent 对话历史恢复。`execute_operations` 已在执行前捕获快照、失败时自动恢复；扩展实体数据结构时，需要同步维护快照逻辑。

## ID 分配

每个 `World` 持有独立的 `idGenerator`，同场战斗内所有实体都通过它申请 ID：

```ts
const world = new World(new BattleMap(10, 8));
const item = new Item({
  id: world.idGenerator.next('item'),
  name: '治疗药水',
  description: '恢复生命值',
});
// item.id === 'item_1'
```

支持 `unit`、`skill`、`item`、`equipment`、`buff` 五种前缀，各自从 1 递增；`Unit`、`Skill`、`Item`、`Equipment` 和 `BuffInstance` 均通过配置对象的 `id` 字段传入 ID。`readonly` 在 TypeScript 中禁止创建后重新赋值。

修改属性、移动、转移物品或将已有 Buff 添加到单位时保留原 ID，只有创建新实体才申请新 ID；名称可以重复，工具通过 ID 引用实体，例如 `move_unit({ unitId: 'unit_1', x: 3, y: 4 })`。

生成器计数会随 `JSON.stringify(world)` 一起保存，也可以单独导出和恢复：

```ts
const counters = world.idGenerator.toJSON();
const restoredWorld = new World(restoredMap, counters);
// 随后用存档中的原 ID 重建实体；继续创建新实体时，序号从已保存的计数接续。
```

这里只提供计数快照与恢复入口，完整存档读写和实体重建尚未实现；恢复实体时必须同时恢复计数，不能为已有实体重新申请 ID。

不同战斗可以出现相同 ID，跨战斗引用需要同时携带战斗标识；构造函数接受外部 ID，因此手动填写 ID 时仍由调用方负责避免重复。

# 单位资源

`UnitOptions` 和 `Unit` 使用 `resources: Record<string, Resource>` 保存资源。`Resource` 接口定义在 `Unit/Resource.ts`：

```ts
resources: {
  HP: { name: '生命值', current: 80, max: 100 },
  MP: { name: '魔力', current: 30, max: 50 },
  rage: {
    name: '怒气',
    current: 0,
    max: 100,
    description: '受到伤害时积累，使用部分技能时消耗。',
  },
}
```

键是稳定标识，`name` 用于展示，可选的 `description` 向 Agent 说明资源含义和使用规则。角色无需拥有固定种类的资源，也允许 `resources: {}`；缺少某个键表示没有这种资源，`current: 0` 表示拥有但已耗尽。

构造函数要求 `current` 和 `max` 都是有限数值，且 `max >= 0`、`0 <= current <= max`；无效输入抛出包含资源键的错误，不自动修正。资源保留为普通对象，`JSON.stringify(world)` 和两版 `get_world_state` 工具会完整输出资源及其说明。

当前资源可直接修改，调用方须在后续修改时继续遵守上述约束；暂未实现资源恢复、技能扣费、上限变化或通用规则系统，`description` 本身不会执行规则。

# 技能

`Skill` 接收 `SkillOptions` 配置对象，替代原来的位置参数；原有 ID、名称、类型、简介、代价和效果文字按原意填入对应字段，补充目标与距离。ID 仍由世界生成器分配，恢复已有技能时传入原 ID。

```ts
const skill = new Skill({
  id: world.idGenerator.next('skill'),
  name: '火焰术',
  type: '法术',
  description: '以火焰攻击并点燃目标。',
  target: '一个敌方单位',
  range: '18米',
  cost: '消耗一个动作和10点MP',
  effect: new Map([
    ['伤害', '立即造成2d6点火焰伤害。'],
    ['燃烧', '持续3轮，每轮开始受到1d6点火焰伤害。'],
  ]),
  specialRules: new Map([
    ['豁免', '目标进行敏捷豁免，成功则直接伤害减半，且不附加燃烧。'],
  ]),
});
```

`type` 是自由字符串；`target` 描述可选择的目标，`range` 描述施放距离，`cost` 包含动作、附赠动作、反应及资源消耗，无消耗写“无”。`effect` 按类别描述结果，各项在自己的文字中说明持续时间；`specialRules` 记录触发条件、豁免、作用范围、专注、升环等额外规则，省略时每个技能初始化独立的空 Map。不设置独立的 `activation` 或 `duration` 字段，也不实现技能执行器或 D&D 规则引擎。

运行时两个集合保持 `Map<string, string>`；`Skill.toJSON()` 通过 `Object.fromEntries` 转成普通对象，因此嵌套的 `JSON.stringify(world)` 和两版 `get_world_state` 工具也能完整输出效果与规则。JSON 解析后得到普通对象，恢复技能时需使用 `new Map(Object.entries(...))` 转回 Map。


# 普通物品与装备

`Item` 和 `Equipment` 是独立的类，均使用配置对象构造。`UnitOptions.items` 与 `UnitOptions.equipments` 可以省略，省略时每个单位分别创建独立空数组。`items` 保存所有普通物品；`equipments` 保存所有拥有的装备，包括已穿戴和未穿戴的装备，装备不同时存入 `items`。穿戴和脱下仅修改 `isEquipped`，保留集合、对象和 ID，不额外维护穿戴列表。

```ts
const potion = new Item({
  id: world.idGenerator.next('item'),
  name: '治疗药水',
  description: '饮用后恢复生命值。',
  count: 2,
  effect: new Map([
    ['治疗', '恢复饮用者20点HP。'],
  ]),
  specialRules: new Map([
    ['使用方式', '自己饮用或喂给相邻单位。'],
    ['使用代价', '消耗一个动作。'],
    ['物品消耗', '使用后数量减少1。'],
  ]),
});
const sword = new Equipment({
  id: world.idGenerator.next('equipment'),
  name: '烈焰剑',
  type: '剑',
  slot: '主手',
  description: '剑刃蕴含火焰力量。',
  isEquipped: true,
  effect: new Map([
    ['火焰伤害', '穿戴时，使用此剑命中目标额外造成1d6点火焰伤害。'],
  ]),
  specialRules: new Map([
    ['穿戴要求', '需要军用武器熟练。'],
  ]),
});
// 创建 Unit 时分别传入 items: [potion] 和 equipments: [sword]。
```

`Item.count` 默认 1。`Equipment.isEquipped` 默认 false；每件装备单独创建并申请 ID，不包含 `count`。`slot` 替代原 `location`，只表示穿戴部位；迁移旧数据时将穿戴部位填入 `slot`，存放位置文字放入 `specialRules`，避免把“背包”误当成穿戴部位。原有名称、简介和效果文字保持原意。

两类的 `effect` 都按类别记录具体效果，持续时间、持续效果、触发条件或主动使用方式写在对应效果文字中。`specialRules` 记录使用方式、目标、距离、动作和资源消耗、物品消耗或穿戴要求；不另设 `usage`、`target`、`range`、`cost`、`consumable` 或 `equippedEffect` 字段。两个 Map 均可省略，省略时分别创建独立空 Map。

运行时保留 `Map<string, string>`；两类的 `toJSON()` 使用 `Object.fromEntries` 转成普通对象，因此 `JSON.stringify(world)` 和两版 `get_world_state` 工具能完整输出嵌套物品、装备、效果、特殊规则及穿戴状态。JSON 解析后若需重建实例，应将效果和规则用 `new Map(Object.entries(...))` 转回 Map，并传入原 ID。

这里只描述数据结构，不执行物品使用、数量扣除、穿脱、槽位冲突检测或效果结算。

# Buff 实例

`BuffInstance` 使用 `BuffInstanceOptions` 配置对象构造，仍保存在所属单位的 `Unit.buffInstance` 集合中。

```ts
const burning = new BuffInstance({
  id: world.idGenerator.next('buff'),
  name: '燃烧',
  description: '持续受到火焰伤害。',
  sourceId: 'unit_1',
  remainingRounds: 3,
  effect: new Map([
    ['伤害', '每次触发造成1d6点火焰伤害。'],
  ]),
  specialRules: new Map([
    ['触发时机', '所属单位回合开始时触发伤害。'],
    ['轮数扣减', '所属单位回合结束时扣减1轮。'],
    ['解除条件', '剩余轮数为0或被水浇灭时解除。'],
    ['叠加规则', '同来源再次施加时刷新轮数，不叠加伤害。'],
  ]),
});
// 创建 Unit 时传入 buffInstance: [burning]，或添加到已有单位的 buffInstance 集合。
```

迁移旧构造调用时，将位置参数改为具名配置；`casterId` 替换为可省略的 `sourceId`，可引用角色、陷阱等来源实体；`remaining` 替换为必填的 `remainingRounds: number | null`，不再提供默认值。`0` 表示到期，`null` 表示由特殊规则决定持续或解除，不代表到期。

`effect` 分类描述效果；`specialRules` 描述触发时机、轮数扣减时机、解除条件和叠加规则。两个 Map 均可省略，每个实例分别创建独立空 Map。`toJSON()` 将 Map 转成普通对象，让 `JSON.stringify(world)` 和两版 `get_world_state` 工具完整输出条目；省略的来源不输出，轮数 `0` 和 `null` 原样保留。恢复时传入原 ID，并使用 `new Map(Object.entries(...))` 恢复两个 Map。

本次只保存数据和规则文字，不执行触发、扣轮数、叠加或移除；即使轮数为0，实例仍保留在所属单位集合中，等待以后实现规则处理。
