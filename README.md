# AIRPCombat

使用 Agent 作为战斗运行时的 CRPG 原型。程序保存世界、推进阶段并提供数据工具。Agent 阅读规则，判断技能、伤害、Buff 和胜负。网页提供哥布林伏击和文本开局，CLI 提供哥布林伏击。

## 运行

需要 Node.js 22.19.0 或更新版本，在仓库根目录执行：

```sh
npm install
npm run battle:preview
```

预览不需要密钥，也不会请求模型，会展示四个角色、地图高度和场景规则。

真实交互战斗使用 DeepSeek。复制模板并填写本机密钥：

```sh
cp apps/server/.env.example apps/server/.env
```

```dotenv
AGENT_MODEL=deepseek-flash
DEEPSEEK_API_KEY=你的实际密钥
```

启动战斗页：

```sh
npm run battle:web
```

打开 [本地战斗页](http://127.0.0.1:8787/)，选择 **开始战斗**。点棋盘上的空地格移动，或选技能再点目标。后端结算后，页面更新位置、资源和回合。物品和装备栏显示当前携带的内容。

### 用角色卡开战

把战斗名、地图、角色属性、站位和技能效果写入 `battle.txt`。使用 `map2` 可选中 50×50 的山间岔路。角色卡示例见[网页接口测试](apps/server/src/web/battleWebServer.test.ts)。

```sh
node -e 'console.log(JSON.stringify({description: require("node:fs").readFileSync(process.argv[1], "utf8")}))' battle.txt \
	| curl -fsS http://127.0.0.1:8787/api/battle -H 'Content-Type: application/json' --data-binary @-
```

开局 Agent 根据文本创建角色和技能。服务端校验通过后直接开战。刷新网页查看这场战斗。

### 使用终端

用终端游玩时运行：

```sh
npm run battle
```

脚本载入 `apps/server/.env`。真实战斗会请求模型服务；密钥由后端读取，`.env` 已被 Git 忽略。当前 Agent 工厂只使用 DeepSeek，不读取 `AGENT_PROVIDER`。`agent:demo` 是预览的别名，`agent:live` 是交互战斗的别名。

## 添加内容和更换头像

在 [内容目录](apps/server/src/Battle/content/catalog.ts) 为角色、技能、Buff、物品和装备登记稳定 ID 与素材键。给角色增加技能时，把技能 ID 加进角色的 `skillIds`。给角色配置随身物品或装备时，使用 `items` 或 `equipments`。图标键对应 [前端图标表](final/data.js) 中的 `ICONS`。

战士、法师和两个哥布林暂用 `Character.png` 中的四张头像。更换法师头像时，把图片放进 [头像目录](final/assets/portraits/)，例如 `my-mage.webp`，然后在 [素材配置](final/data.js) 的 `PORTRAIT_FILES` 中添加 `mage: 'my-mage.webp'`。`mage` 对应角色定义里的 `portraitKey`。

## 营地高台：哥布林伏击

这是采用 MP 的 DND 风格简化遭遇，具体规则以场景配置为准。

| 角色 | 控制方 | 技能 |
| --- | --- | --- |
| 战士 | 玩家 | 长剑攻击、盾击并推开 |
| 法师 | 玩家 | 火焰术并附加燃烧、减速术、法杖敲击 |
| 哥布林打手 | Agent | 短刀攻击，优先接近法师 |
| 哥布林弓手 | Agent | 短弓射击，贴身时尝试拉开距离 |

固定顺序：战士 → 法师 → 打手 → 弓手。战士和法师由你先后行动；结束法师回合后，Agent 连续处理 NPC 和回合结算，直到下一存活玩家需要输入。

```text
移动到 (4,4)，然后用长剑攻击哥布林打手，结束回合。
```

默认采用聊天式主持人回复，只简短描述结果，不显示工具日志、计算过程、完整地图或阶段切换。可以直接问“现在谁最危险？”“我能攻击他吗？”，也可以闲聊；这些消息不执行行动、不消耗资源、不推进回合。只有明确要求行动时才落实，意图不清时简短追问。

也可以分多条输入移动和攻击，最后明确输入“结束回合”。无效指令由 Agent 简短解释，保留当前行动阶段。

也可一次输入“战士结束回合，法师用火焰术攻击打手，然后结束回合”。Agent 先登记本条消息的角色指令，再在同一次玩家请求中按回合顺序连续执行，不再硬停在已经交代过行动的法师处；到未交代的新玩家决策才停。只说“结束回合”仍只结束当前角色，未要求结束时不擅自结束，也不把本条指令重复应用到下一轮。登记指令不额外要求模型往返。

- `/state`：查看地图、HP、MP、剩余动作、移动和 Buff。
- `/skills`：查看全体角色的完整技能描述。
- `/rules`：查看场景规则。
- `/stats`：查看累计 AI 调用次数、总 token、输出 token/s、AI 累计耗时和平均调用耗时；退出时也显示一次。
- `/debug`：切换工具日志、中间文本和完整状态输出；启动时也可使用 `npm run battle --workspace @airpcombat/server -- --debug`。
- `/help`：查看帮助。
- `/continue`：自动阶段暂停后继续；玩家行动阶段仍需具体指令。
- `/quit` 或 Ctrl+C：退出；当前原型不保存进度。

棋盘宽 18 格、高 27 格。`x=7–8`、`y=2–3` 的四格高台为高度 1，其余为 0。普通直步消耗 1 点移动，斜步按本回合已走的斜步数交替消耗 1 和 2 点。向更高格子移动额外消耗 1 点，位于高处的远程攻击获得 +1 命中。

Agent 先确定行动和判定条件，把已知的命中、伤害和豁免骰组放进一次 roll_dice。收到骰点后再提交结算，未命中时忽略预投的伤害骰。所有写入统一经过 `execute_operations`，其内部使用 `apply_changes`、移动、Buff 和阶段工具；一次移动或技能的费用与效果放在同一个 operation。倒下角色保留在行动顺序中并跳过行动，胜负由 Agent 判断后在 operation 内调用结束工具。

## 代码入口

- `apps/server/src/Battle/encounters/goblinAmbush.ts`：场景、四个角色、技能和自然语言规则。
- `apps/server/src/cli/main.ts`：CLI 启动入口。
- `apps/server/src/cli/battleCli.ts`：输入、地图和状态输出。
- `apps/server/src/cli/BattleSession.ts`：外层阶段调度。
- `apps/server/src/Agent/createWorldAgent.ts`：Pi Agent 工厂，第二个可选参数用于补充场景规则。
- `apps/server/src/Agent/README.md`：工具参数及结算边界。

Pi 提供模型与工具循环。CLI 连续处理自动部分，直到下一玩家输入点或战斗结束；玩家也可分条下达当前角色指令。阶段切换须为 operation 最后一项，后续阶段可在新的 operation 中继续提交。单次 prompt 最多 40 次工具调用，包含内部写入，operation 外壳免计，超时 120 秒。失败 operation 的世界修改和 ID 计数一起恢复，此前提交保留，同一条模型回复的后续调用跳过。到达输入点后不再请求模型收尾，由已提交 operation 的可选 `narration` 展示结果。中断、超限或超时时暂停，用 `/state` 核对后仅继续未完成操作。尚未实现持久化或操作 ID 去重，Agent 对规则的理解仍需真实对战验证。

骰点、资源变化和战斗结束以工具返回为准。一次玩家请求可以包含多次模型回复，直到本条命令和后续自动结算完成。收到失败结果时，Agent 说明失败并停止追加操作。

测试时可运行 `npm run battle --workspace @airpcombat/server -- --debug`。依次给战士、法师下达行动并结束回合，观察两个 NPC 是否连续执行，并在下一玩家前停下；用 `/state` 检查资源与 Buff，用 `/stats` 或日志的 `model_call_start` 核对实际模型往返次数。一条工具调用或一次 Agent 任务不等于一次模型往返。

统计从每次实际调用模型开始，到该次模型流结束为止，包含模型服务等待、网络传输和生成过程，不包含玩家输入等待、工具执行、日志写入或回合间隔。一次玩家消息可能引发多次模型调用，每次独立计数；平均耗时为累计请求耗时除以请求次数，token/s 为累计输出 token 除以累计请求秒数（包含首字等待，并非纯解码速度）。总 token 使用服务上报的 `totalTokens`，不重复叠加缓存或推理子项；失败或取消的请求也计入耗时，未上报用量时不估算 token。

## 调用日志

CLI 和网页每开一场战斗，都会在仓库根目录 `logs/` 生成独立的 `ai-时间-会话ID.jsonl` 文件。启动服务的终端会打印每场的绝对路径。日志在战斗过程中逐条写入，可直接用来核对掷骰、扣血和结算。`logs/` 已忽略，不纳入 Git；预览和帮助模式不创建日志。

每行都是独立 JSON，时间使用 UTC ISO 8601。新日志的 `session_start.schemaVersion` 为 2，所有事件带递增 `eventId`。`player_input` 保存 CLI 输入（包括 `/state` 等本地命令）或网页操作传给 Agent 的指令，`task_start` / `task_end` 标记一次 Agent 任务，`model_call_start` / `model_call_end` 标记实际模型请求及用量，`session_end` 保存退出汇总。通过 `inputEventId`、`taskId`、`callId` 和 `toolCallId` 可以串起一次玩家指令的全部过程。

每次请求仍记录模型、思考级别、回合、阶段、消息数量、上下文 JSON 字节数和 token、耗时统计。字节数不是 token 估算；推理是输出子项，缓存属于输入，都不能再次加到总 token 上。

`message` 保存完整消息正文，包括初始系统提示词与工具声明、实际交给 Pi 请求适配器的阶段任务说明、模型回复、接口返回的思考内容、工具调用及返回消息。相同消息通过 `messageId` 复用；`transcript_append` 按索引引用新增消息，历史被替换时写 `transcript_truncate`，所以可重建每次请求的消息列表，不会每次复制整份历史。`model_response` 通过 `callId` 与 `messageId` 关联模型回复，也保留未展示到终端的回复。

`tool_call` 保存模型请求参数；`tool_result` 保存实际返回值、错误和执行耗时。`executed=false` 表示没有进入工具执行函数，可能是参数校验失败、工具不存在或被前置检查拦截，具体原因见返回内容；`executed=true` 且 `isError=true` 则表示工具已经执行但失败。`tool_progress` 保存工具主动返回的中间结果。模型请求抛出的异常名称与消息也会记录。

日志会保存对话正文；已加载环境变量中的常见密钥值、鉴权字段和 Bearer 凭据会在写入前脱敏，不记录鉴权请求头，也不修改实际模型输入。旧版日志没有保存的正文无法补回。模型正文按结束时接口返回的完整消息保存；进程在响应中途被强制终止时，没有结束记录的调用可能缺少正文或用量，不能据此认定未产生 token。

目录或文件无法创建时，在模型调用前报错；运行期间写入失败时只警告一次，不改动战斗状态。日志暂不轮转或自动清理，可按需删除旧文件。此功能不改变现有调度、上下文或调用策略。

## 验证

```sh
npm run typecheck
npm test
```

测试在本地构建后运行，不请求模型。测试覆盖 CLI 预览、数据工具、回合调度，以及战斗页 HTTP 接口的开局、移动、技能和结束回合。
