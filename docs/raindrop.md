# Raindrop 运行追踪

已安装 `@raindrop-ai/pi-agent@0.2.7`，通过程序订阅接入紧凑版与展开版的 World Agent。它记录模型请求、回答、工具调用及 token 用量，便于在 Raindrop 控制台查看一次战斗的执行过程。现有本地日志和 `/stats` 继续可用。

这是连接 Raindrop 云服务的 SDK，无需单独启动服务或克隆镜像仓库。官方安装说明：https://github.com/raindrop-ai/pi-agent 。

1. 登录 https://app.raindrop.ai ，在项目设置中取得 Write Key。
2. 在 `apps/server/.env` 中添加 `RAINDROP_WRITE_KEY=你的写入密钥`。请保留现有 `DEEPSEEK_API_KEY` 和 `AGENT_MODEL`。
3. 如需指定项目，添加 `RAINDROP_PROJECT_ID=项目slug`；可选填写 `RAINDROP_USER_ID=玩家标识`。完整模板见 `apps/server/.env.example`。
4. 在项目根目录运行 `npm run battle`，完成一次对话，然后输入 `/quit` 正常退出。在 Raindrop 中查看 `airpcombat_agent_prompt` 事件；同一个 Agent 的多次阶段请求使用同一个会话 ID。

填写 Write Key 即启用云端上传，包含系统提示词、对话和工具输入输出。已开启 SDK 的 PII 脱敏，但它不能保证识别所有敏感内容。清空或删除 `RAINDROP_WRITE_KEY` 即关闭追踪，无需修改代码；`.env` 已被 Git 忽略。

CLI 在正常退出、请求异常后的退出和 Ctrl+C 清理时等待追踪发送，发送期限为五秒；若 SDK 报告仍有未送达数据，会打印提示。强制终止进程仍可能丢失尚未发送的数据。

自行调用 `createWorldAgent` 或 `createWorldAgentExpanded` 时，在请求结束后的 `finally` 中 `await shutdownAgentRaindrop(agent)`（导出自 `apps/server/src/agent/raindrop.ts`），再结束进程。关闭后不要继续复用该 Agent；新会话创建新 Agent。
