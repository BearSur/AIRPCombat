# AIRPCombat

> 面向 SillyTavern 的 AI 驱动 2.5D 回合制战棋战斗扩展 —— 把文字角色扮演中的冲突无缝接入真正的战术棋盘，打完自动回流剧情。

<!-- 发布时可将 1～2 张实战截图放入 docs/images/ 并取消下方注释
![棋盘实机演示](docs/images/battle-board.png)
-->

---

## 核心特性

- **剧情无缝触发开战**：导入配套世界书后，剧情模型会在武装冲突爆发瞬间自动输出 `<battle_setup>` 并折叠为开战卡片；也支持在插件面板中**手动开战**。
- **多 Agent 协同驱动**：
  - **开局组装 AI（Setup Agent）**：读取剧情上下文，自动生成参战单位的属性、资源、技能、装备、消耗品、开局状态、匹配立绘与地图站位，并为需要独立扮演的 NPC 编组。
  - **战斗裁判 AI（Battle Agent）**：按战棋规则充当规则结算器，自动掷骰、结算技能/物件/地形/装备/Buff，采用批量原子操作（`execute_operations`）与局部地形高度窗，必要时可主动向玩家弹窗提问（`ask_player`）。
  - **独立决策 AI（NPC 玩家）**：可选为关键 NPC 或全部非玩家角色启用独立大脑，在阵营观测迷雾下自主决策走位与战术，并在棋盘上以无框气泡发声（支持头顶微标查看推演），关键台词还会回写战报。
  - **玩家 AI 助手（小熊副官）**：棋盘内驻留的像素小熊浮窗（8 组表情动画与战术贴士），支持自然语言聊天咨询与模糊指令控场。
- **可视化 2.5D 战棋棋盘与丰富地图素材**：
  - 内置 **38 张** WebP 预设战斗地图（覆盖林地、街市、洞窟、雪地、遗迹、港湾、战船/飞艇等场景），配套 **131 个**可交互场景物件图牌。
  - 支持地形高低差、连续地表效果（水面、火焰等）、视线与跳跃阻挡判定、3D 1-2-1 射程与范围高亮、撤离点标识、格子详情卡、开场横幅演出及移动/技能实时动画。
- **深度战术互动与局内时溯**：
  - 支持**反应策略页签**配置、推挤/拾取/投掷/协助/跳跃/延迟回合等通用战术动作，以及战斗中动态生成新单位、物品与装备。
  - 内置**局内时溯（SL 时间轴）与快捷撤回**，随时可回档至任意检查点试错或纠正异常结算；也可随时因停战、求饶、撤退或剧情转折选择**提前结算**，忠实保留当前伤势与资源。
- **智能立绘配图**：在酒馆中优先沿用角色卡自身头像；缺图或遭遇新角色/怪物时，内置的 **PF2E 云端立绘配图器**会自动从 **3,512** 条人形与怪物索引中按外貌特征匹配立绘。
- **战报自动折叠与剧情回流**：聊天中的 `<battle_setup>` 与战后「【AIRPCombat 战斗已结算】」战报会自动折叠为整洁卡片；主模型依据去数值化战后协议，将交锋过程与关键台词自然续写成故事。
- **多模型接口 & 高度可定制**：支持 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter 及 OpenAI 兼容接口；内置**提示词预设编辑器**（覆盖全部 4 个 AI、差量保存、支持预览最终全文与导入/导出分享，并内置「通用默认」与「命定之诗」预设）。

---

## 在 SillyTavern 中快速上手

> 环境要求：SillyTavern `1.16.0` 及以上版本，以及一个擅长**多轮工具调用（Function Calling）**的大模型 API。

### 1. 安装扩展

打开 SillyTavern → **扩展程序（Extensions）** → **安装扩展程序（Install extension）**，填入本仓库地址：

```text
https://github.com/BearSur/AIRPCombat
```

安装完成后刷新页面，即可在聊天页面或扩展菜单中看到 **AIRPCombat**。

### 2. 导入并绑定世界书（推荐）

从仓库获取 [apps/sillytavern/AIRPCombat-世界书.json](apps/sillytavern/AIRPCombat-世界书.json)，在酒馆的 **世界书（World Info）** 中导入并绑定到对应角色/聊天。内含 5 个条目：

| 条目名称 | 默认状态 | 触发方式 | 作用 |
| --- | --- | --- | --- |
| `AIRPCombat 开战信息协议（蓝灯常驻）` | 默认开启 | 常驻开启 | 冲突爆发时在回复末尾输出 `<battle_setup>`，浓缩参战单位、装备、技能与站位 |
| `AIRPCombat 战后叙事协议（绿灯触发）` | 默认开启 | 关键词触发 | 收到战报后将交锋与伤亡去数值化写成自然剧情，并如实承接中途停战/胜负 |
| `AIRPCombat 战力数值刻度参考（可选，默认关闭）` | 默认关闭 | 常驻开启 | 若角色卡本身没有数值体系，可按需开启作为 HP/AC/伤害参考档次 |
| `AIRPCombat 命定之诗开战覆盖与格式适配` | 默认关闭 | 常驻开启 | 游玩「命定之诗与黄昏之歌」时开启（无需关闭原版条目），输出参战名单由插件读取 MVU 数据；同时需在插件「提示词」中切换到内置的「命定之诗」预设 |
| `AIRPCombat 命定之诗战后结算适配` | 默认关闭 | 关键词触发 | 游玩「命定之诗与黄昏之歌」时与上一条配合开启，按对应格式承接战后结算与回写 |

### 3. 配置 API 预设与 Agent 分配

打开 **AIRPCombat 设置 → API 预设**：

1. 点击 **新建**，选择调用方协议（支持 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、OpenAI 兼容接口）。
2. 填写 **API 地址（Base URL）**、**API 密钥**、**模型名称**（支持 **获取模型列表** 与 **测试连接**）及 **思考强度（Thinking）**。
3. 在顶部的 **Agent 预设分配** 中，分别为 **开局组装 AI**、**战斗裁判 AI**、**独立决策 AI** 与 **玩家 AI 助手（小熊）** 指定预设（可以共用同一个预设，也可以按性价比分开搭配）；同时选择 **独立决策 AI 模式**：
   - `按开局编组启用（推荐）`：由开局 AI 自动为有独立人格的重要 NPC/Boss 分配独立决策 AI，其余杂兵由裁判托管；
   - `全部非玩家启用`：所有非玩家单位均由独立决策 AI 控制；
   - `关闭`：所有非玩家单位统一由战斗裁判托管。

> **模型推荐**：战棋结算高度依赖精准的 JSON 工具调用与空间推理，建议使用工具调用能力强且开启适度思考的模型（例如 **DeepSeek** 推理/工具调用模型、**Claude Sonnet**、**GPT-4o / GPT-5 系列**、**Gemini Pro / Flash** 等），避免使用弱工具调用的纯 RP 模型作为战斗裁判。

### 4. 开始战斗与回流剧情

1. **触发开战**：当剧情模型输出 `<battle_setup>` 后，聊天气泡会自动渲染为折叠卡片；点击卡片中的 **查看 / 微调开战信息** 可在开战前微调，确认后即可进入棋盘。（若未使用世界书，也可在 **设置 → 战局与工具 → 手动开战** 粘贴文本直接开战。）
2. **战棋操作**：
   - 轮到玩家角色时，点击棋盘格子移动、选择技能/消耗品/装备/通用动作并指定目标，点击格子可查看地形高度、地表与物件详情；
   - 可在**反应策略**页签配置自动/询问反应，也可随时点击**小熊助手**沟通战术、通过**时溯时间轴**撤回误操作，或在剧情转折时点击 **提前结算**。
3. **战后回流**：战斗结束后点击 **确认并生成战斗描述**，插件会向当前聊天发送折叠战报卡片，由酒馆主模型自动续写战后剧情。

> 更详细的扩展构建与本机同步说明见 [apps/sillytavern/README.md](apps/sillytavern/README.md)。

---

## 常见问题（FAQ）

<details>
<summary><strong>1. 点击「测试连接」或开战时报错 / 跨域（CORS）失败怎么办？</strong></summary>

酒馆扩展在浏览器中直接请求你配置的 API 地址。如果使用自建反代或第三方中转站，请确认服务端允许来自你 SillyTavern 页面的跨域请求（CORS），并且地址使用 `https://`（本机调试可用 `http://127.0.0.1` 或 `http://localhost`）。API 密钥仅保存在本地浏览器设置中，不会上传到任何第三方。

</details>

<details>
<summary><strong>2. 局内「时溯（SL）」和刷新页面有什么区别？刷新后战斗还在吗？</strong></summary>

战斗进行中可随时使用棋盘内的**时溯时间轴 / 快捷撤回**回到本场任意检查点；但当前版本的战局状态保存在页面内存中，**刷新页面、关闭标签页或切换聊天会清空未结算的战斗**。建议打完一局并点击「确认并生成战斗描述」后再切换聊天。

</details>

<details>
<summary><strong>3. 角色与怪物立绘如何加载？离线能显示吗？</strong></summary>

在酒馆中会优先读取参战角色自身的聊天头像；对于没有头像的新角色或怪物，插件会依据内置的 `pf2e-index.json` 自动匹配云端立绘并从云端按需加载，因此需要浏览器能够正常联网访问云端图源。

</details>

<details>
<summary><strong>4. 觉得战棋规则、叙事风格或数值偏好不合口味，可以改吗？</strong></summary>

可以。打开 **AIRPCombat 设置 → 提示词**，可直接在内置预设（如「通用默认」「命定之诗」）间切换，也可以按模块开关或覆写「战斗裁判 AI」「开局组装 AI」「独立决策 AI」「玩家助手 AI」的规则提示词、实时预览最终全文，或导入/导出预设 JSON 分享给社区。若要调整开战触发条件与战后文风，直接在酒馆的世界书里编辑对应条目即可。

</details>

<details>
<summary><strong>5. 遇到结算异常或 Bug 怎么反馈？</strong></summary>

在棋盘菜单或 **AIRPCombat 设置 → 战局与工具** 中点击 **下载战斗日志**，导出本场 `.jsonl` 日志（含各 AI 的思考过程、工具参数与报错明细，便于复现定位），提交 Issue 时一并附上即可。

</details>

---

## 本地独立运行与开发指南

第一次读源码，建议从[一次移动的完整流程](docs/后端阅读指南.md)开始。文中附有可直接运行的离线回滚实验。

除了作为 SillyTavern 扩展运行，本项目也提供本地独立网页调试模式、本地开发工具集与完整的服务端单元测试。

### 环境与本地网页启动

需要 **Node.js >= 22.19.0**。在仓库根目录执行：

```sh
npm install
cp apps/server/.env.example apps/server/.env
```

编辑 `apps/server/.env` 填入本机 API 密钥：

```dotenv
AGENT_MODEL=deepseek-flash
DEEPSEEK_API_KEY=你的实际密钥
```

启动本地战斗页：

```sh
npm run battle:web
```

- 战斗主页：`http://127.0.0.1:8787/`
- 文本开战测试页：`http://127.0.0.1:8787/battle-setup.html`（可粘贴角色卡或点击「填入示例」直接开战）

### 构建酒馆扩展产物

修改服务端或棋盘源码后，需重新生成酒馆加载的静态产物：

```sh
node apps/sillytavern/build.mjs
npx tsc --noEmit -p apps/sillytavern/tsconfig.json
```

### 验证与测试

```sh
npm run typecheck
npm test
```

所有单元测试与 Web 接口集成测试均离线运行，不消耗模型 API。

### 本地开发工具与素材

- **地图浏览器与地形编辑 CLI**：运行 `node tools/terrain-brush/server.mjs` 可在浏览器只读查看全部 38 张地图的网格、高度、地表与物件，配套 CLI 支持预览、校验与写入地图配置（详见 [tools/terrain-brush/README.md](tools/terrain-brush/README.md)）。
- **本地提示词编辑器**：运行 `node tools/prompt-editor/server.mjs` 可可视化浏览、搜索、分析 Token 占比并安全回写 `apps/server/src/Agent/prompts/` 下的默认提示词源码（详见 [tools/prompt-editor/README.md](tools/prompt-editor/README.md)）。
- **图标预览**：用浏览器打开 `tools/icon-preview/index.html` 可预览和搜索前端支持的技能与物品图标键（定义位于 [apps/battle-ui/data.js](apps/battle-ui/data.js)）。
- **立绘索引**：内置云端立绘索引位于 [apps/battle-ui/assets/portraits/pf2e-index.json](apps/battle-ui/assets/portraits/pf2e-index.json)，由 [tools/build-pf2e-portrait-index.mjs](tools/build-pf2e-portrait-index.mjs) 生成，匹配逻辑位于 `apps/server/src/Battle/content/portraits/`。

<details>
<summary><strong>项目目录与核心代码入口</strong></summary>

- `apps/sillytavern/`：SillyTavern 扩展源码、世界书 `AIRPCombat-世界书.json`、命定之诗适配（`destiny-battle.ts`）与构建产物（`runtime.bundle.js`、`board-app.js` 等）。
- `apps/battle-ui/`：本地网页与酒馆共用的 2.5D 战棋棋盘、38 张地图、131 个场景物件、小熊助手素材与样式。
- `apps/server/src/Battle/`：核心世界模型、地图与 3D 1-2-1 距离/半径计算、回合状态机、原子快照回滚、地形与场景物件（`terrain/`）、动态实体与蓝图锻造（`dynamicEntities/`）与 PF2E 立绘配图器（`content/portraits/`）。
- `apps/server/src/Agent/`：开局 Agent（`prepareEncounter.ts`）、战斗会话调度（`BattleSession.ts`）、独立决策 AI（`decisionAi/`）、玩家小熊助手（`assistant/`）、反应策略（`reactionPolicies.ts`）、操作批处理与工具集（`tools/`）、模块化提示词定义（`prompts/`）与日志遥测（`telemetry/`）。工具参数边界详见 [apps/server/src/Agent/README.md](apps/server/src/Agent/README.md)。
- `apps/server/src/web/`：本地 HTTP/SSE 服务、活动流广播、局内检查点回溯与前端会话适配。
- `tools/`：地形刷与地图 CLI（`terrain-brush/`）、本地提示词编辑器（`prompt-editor/`）、图标预览（`icon-preview/`）与立绘索引构建脚本。

</details>

---

## 致谢

- 模型与工具循环基于 `@earendil-works/pi-agent-core` 与 `@earendil-works/pi-ai`。
- 内置地图底图、场景物件、云端立绘等第三方美术素材版权归各自原作者所有。

## 开源协议

本项目源代码基于 [MIT License](LICENSE) 开源；内置及引用的第三方立绘、地图、图标等美术素材版权归各自原作者所有。
