# 暂停恢复与调用日志

- **开局日志。** 提交角色卡后，打开服务端显示的开局 Agent JSONL。核对 `player_input`、`model_call_start`、`submit_encounter` 的 `tool_result` 和最后的 `session_end`。文件中 `battle.agentRole` 为 `setup`。
- **战斗日志。** 执行一次技能后，按 `inputEventId`、`taskId`、`callId` 和 `toolCallId` 核对输入、模型往返、骰点和结算。每次模型请求用对应的 `model_call_start` 和 `model_call_end` 计数。
- **暂停恢复。** 如果自动阶段暂停，在网页上检查已结算的状态，再点 **继续结算**。核对已经提交的操作没有重复应用。
- **回滚。** 构建后运行 `node --test --test-name-pattern='真实 Agent 同批多操作' apps/server/dist/Agent/operationScheduling.test.js`。验证已提交操作保留，失败操作回滚，同批后续操作跳过。
