# 战斗实体 ID

每个 `World` 持有独立的 `idGenerator`，同场战斗内所有实体都通过它申请 ID：

```ts
const world = new World(new BattleMap(10, 8));
const item = new Item(world.idGenerator.next('item'), '治疗药水', '恢复生命值');
// item.id === 'item_1'
```

支持 `unit`、`skill`、`item`、`equipment`、`buff` 五种前缀，各自从 1 递增；`Unit` 和 `Skill` 通过配置对象的 `id` 字段传入 ID，其他实体通过构造函数的第一个参数传入。`readonly` 在 TypeScript 中禁止创建后重新赋值。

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
