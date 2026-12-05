# AIRPCombat

> 面向 SillyTavern 的 AI 驱动 2.5D 回合制战棋战斗扩展 —— 把文字角色扮演中的冲突无缝接入真正的战术棋盘，打完自动回流剧情。

<!-- 发布时可将 1～2 张实战截图放入 docs/images/ 并取消下方注释
![棋盘实机演示](docs/images/battle-board.png)
-->

---

## 核心特性

- **剧情无缝触发开战**：导入配套世界书后，剧情模型会在武装冲突爆发瞬间自动输出 `<battle_setup>` 并折叠为开战卡片；也支持在插件面板中**手动开战**。
- **双 Agent 协作驱动**：
  - **开局组装 AI（Setup Agent）**：读取剧情上下文，自动生成参战单位的属性、资源、技能、装备、消耗品、开局状态、匹配头像与地图站位。
  - **战斗裁判 AI（Battle Agent）**：按简化 D&D 规则自动掷骰、结算技能/物品/装备/Buff、驱动 NPC 战术走位与集火，采用批量原子操作（`execute_operations`）与局部地形高度窗，兼顾准确度与响应速度。
- **可视化 2.5D 战棋棋盘**：
  - 内置 5 张预设地形图：**山谷**（30×40）、**城市集市**（28×38）、**林间营地**（20×30）、**营地高台**（18×27）、**酒馆**（9×15）。
  - 支持地形高低差、3D 1-2-1 射程与范围高亮、开场横幅演出、移动与技能实时动画。
- **支持中途提前结算**：战斗中随时可因停战、求饶、撤退或剧情转折选择**提前结算**，忠实保留当前伤势与资源状态，不强行分出你死我活。
- **战报自动折叠与剧情回流**：聊天中的 `<battle_setup>` 与战后「【AIRPCombat 战斗已结算】」战报会自动折叠为整洁卡片；主模型依据去数值化战后协议，将交锋过程自然续写成故事。
- **多模型接口 & 高度可定制**：支持 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter 及 OpenAI 兼容接口；内置**提示词预设编辑器**（差量保存，支持导入/导出分享，未改动条目随插件升级自动同步）。

---

## 在 SillyTavern 中快速上手

> 环境要求：SillyTavern `1.18.0` 及以上版本，以及一个擅长**多轮工具调用（Function Calling）**的大模型 API。

### 1. 安装扩展

打开 SillyTavern → **扩展程序（Extensions）** → **安装扩展程序（Install extension）**，填入本仓库地址：

```text
https://github.com/BearSur/AIRPCombat
```

安装完成后刷新页面，即可在聊天页面或扩展菜单中看到 **AIRPCombat**。

### 2. 导入并绑定世界书（推荐）

从仓库获取 [apps/sillytavern/AIRPCombat-世界书.json](apps/sillytavern/AIRPCombat-世界书.json)，在酒馆的 **世界书（World Info）** 中导入并绑定到对应角色/聊天。内含 4 个条目：

| 条目名称 | 触发方式 | 作用 |
| --- | --- | --- |
| `AIRPCombat 开战信息协议（蓝灯常驻）` | 常驻开启 | 冲突爆发时在回复末尾输出 `<battle_setup>`，浓缩参战单位、装备、技能与站位 |
| `AIRPCombat 战后叙事协议（绿灯触发）` | 关键词触发 | 收到战报后将交锋与伤亡去数值化写成自然剧情，并如实承接中途停战/胜负 |
| `AIRPCombat 战力数值刻度参考（可选，默认关闭）` | 默认关闭 | 若角色卡本身没有数值体系，可按需开启作为 HP/AC/伤害参考档次 |
| `AIRPCombat 命定之诗格式适配（可选，默认开启）` | 默认开启 | 游玩「命定之诗与黄昏之歌」时直接覆盖 `<battle_setup>` 为参战名单格式，由插件自动读取 MVU 角色数据；游玩其他角色卡时可关闭 |

### 3. 配置 API 预设

打开 **AIRPCombat 设置 → API 预设**：

1. 点击 **新建**，选择调用方协议（支持 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、OpenAI 兼容接口）。
2. 填写 **API 地址（Base URL）**、**API 密钥** 与 **模型名称**（支持点击 **获取模型列表** 与 **测试连接**）。
3. 选择 **思考强度（Thinking）**，可勾选 **两个 AI 共用同一预设**，或分别为「开局组装 AI」与「战斗裁判 AI」指定不同模型。

> **模型推荐**：战棋结算高度依赖精准的 JSON 工具调用与空间推理，建议使用工具调用能力强且开启适度思考的模型（例如 **DeepSeek** 推理/工具调用模型、**Claude Sonnet**、**GPT-4o / GPT-5 系列**、**Gemini Pro / Flash** 等），避免使用弱工具调用的纯 RP 模型作为战斗裁判。

### 4. 开始战斗与回流剧情

1. **触发开战**：当剧情模型输出 `<battle_setup>` 后，聊天气泡会自动渲染为折叠卡片；点击卡片中的 **查看 / 微调开战信息** 可在开战前微调，确认后点击开战即可进入棋盘。（若未使用世界书，也可在 **设置 → 战局与工具 → 手动开战** 粘贴文本直接开战。）
2. **战棋操作**：轮到玩家角色时，点击棋盘格子移动、选择技能/消耗品/装备并指定目标，行动完毕后点击结束回合；需要时也可随时点击 **提前结算**。
3. **战后回流**：战斗结束后点击 **确认并生成战斗描述**，插件会向当前聊天发送折叠战报卡片，由酒馆主模型自动续写战后剧情。

> 更详细的扩展构建与本机同步说明见 [apps/sillytavern/README.md](apps/sillytavern/README.md)。

---

## 常见问题（FAQ）

<details>
<summary><strong>1. 点击「测试连接」或开战时报错 / 跨域（CORS）失败怎么办？</strong></summary>

酒馆扩展在浏览器中直接请求你配置的 API 地址。如果使用自建反代或第三方中转站，请确认服务端允许来自你 SillyTavern 页面的跨域请求（CORS），并且地址使用 `https://`（本机调试可用 `http://127.0.0.1` 或 `http://localhost`）。API 密钥仅保存在本地浏览器设置中，不会上传到任何第三方。

</details>

<details>
<summary><strong>2. 刷新页面或切换聊天后，进行中的战斗还在吗？</strong></summary>

当前版本的战局状态保存在页面内存中，**刷新页面、关闭标签页或切换聊天会清空未结算的战斗**。建议打完一局并点击「确认并生成战斗描述」后再切换聊天。

</details>

<details>
<summary><strong>3. 觉得战棋规则、叙事风格或数值偏好不合口味，可以改吗？</strong></summary>

可以。打开 **AIRPCombat 设置 → 提示词**，可以按模块开关或覆写「开局 AI」与「战斗 AI」的规则提示词，也支持新增自定义条目和导入/导出预设 JSON 分享给社区。若要调整剧情如何触发开战或战后文风，直接在酒馆的世界书里编辑对应条目即可。

</details>

<details>
<summary><strong>4. 遇到结算异常或 Bug 怎么反馈？</strong></summary>

在 **AIRPCombat 设置 → 战局与工具** 中点击 **下载战斗日志**，导出本场 `.jsonl` 日志（含模型思考、工具参数与报错明细，便于复现定位），提交 Issue 时一并附上即可。

</details>

---

## 本地独立运行与开发指南

除了作为 SillyTavern 扩展运行，本项目也提供本地独立网页调试模式与完整的服务端单元测试。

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

### 自定义头像与图标

- **新增/更换头像**：将图片放入 [apps/battle-ui/assets/portraits/](apps/battle-ui/assets/portraits/)，并在 [portraits.json](apps/battle-ui/assets/portraits/portraits.json) 中登记唯一的 `id`、`file`、`name`、`description` 和 `tags`。在开战描述中写出外貌特征或标签，开局 Agent 会据此挑选头像。
- **预览图标键**：用浏览器打开 `tools/icon-preview/index.html` 可搜索前端支持的技能与物品图标键（定义位于 [apps/battle-ui/data.js](apps/battle-ui/data.js)）。

<details>
<summary><strong>项目目录与核心代码入口</strong></summary>

- `apps/sillytavern/`：SillyTavern 扩展源码、世界书 `AIRPCombat-世界书.json` 与构建产物（`runtime.bundle.js`、`board-app.js` 等）。
- `apps/battle-ui/`：本地网页与酒馆共用的 2.5D 战棋棋盘、地图/头像素材与样式。
- `apps/server/src/Battle/`：核心世界模型、地图与 3D 1-2-1 距离/半径计算、回合状态机与原子快照回滚。
- `apps/server/src/Agent/`：开局 Agent（`prepareEncounter.ts`）、战斗会话调度（`BattleSession.ts`）、操作批处理与工具集（`tools/`）、模块化提示词定义（`prompts/definitions/`）与日志遥测（`telemetry/`）。工具参数边界详见 [apps/server/src/Agent/README.md](apps/server/src/Agent/README.md)。
- `apps/server/src/web/`：本地 HTTP/SSE 服务、活动流广播与前端会话适配。

</details>

---

## 致谢

- 内置 `garion-*` 系列角色头像素材来自 **Garion's Portrait Pack**。
- 模型与工具循环基于 `@earendil-works/pi-agent-core` 与 `@earendil-works/pi-ai`。

## 开源协议

本项目源代码基于 [MIT License](LICENSE) 开源；内置的第三方头像、地图等美术素材版权归各自原作者所有。
