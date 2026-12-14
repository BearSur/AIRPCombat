# 战斗工具

目录职责：根目录保留 Agent 创建入口；`tools/` 存放工具实现与注册；`prompts/` 存放提示词；`telemetry/` 存放调用统计、日志和追踪。测试与对应模块放在一起。

两版 `createWorldAgent` 都通过 `createBattleTools` 注册同一套工具，原有 `get_world_state` 保留用于完整世界和地图格子查询。不需要 API Key 就能创建和直接调用工具；只有实际向模型提问才需要 Key。

裁判通过公开工具查询、掷骰、预览路径、锻造蓝图和提交操作。一次 `execute_operations` 可包含多条 operation，各自独立提交，失败时保留已经成功的部分。完整协议见 [操作提交与回滚](tools/README.md)。

| 工具 | 用途 |
| --- | --- |
| `get_battle_state` | 阶段、轮数、行动顺序、当前角色、地图尺寸及角色摘要 |
| `get_units` | 按 ID 列表或精确名称查角色，可选择详情分组 |
| `roll_dice` | 在 operation 外获取骰点 |
| `preview_move_path` | 预览路径、移动消耗、沿途危险和借机者 |
| `forge_blueprints` | 在配置了锻造 AI 的战局中创建蓝图 |
| `execute_operations` | 顺序提交多条操作，每条内部的写入共同成功或回滚 |
| `transform_unit` | 使用目标形态的技能、状态和资源，详见[变身说明](../../../../docs/后端阅读指南.md) |
| `remove_unit` | 撤离或退场，跨轮时返回到期地表与物件 |
| `apply_changes` | 一批资源增减，全部检查通过才写入 |
| `move_unit` | 修改角色坐标 |
| `add_buff` | 创建 Buff 并通过世界生成器分配 ID |
| `update_buff` | 设置已有 Buff 的剩余轮数 |
| `remove_buff` | 按实例 ID 移除 Buff |
| `start_battle` | 指定行动顺序并进入回合开始阶段 |
| `advance_phase` | 核对当前阶段后推进一步 |
| `finish_battle` | 记录原因并结束战斗 |

裁判根据规则文字判定命中、抗性、伤害、Buff 触发和胜负。工具负责校验参数和写入状态。`BattleFlow` 推进回合、刷新行动资源，并处理冷却和地形倒计时。

从仓库根目录执行 `npm run build`，再运行 `node --test apps/server/dist/Agent/tools/battleTools.test.js` 可验证这套工具，不会请求模型。

## 查询

```ts
get_units({ ids: ['unit_1', 'unit_2'], sections: ['resources', 'skills', 'buffInstance'] });
get_units({ name: '哥布林', sections: [] });
```

`ids` 和 `name` 同时提供时取交集；均省略时查询全部。名称精确匹配，允许返回多个重名角色；指定不存在的 ID 则报错。身份、阵营和位置始终返回；`sections` 省略时返回全部详情，空数组只返回基础信息。合法分组为 `resources`、`skills`、`buffInstance`、`items`、`equipments`。查询结果为 JSON 快照，技能、Buff、物品、装备的 Map 会保留全部规则文字。

## 技能伤害与资源结算

裁判读取角色与规则并完成判定后，在 `operations[i].calls` 中使用 `apply_changes`。例如下列参数可以同时记录消耗与伤害。

```ts
apply_changes({
    reason: 'unit_1 对 unit_2 使用火球，消耗 5 MP，造成 12 点火焰伤害',
    resourceChanges: [
        { unitId: 'unit_1', resource: 'MP', delta: -5 },
        { unitId: 'unit_2', resource: 'HP', delta: -12 },
    ],
});
```

- 整批先检查，任意一项无效都不写入。一次调用中同一角色的同一资源只能出现一次，先由 Agent 合并变化。
- 正数增量通常以资源上限为限。已有的 SHIELD、ACTION、BONUS_ACTION、REACTION、MOVE 在未指定 `maxDelta` 时可以随正增量自动扩容。
- HP 和 SHIELD 不足默认扣到 0，其他资源不足默认拒绝整批。
- `allowPartial` 可覆盖不足策略：使用 HP 支付代价必须传 `false`；自定义生命资源需要允许伤害扣到 0 时传 `true`。不根据资源显示名称猜测用途。
- 返回每项的 `requestedDelta`、`actualDelta`、`before`、`current` 和 `max`，例如剩余 3 HP 受到 12 点伤害时实际扣除 3。
- `reason` 随工具结果返回，用于解释本次结算依据。

`apply_changes` 自身保证资源批次原子性；位置、Buff 等关联修改由同一个 operation 包含，失败时一起恢复。未实现重复请求去重。工具不替 Agent 判断技能合法性，也不会自动结束战斗。

## Buff 与回合

`add_buff` 接受 `unitId`、`name`、`description`、`remainingRounds`，以及可选的 `sourceId`、`effect`、`specialRules`。规则字典传 JSON 对象，工具转换为 Map。创建总是生成新实例；是否允许叠加由 Agent 判断。若规则要求刷新已有实例，用 `update_buff` 设置轮数。

`remainingRounds` 是非负整数或 `null`；`0` 表示到期但仍保留实例，`null` 表示由规则决定持续。Agent 判断何时扣轮数和移除，工具不会自行触发或到期清除。

`start_battle` 接受 `turnOrder`，`advance_phase` 接受目标阶段 `toPhase`（`turn_start`、`acting` 或 `turn_end`），每次仅前进一步。`finish_battle` 接受 `reason`。

## 掷骰

`roll_dice` 在 operation 外使用。用 `groups` 在一次调用中提交多组骰子，每组提供 `id`、`count`、`sides` 和可选的 `modifier`。结果按组返回 `id`、`rolls`、`modifier` 和 `total`。单组仍可直接传 `count`、`sides` 和可选的 `modifier`。Agent 收到骰点后提交依赖结果的操作。
