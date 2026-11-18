# Operation 工具

`ExecuteOperationsTool` 的一次调用表示一个 operation，内部复用现有写入工具：

```ts
const tool = new ExecuteOperationsTool(world);
const result = await tool.execute('call-1', {
    name: '移动并支付代价',
    narration: '向前移动了一步。',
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

本工具声明 `executionMode: "sequential"`。直接调用时也应串行执行同一世界的写入；快照恢复只负责世界数据，不回滚外部副作用。内部步骤通过进度事件记录开始与结果，结果标为 `pending`，必须结合 operation 最终状态判断是否生效，不会作为独立的成功消息发送给模型。

两种 World Agent 均通过 `attachOperationScheduling` 接入。模型看到查询、骰子和 `execute_operations`，不能直接调用内部写入工具。处理玩家消息时临时提供 `declare_player_actions`：由 Agent 逐字摘录本条明确安排的角色指令，调度放行这些角色各自接下来的一次回合。声明可与 operation 同回复提交，不额外要求往返；任务结束后移除工具和计划，不从历史消息续授权。同回复任意工具失败后，后续调用跳过，此前 committed 的 operation 保留。调度器允许在下一回复沿用登记的计划重新规划。当前实验提示词要求收到失败结果后停止追加操作。

CLI 连续执行自动部分直到未安排指令的玩家输入点或战斗结束，内部每项写入也会经过会话检查。阶段切换必须位于 operation 最后一项，下一阶段可立即在新 operation 中继续；同一 operation 内跨阶段写入仍回滚。单次 prompt 的 40 次预算统计查询、掷骰及内部写入，不重复计算 operation 外壳；超限回滚当前 operation，保留此前提交。未实现操作 ID 去重、持久化或任意 Pi 工具兼容，也未改变内部工具列表的注册方式。

可选的 `narration` 描述操作成功后的重要结果；程序只展示 committed 操作的叙述，回滚时不返回该字段。例行阶段切换省略。到达下一玩家输入点或 finished 后，会话通过 Pi 的 `finishTurn` 结束任务，避免为了生成收尾文本再请求模型；完成工具结果仍保留在历史中。
