# Operation 工具

`ExecuteOperationsTool` 的一次调用表示一个 operation，内部复用现有写入工具：

```ts
const tool = new ExecuteOperationsTool(world);
const result = await tool.execute('call-1', {
    name: '移动并支付代价',
    calls: [
        { tool: 'move_unit', arguments: { unitId: 'unit_1', x: 2, y: 3 } },
        {
            tool: 'apply_changes',
            arguments: {
                reason: '移动消耗',
                resourceChanges: [{ unitId: 'unit_1', resource: 'MOVE', delta: -1 }],
            },
        },
    ],
});
```

内部允许 `apply_changes`、`move_unit`、`add_buff`、`update_buff`、`remove_buff`、`start_battle`、`advance_phase`、`finish_battle`。参数 Schema 从原工具组合生成，执行时也复用 Pi 的参数校验；后项能读取前项修改后的世界。查询、骰子、未知工具及嵌套 `execute_operations` 都会被拒绝。

全部成功返回 `status: "committed"` 与各内部调用的完整结果。任意工具抛出异常、返回 `isError: true` 或请求取消时，通过 `WorldSnapshot` 恢复整组修改（包括 ID 计数），停止内部剩余调用，返回 `isError: true`、`status: "rolled_back"`、错误原因及从 1 开始的失败位置。外层参数错误的 `failedCall` 为 `null`；回滚结果不返回已撤销步骤的成功结果。`name` 仅作说明，不实现去重。

本工具声明 `executionMode: "sequential"`。直接调用时也应串行执行同一世界的写入；快照恢复只负责世界数据，不回滚外部副作用。内部工具不通过 Agent 顶层 hooks，也不转发中途成功结果。

当前仅提供工具实现与离线验证，尚未加入 Agent 工具注册。同一条模型回复中后续 operation 的截断、内部阶段边界与调用预算检查、提示词和日志接入属于下一步。
