# 战斗工具

目录职责：根目录保留 Agent 创建入口；`tools/` 存放工具实现与注册；`prompts/` 存放提示词；`telemetry/` 存放调用统计、日志和追踪。测试与对应模块放在一起。

两版 `createWorldAgent` 都通过 `createBattleTools` 注册同一套工具，原有 `get_world_state` 保留用于完整世界和地图格子查询。不需要 API Key 就能创建和直接调用工具；只有实际向模型提问才需要 Key。

| 工具 | 用途 |
| --- | --- |
| `get_battle_state` | 阶段、轮数、行动顺序、当前角色、地图尺寸及角色摘要 |
| `get_units` | 按 ID 列表或精确名称查角色，可选择详情分组 |
| `apply_changes` | 一批资源增减，全部检查通过才写入 |
| `move_unit` | 修改角色坐标 |
| `add_buff` | 创建 Buff 并通过世界生成器分配 ID |
| `update_buff` | 设置已有 Buff 的剩余轮数 |
| `remove_buff` | 按实例 ID 移除 Buff |
| `start_battle` | 指定行动顺序并进入回合开始阶段 |
| `advance_phase` | 核对当前阶段后推进一步 |
| `finish_battle` | 记录原因并结束战斗 |

Agent 判断施放条件、射程、命中、抗性、伤害、Buff 触发和胜负；工具检查参数、实体存在和基础数据约束。工具不会执行规则文字，也不会自动在切换阶段时结算效果。每次修改后以工具实际返回值为准。

从仓库根目录执行 `npm run build`，再运行 `node --test apps/server/dist/Agent/tools/battleTools.test.js` 可验证这套工具，不会请求模型。

## 查询

```ts
get_units({ ids: ['unit_1', 'unit_2'], sections: ['resources', 'skills', 'buffInstance'] });
get_units({ name: '哥布林', sections: [] });
```

`ids` 和 `name` 同时提供时取交集；均省略时查询全部。名称精确匹配，允许返回多个重名角色；指定不存在的 ID 则报错。身份、阵营和位置始终返回；`sections` 省略时返回全部详情，空数组只返回基础信息。合法分组为 `resources`、`skills`、`buffInstance`、`items`、`equipments`。查询结果为 JSON 快照，技能、Buff、物品、装备的 Map 会保留全部规则文字。

## 技能伤害与资源结算

Agent 读取角色与规则并完成判定后，调用：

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
- 正数恢复最多到 `max`，不会提高资源上限。
- HP 不足默认扣到 0；其他资源不足默认拒绝整批。
- `allowPartial` 可覆盖不足策略：使用 HP 支付代价必须传 `false`；自定义生命资源需要允许伤害扣到 0 时传 `true`。不根据资源显示名称猜测用途。
- 返回每项的 `requestedDelta`、`actualDelta`、`before`、`current` 和 `max`，例如剩余 3 HP 受到 12 点伤害时实际扣除 3。
- `reason` 随本次工具结果返回，用于解释；尚未实现持久化战斗日志。

原子性仅覆盖这一次调用中的资源变化；位置、Buff 使用各自工具，尚未实现跨工具事务、回滚或重复请求去重。`apply_changes` 不替 Agent 判断是否处于合法行动阶段或是否能施放技能，也不会自动结束战斗。

## Buff 与回合

`add_buff` 接受 `unitId`、`name`、`description`、`remainingRounds`，以及可选的 `sourceId`、`effect`、`specialRules`。规则字典传 JSON 对象，工具转换为 Map。创建总是生成新实例；是否允许叠加由 Agent 判断。若规则要求刷新已有实例，用 `update_buff` 设置轮数。

`remainingRounds` 是非负整数或 `null`；`0` 表示到期但仍保留实例，`null` 表示由规则决定持续。Agent 判断何时扣轮数和移除，工具不会自行触发或到期清除。

`start_battle` 接受 `turnOrder`，`advance_phase` 接受观察到的 `expectedPhase`（`turn_start`、`acting` 或 `turn_end`），每次仅前进一步；`finish_battle` 接受 `reason`。阶段推进前先完成该阶段的效果结算。

## 留给你实现：掷骰

起点是同目录的 `RollDiceTool.ts`。工具声明已经准备好，`execute` 故意留空，当前没有注册，避免模型调用未完成代码。

实现范围只有三步：

1. 检查参数对象：`count` 为 1～100 的整数，`sides` 为 2～1000 的整数，`modifier` 为 -1000000～1000000 的整数，省略时为 0；拒绝未知字段。
2. 生成 `count` 个 1～`sides` 的整数骰点，并计算总和加修正值。可使用 Node 的 `randomInt(1, sides + 1)`，注意上界不包含在内。
3. 返回 `jsonResult({ rolls, modifier, total })`；例如 `2d6+3` 的参数是 `{ count: 2, sides: 6, modifier: 3 }`。

可复用 `toolHelpers.ts` 的 `readObject` 和 `jsonResult`。完成后在 `createBattleTools.ts` 导入 `RollDiceTool`，在返回数组中加入 `new RollDiceTool()`，两版 Agent 就都会获得它。

建议检查：骰点数量与范围、总和计算、默认修正值、非法参数拒绝。具体随机数值无需固定。未完成前，Agent 遇到需要掷骰的结算会说明缺少骰点，不自行编造。
