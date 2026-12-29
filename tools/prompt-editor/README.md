# AIRPCombat 提示词编辑器 (`tools/prompt-editor`)

> 适配版本：`v0.3.1`

用于直接浏览、搜索、统计与安全修改 `apps/server/src/Agent/prompts/` 下全部默认提示词源码的本地 Web 工具。

## 启动方式

- **方式一（推荐）**：在 Finder 中双击 `打开提示词编辑器.command`
- **方式二（终端）**：
  ```bash
  node tools/prompt-editor/server.mjs
  ```
  随后浏览器访问 `http://127.0.0.1:4178`（可通过 `PORT=xxxx` 指定端口）。

## 核心功能

- **多视角浏览**：按 `Battle 战斗裁判`、`Setup 开战配置`、`Forge 蓝图锻造`、`Step 步骤提示` 与 `全部文件` 切换，完整映射运行时拼装顺序（含插件注入的提示词与 Forge 对 Setup 的复用关系）。
- **分组与条目管理**：直接修改名称、ID、正文、开关 `enabled`、新增/复制/删除条目与分组，支持侧栏拖拽排序与单条/整组还原。
- **最终组装预览 & Token 占比分析**：实时预览与 `buildAgentPrompt()` 一致的最终文本、估算中英混合 Token、按拼装顺序或占比降序定位最耗上下文的条目，一键复制。
- **跨文件全文搜索与批量替换**（`⌘K` / `⌘⇧F`）：支持大小写、正则、预览替换前后 diff、勾选批量替换。
- **零侵入 TS 安全回写**：保留原文件 import、类型标注、辅助函数与注释；自动保护模板中的动态代码插值（如 `formatPropIconCatalogPrompt()`）；写入前使用 `esbuild` 校验 TS 语法并重新解析验证，界面右上角可一键运行 `npm run typecheck`。
