# Raindrop 运行追踪

项目通过 `@raindrop-ai/pi-agent@0.2.7` 记录开局 Agent 和战斗 Agent 的模型请求、回答、工具调用和 token 用量。文本开战的追踪名为 `AIRPCombat 开局 Agent`。每次开局另写一份本地 JSONL，服务端会打印路径。开局请求结束时会刷新 Raindrop 追踪。

SDK 支持本地 Workshop 和 Raindrop 云服务。官方安装说明：[Pi SDK](https://github.com/raindrop-ai/pi-agent)、[Workshop](https://github.com/raindrop-ai/workshop)。

## 本地 Workshop（开发时使用）

Workshop 使用官方二进制安装，无需克隆源码或自行构建；默认命令位置为 `~/.raindrop/bin/raindrop`。

```bash
curl -fsSL https://raindrop.sh/install | bash
raindrop workshop
```

在 `apps/server/.env` 配置 `RAINDROP_LOCAL_DEBUGGER=http://localhost:5899/v1/`，保留 `RAINDROP_WRITE_KEY` 为空，即可只向本地发送追踪，无需云端账号。先启动 Workshop，再在项目根目录运行 `npm run battle`。浏览器打开 [本地界面](http://localhost:5899)，查看模型与工具调用。

`raindrop workshop status` 检查服务，`raindrop workshop stop` 停止服务。默认数据库为 `~/.raindrop/raindrop_workshop.db`。如果当前终端还找不到命令，直接使用 `~/.raindrop/bin/raindrop workshop`，或重新打开终端。

日常启动：先运行 `raindrop workshop`，再在项目根目录运行 `npm run battle`。结束时先在战斗终端输入 `/quit`，等待追踪发送完成，再运行 `raindrop workshop stop`。关闭浏览器标签页不会停止后台服务；停止服务不会删除历史记录。

本地配置也会记录系统提示词、对话及工具输入输出。模型推理仍使用原先配置的 DeepSeek 服务；Workshop 只负责本地记录与展示。

## 可选云端追踪

1. 登录 https://app.raindrop.ai ，在项目设置中取得 Write Key。
2. 在 `apps/server/.env` 中添加 `RAINDROP_WRITE_KEY=你的写入密钥`。请保留现有 `DEEPSEEK_API_KEY` 和 `AGENT_MODEL`。
3. 如需指定项目，添加 `RAINDROP_PROJECT_ID=项目slug`；可选填写 `RAINDROP_USER_ID=玩家标识`。完整模板见 `apps/server/.env.example`。
4. 在项目根目录运行 `npm run battle`，完成一次对话，然后输入 `/quit` 正常退出。在 Raindrop 中查看 `airpcombat_agent_prompt` 事件；同一个 Agent 的多次阶段请求使用同一个会话 ID。

填写 Write Key 即启用云端上传，包含系统提示词、对话和工具输入输出；也可同时配置本地地址。已开启 SDK 的 PII 脱敏，但它不能保证识别所有敏感内容。清空或删除 `RAINDROP_WRITE_KEY` 关闭云端上传，同时清空 `RAINDROP_LOCAL_DEBUGGER` 则完全关闭追踪；`.env` 已被 Git 忽略。

CLI 在正常退出、请求异常后的退出和 Ctrl+C 清理时等待追踪发送，发送期限为五秒；若 SDK 报告仍有未送达数据，会打印提示。强制终止进程仍可能丢失尚未发送的数据。

自行调用 `createWorldAgent` 或 `createWorldAgentExpanded` 时，在请求结束后的 `finally` 中 `await shutdownAgentRaindrop(agent)`（导出自 `apps/server/src/Agent/telemetry/raindrop.ts`），再结束进程。关闭后不要继续复用该 Agent；新会话创建新 Agent。
