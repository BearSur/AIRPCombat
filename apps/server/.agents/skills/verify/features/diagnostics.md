# 暂停恢复与调用日志

自动运行停住时，玩家可以核对已经生效的操作并继续。本场日志把玩家输入、模型请求、工具结果和用量串起来。

## Sub-features

- `diagnostics-resume` 在自动阶段暂停后用 `/continue` 恢复。
- `diagnostics-rollback` 回滚失败操作，保留同批此前的提交。
- `diagnostics-log` 为每个会话记录可关联的 JSONL 事件，退出时写入累计用量。

## How to get to it (user POV)

- 用交互入口发起战斗，在 `/state` 和 `/stats` 中查看实况。
- 出现 `已暂停 >` 时输入 `/state`，再按当前阶段选择 `/continue` 或具体行动。
- 从启动输出的 `日志：` 行打开当场文件。

## Driving it with CLI

前置条件为交互版 Doctor 已通过。验证自动阶段恢复时需要当前会话确实停在自动阶段。

- **调用与用量。** 在初始战士回合依次发送 `/state`、`/stats`、`现在谁最危险？`、`/stats`、`/quit`。比较两次统计的增量，并与问题对应任务的模型请求逐一核对。
- **读取本场日志。** 将终端所示 JSONL 复制为 `"$proof/session.jsonl"` 后，执行下方命令。会话首条是 `session_start`，`schemaVersion` 为 2，末条是 `session_end`。检查事件 ID 连续，按 `inputEventId`、`taskId`、`callId` 和 `toolCallId` 串起问题、模型请求和实际工具结果。对成功结束的请求，匹配相同 `callId` 的开始与结束。退出累计统计应和 `session_end.stats` 对应。
- **自动阶段暂停。** 初始战士输入 `结束回合。`，在法师输入 `结束回合。`。若自动段暂停，先用 `/state` 确定最后成功状态。输入 `结束回合。` 应提示用 `/continue`。输入 `/continue`，检查自动段从该状态继续并停在下一玩家输入点。用日志核对此前已提交的操作没有被重复应用。如果没有触发暂停，记录前置条件未达成。
- **回滚。** 如本场自动段出现失败操作，用 `/state` 和工具结果检查先前提交保留、失败操作产生的写入全部清除、同批余项跳过。要稳定复现，构建后运行 `node --test --test-name-pattern='真实 Agent 同批多操作' apps/server/dist/cli/operationScheduling.test.js`，保存输出和退出码。该用例通过预设模型响应触发部分提交和失败，并检查真实工具及日志。

```sh
node --input-type=module - "$proof/session.jsonl" <<'JS'
import { readFileSync } from 'node:fs';
const events = readFileSync(process.argv[2], 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
for (const event of events) {
  const { type, eventId, inputEventId, taskId, callId, toolCallId, toolName, executed, isError } = event;
  if (type === 'message' || type.startsWith('transcript_')) continue;
  console.log(JSON.stringify({ type, eventId, inputEventId, taskId, callId, toolCallId, toolName, executed, isError }));
}
JS
```

## Gotchas

- 在玩家阶段暂停后，`/continue` 会要求具体行动。先根据 `/state` 确认剩余动作，再输入尚未完成的部分。
- `executed=false` 表示没有进入工具执行。工具执行后报错则检查 `executed=true` 和 `isError=true`。
- 一次 Agent 任务可以包含多次模型请求。用 `model_call_start` 和 `model_call_end` 计算往返和用量。失败与取消请求也计耗时，缺失的服务上报不估算 token。
