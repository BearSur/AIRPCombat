# 操作提交与回滚

一次 `execute_operations` 调用包含一个或多个 operation。每个 operation 的 `calls` 依次执行，后一步能读到前一步的修改。把必须共同生效的写入放进同一条 operation，例如移动与扣费。下面假设 unit_1 已进入行动阶段，移动到 (4, 4) 需要 1 MOVE 且余额充足。

```ts
const tool = new ExecuteOperationsTool(world);
const result = await tool.execute('call-1', {
    operations: [{
        name: '移动并支付代价',
        calls: [
            { tool: 'move_unit', arguments: { unitId: 'unit_1', x: 4, y: 4 } },
            {
                tool: 'apply_changes',
                arguments: {
                    reason: '移动消耗',
                    resourceChanges: [{ unitId: 'unit_1', resource: 'MOVE', delta: -1 }],
                },
            },
        ],
    }],
});
```

## 从哪里找工具

- [createBattleTools](createBattleTools.ts) 注册公开工具，包括查询、掷骰、路径预览、蓝图锻造和批量操作入口。世界查询与交互工具由 Agent 和会话另行挂载。
- [createOperationTools](ExecuteOperationsTool.ts) 列出允许在 `calls` 中使用的写工具。参数定义和实际执行使用同一批实例。查询、掷骰、锻造、未知工具和嵌套的 `execute_operations` 都不能放入 `calls`。
- [attachOperationScheduling](../attachOperationScheduling.ts) 将批量操作接入会话检查。[BattleSession](../BattleSession.ts) 按单位数计算工具调用预算。阶段切换必须放在该条 operation 的最后一步，下一阶段可使用新的一条 operation。

## 如何读结果

| `details.status` | 世界中保留的变化 |
| --- | --- |
| `committed` | 全部提交，逐条结果在 `operations` 中 |
| `rolled_back` | 没有提交成功的操作，当前项如已开始写入则恢复 |
| `partial` | 前序操作已提交，失败项撤销，后续操作跳过 |

失败时读取 `failedOperation` 和 `committedOperations`，只重试仍需执行的部分。`name` 仅用于说明用途，重复提交不会自动去重。工具进度中带 `pending` 的结果须等待操作提交后才能视作生效。可选的 `narration` 只记录已提交的重要结果。

[WorldSnapshot](../../Battle/World/WorldSnapshot.ts) 在每条 operation 开始时捕获世界。工具异常、报错或取消时仅恢复当前项，外部副作用不在恢复范围内。直接调用工具时应串行写入同一个世界。

参见 [后端阅读指南中的离线实验](../../../../../docs/后端阅读指南.md)，可以对照一次成功和一次部分提交。
