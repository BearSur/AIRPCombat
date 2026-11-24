# 交互查询与会话控制

用斜杠命令查看战场、技能、场景规则和当前会话的模型用量，切换调试显示或退出。

## Sub-features

- `commands-inspect` 查看战场、全体技能和规则。
- `commands-help` 查看命令列表和未知命令提示。
- `commands-debug` 切换详细输出，或启动时直接启用。
- `commands-quit` 退出并显示累计统计。

## How to get to it (user POV)

- 执行 `npm run battle` 或 `npm run agent:live`，在玩家输入提示后输入斜杠命令。
- 执行 `npm run battle --workspace @airpcombat/server -- --debug` 以详细模式启动。

## Driving it with CLI

前置条件为交互版 Doctor 已通过。停在第一轮战士回合，按行输入以下命令，每条命令后等提示符。

```text
/state
/stats
/skills
/rules
/help
/verify-unknown
/continue
/debug
/debug
/state
/stats
/quit
```

- 两次 `/state` 显示相同的回合、角色、坐标、HP、MP、MOVE、ACTION 和 Buff。`/skills` 列出四名角色，火焰术包含 `3 MP` 代价和燃烧效果。`/rules` 包含固定行动顺序和高台规则。
- `/help` 列出可用命令。`/verify-unknown` 得到未知指令提示。此处 `/continue` 要求输入当前角色的具体行动。
- 两次 `/debug` 依次显示 `详细日志已开启。` 和 `详细日志已关闭。`。验证启动标记时，另开带 `--debug` 的会话。在正常启动时应看到自动阶段的工具名，第一次输入 `/debug` 应关闭调试。
- 两次 `/stats` 的调用次数和 token 相同。JSONL 应有对应的 `player_input`，两次 `/stats` 之间应没有新的 `model_call_start`。
- `/quit` 显示本次进度未保存和累计统计，进程以 `0` 退出。另开新会话确认回到初始战士回合。验证 Ctrl+C 时，在另一个本次验证进程的输入点按 Ctrl+C，检查该进程结束并写入 `session_end`。

## Gotchas

- 首个提示出现前已经发生自动启动请求。用两次 `/stats` 的差值检查本地命令。
- `/continue` 在自动阶段暂停时有不同含义。该路径见[暂停恢复与调用日志](diagnostics.md)。
