
- 提示词相关的内容，应该存入 `apps/server/src/Agent/prompts` 里去。
- 后端（`apps/server/src/`）以清晰、显式、强类型为第一原则：新子系统按独立目录 + 明确接口 + 配置开关实现（参考 `Battle/terrain/`、`Battle/dynamicEntities/`、`Agent/decisionAi/`、`Agent/assistant/`），不引入通用插件微内核、动态反射或未实际使用的 L2 MOD 加载器。
- 前后端边界保持显式：`apps/server/src/web/battlePageSession.ts` 通过直白的顶层字段输出 `BattleView`，`apps/battle-ui/` 与 `apps/sillytavern/` 不反向侵入后端核心规则。
- 用户要求为空间 Benchmark 找题、出题或继续筛查时，先读 [空间 Benchmark 出题指南](apps/server/src/Agent/prompts/spatialBenchmarkAuthoring.md)，按其中的本地队列续筛、编题和离线验题。
