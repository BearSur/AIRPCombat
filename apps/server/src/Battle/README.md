# 战斗实体 ID

每个 `World` 持有独立的 `idGenerator`，同场战斗内所有实体都通过它申请 ID：

```ts
const world = new World(new BattleMap(10, 8));
const item = new Item(world.idGenerator.next('item'), '治疗药水', '恢复生命值');
// item.id === 'item_1'
```

支持 `unit`、`skill`、`item`、`equipment`、`buff` 五种前缀，各自从 1 递增；实体构造函数的第一个参数均为 ID，`readonly` 在 TypeScript 中禁止创建后重新赋值。

修改属性、移动、转移物品或将已有 Buff 添加到单位时保留原 ID，只有创建新实体才申请新 ID；名称可以重复，工具通过 ID 引用实体，例如 `move_unit({ unitId: 'unit_1', x: 3, y: 4 })`。

生成器计数会随 `JSON.stringify(world)` 一起保存，也可以单独导出和恢复：

```ts
const counters = world.idGenerator.toJSON();
const restoredWorld = new World(restoredMap, counters);
// 随后用存档中的原 ID 重建实体；继续创建新实体时，序号从已保存的计数接续。
```

这里只提供计数快照与恢复入口，完整存档读写和实体重建尚未实现；恢复实体时必须同时恢复计数，不能为已有实体重新申请 ID。

不同战斗可以出现相同 ID，跨战斗引用需要同时携带战斗标识；构造函数接受外部 ID，因此手动填写 ID 时仍由调用方负责避免重复。
