# 在 SillyTavern 中使用与构建 AIRPCombat 扩展

需要 **SillyTavern 1.16.0** 或更新版本，以及一个支持多轮工具调用（Function Calling）的大模型 API（支持 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter 或 OpenAI 兼容接口）。

## 安装与使用

1. **安装扩展**：在 SillyTavern 中打开 **扩展程序 → 安装扩展程序**，填入仓库地址：
   ```text
   https://github.com/BearSur/AIRPCombat
   ```
   安装完成后刷新酒馆页面。
2. **导入世界书（推荐）**：将本目录下的 [AIRPCombat-世界书.json](AIRPCombat-世界书.json) 导入酒馆的 **世界书（World Info）** 并绑定到目标角色或聊天。
   - `AIRPCombat 开战信息协议（蓝灯常驻）`：在爆发冲突时输出 `<battle_setup>`。
   - `AIRPCombat 战后叙事协议（绿灯触发）`：在战后将战报自然续写成剧情，支持正常胜负与中途停战。
   - `AIRPCombat 战力数值刻度参考（可选，默认关闭）`：给无自带数值的角色卡提供档次参考，按需启用。
   - `AIRPCombat 命定之诗格式适配（可选，默认开启）`：游玩「命定之诗与黄昏之歌」时默认启用，固定覆盖 `<battle_setup>` 为参战名单格式；游玩其他角色卡时可关闭。
3. **配置 API 预设**：打开 **AIRPCombat 设置 → API 预设**，新建预设并填写协议类型、API 地址（Base URL）、API 密钥、模型 ID 与思考强度，点击 **测试连接** 确认可用。可选择两个 AI 共用预设，或分别指定「开局组装 AI」与「战斗裁判 AI」。
   - 自定义或中转接口需要允许酒馆页面发起浏览器跨域请求（CORS）。
   - API 密钥仅保存在当前酒馆前端配置中。
4. **开战与操作**：
   - 当剧情回复末尾包含 `<battle_setup>` 时，气泡会自动折叠为开战卡片，可点击 **查看 / 微调开战信息** 后直接开战；
   - 若未使用世界书，也可在 **设置 → 战局与工具 → 手动开战** 粘贴或编写场景文本后点 **立即开战**。
   - 在棋盘上点击格子移动、选择技能/消耗品/装备并指定目标；需要停战、撤退或剧情中断时可随时点击 **提前结算**。
5. **战后回流**：战斗结束后点击 **确认并生成战斗描述**。战报会覆盖酒馆输入框中的草稿并发送为折叠卡片，由当前聊天模型自动续写战后剧情。重试已发送的战报时，插件会清空输入框并继续生成。

> 刷新页面、关闭标签页或切换聊天会清空当前未结算的战斗。若需排查问题，可在 **设置 → 战局与工具** 点击 **下载战斗日志** 导出 `.jsonl` 日志。

### 命定之诗的参战名单

导入或更新本版 `AIRPCombat-世界书.json` 后，`AIRPCombat 开战信息协议（蓝灯常驻）` 与 `AIRPCombat 命定之诗格式适配（可选，默认开启）` 默认均处于开启状态，会直接覆盖为以下参战名单格式（无需 AI 自行判断；游玩其他角色卡时关闭命定之诗适配条目即可恢复默认详细格式），手动开战也支持粘贴：

```text
<battle_setup>
战斗标题：仓楼伏击
场景环境：仓库一楼堆着货箱，二楼有栏杆
参战：
- 主角｜玩家方｜玩家控制
- 乌雅娅｜敌方｜AI控制
本场情况：主角在一楼，剑未拔出；乌雅娅在二楼伏击
</battle_setup>
```

扩展从触发楼层读取主角和以全名匹配的 NPC 状态。名单内没有存档的新角色，可以在「本场情况」补上战斗设定。扩展会预先读取名单内角色的酒馆头像，缺图时由组装 AI 使用内置素材。原有的「参战单位」详述格式仍可使用。

---

## 重新构建扩展产物

酒馆从 Git 安装时直接加载仓库中已构建好的静态产物（`runtime.bundle.js`、`board-app.js`、`board.html` 等）。修改 `apps/server/`、`apps/battle-ui/` 或 `apps/sillytavern/` 源码后，在仓库根目录运行：

```sh
npm ci
node apps/sillytavern/build.mjs
npx tsc --noEmit -p apps/sillytavern/tsconfig.json
```

---

## 同步更新本机酒馆扩展（macOS 开发快捷脚本）

首次使用前在仓库根目录运行 `npm ci`，之后在 Finder 中双击根目录的 `更新酒馆插件.command` 即可自动构建并同步。

- 脚本构建成功后，会把 Git 已跟踪的扩展文件同步到 `~/Tavern/SillyTavern/docker/data/default-user/extensions/AIRPCombat/`（覆盖同路径文件，保留目标目录独有文件）。
- 新增静态资源需先 `git add` 纳入 Git 跟踪才会被同步。
- 若本机酒馆扩展路径不同，可在终端设置 `AIRPCOMBAT_TAVERN_EXTENSION_DIR` 为目标目录绝对路径后再运行脚本。
- 看到「更新完成」后，等当前战斗结束再刷新酒馆网页即可生效。
