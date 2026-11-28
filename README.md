# AIRPCombat

使用 Agent 作为战斗运行时的 CRPG 原型。程序保存世界、推进阶段并提供数据工具。Agent 阅读规则，判断技能、伤害、Buff 和胜负。从网页提交角色卡文本即可开战。

## 运行

需要 Node.js 22.19.0 或更新版本，在仓库根目录执行：

```sh
npm install
```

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

打开[本地战斗页](http://127.0.0.1:8787/)，选择 **开始战斗** 进入文本开战页。战斗开始后，点棋盘上的空地格移动，或选技能再点目标。后端结算后，页面更新位置、资源和回合。物品和装备栏显示当前携带的内容。

### 用角色卡开战

打开[文本开战测试页](http://127.0.0.1:8787/battle-setup.html)，粘贴角色卡或点击 **填入示例**，然后点击 **开战**。创建成功后会打开战斗页。示例使用 30×40 的 `valley`（山谷）。

也可以把描述保存为 `battle.txt`，从命令行提交。

```sh
node -e 'console.log(JSON.stringify({description: require("node:fs").readFileSync(process.argv[1], "utf8")}))' battle.txt \
	| curl -fsS http://127.0.0.1:8787/api/battle -H 'Content-Type: application/json' --data-binary @-
```

## 添加内容和更换头像

在 [内容目录](apps/server/src/Battle/content/catalog.ts) 为角色、技能、Buff、物品和装备登记稳定 ID 与素材键。给角色增加技能时，把技能 ID 加进角色的 `skillIds`。给角色配置随身物品或装备时，使用 `items` 或 `equipments`。图标键对应 [前端图标表](apps/battle-ui/data.js) 中的 `ICONS`。用浏览器打开 `tools/icon-preview/index.html` 可搜索图标键。

每个头像在 [头像目录](apps/battle-ui/assets/portraits/) 中有一张独立图片。新增头像时，放入图片并在 [头像清单](apps/battle-ui/assets/portraits/portraits.json) 添加一项，填写唯一的 `id`、图片文件名 `file`、名称 `name`、外观描述 `description` 和标签列表 `tags`。重启服务后，开局 Agent 会根据这些信息挑选头像。在角色卡里写「头像标签：精灵、羽毛披肩」即可让 Agent 先按这两个标签筛选。

`garion-*` 头像来自 Garion's Portrait Pack。ID 末尾是素材包中的角色编号，对应该角色的 `Medium.png`。

更换已有头像时，更新清单中的 `file` 并保留 `id`。`id` 对应角色的 `portraitKey`。

## 代码入口

- `apps/battle-ui/` 保存本地网页和酒馆共用的棋盘，以及本地开战页和素材。
- `apps/sillytavern/` 保存酒馆扩展的源码和构建产物。安装和构建命令见 [酒馆扩展说明](apps/sillytavern/README.md)。
- `legacy/` 保存独立运行的 [历史原型和实验](legacy/README.md)。
- `apps/server/src/web/battleWebServer.ts` 接收开战文本和网页操作。
- `apps/server/src/Agent/prepareEncounter.ts` 调用开局 Agent 来组装战斗。
- `apps/server/src/Agent/BattleSession.ts` 调度回合和工具调用。
- `apps/server/src/Agent/createWorldAgent.ts` 创建战斗 Agent。
- `apps/server/src/Agent/prompts/definitions/` 保存开局、战斗和阶段提示词的静态分组与条目。`buildAgentPrompt.ts` 组装规则文本。各构建函数直接附上本次请求的数据。
- `apps/server/src/Agent/README.md`：工具参数及结算边界。

Pi 提供模型与工具循环。战斗会话连续处理自动阶段，直到下一玩家输入点或战斗结束。阶段切换须为 operation 最后一项，后续阶段可在新的 operation 中继续提交。单次 prompt 最多 40 次工具调用，包含内部写入，operation 外壳免计，超时 120 秒。失败 operation 的世界修改和 ID 计数一起恢复，此前提交保留，同一条模型回复的后续调用跳过。到达输入点后不再请求模型收尾，由已提交 operation 的可选 `narration` 展示结果。中断、超限或超时时，先在网页查看已结算的状态，再继续未完成操作。尚未实现持久化或操作 ID 去重，Agent 对规则的理解仍需真实对战验证。

骰点、资源变化和战斗结束以工具返回为准。一次玩家请求可以包含多次模型回复，直到本条命令和后续自动结算完成。收到失败结果时，Agent 说明失败并停止追加操作。

统计从每次实际调用模型开始，到该次模型流结束为止，包含模型服务等待、网络传输和生成过程，不包含玩家输入等待、工具执行、日志写入或回合间隔。一次玩家消息可能引发多次模型调用，每次独立计数；平均耗时为累计请求耗时除以请求次数，token/s 为累计输出 token 除以累计请求秒数（包含首字等待，并非纯解码速度）。总 token 使用服务上报的 `totalTokens`，不重复叠加缓存或推理子项；失败或取消的请求也计入耗时，未上报用量时不估算 token。

## 调用日志

开局 Agent 和战斗 Agent 分别在仓库根目录 `logs/` 写入 `ai-时间-会话ID.jsonl`。服务端会打印两份日志的绝对路径。用开局日志核对输入和生成配置，用战斗日志核对掷骰与结算。

每行都是独立 JSON，时间使用 UTC ISO 8601。新日志的 `session_start.schemaVersion` 为 2，所有事件带递增 `eventId`。`player_input` 保存角色卡文本或网页操作传给 Agent 的指令，`task_start` / `task_end` 标记一次 Agent 任务，`model_call_start` / `model_call_end` 标记实际模型请求及用量，`session_end` 保存退出汇总。通过 `inputEventId`、`taskId`、`callId` 和 `toolCallId` 可以串起一次玩家指令的全部过程。

每次请求仍记录模型、思考级别、回合、阶段、消息数量、上下文 JSON 字节数和 token、耗时统计。字节数不是 token 估算；推理是输出子项，缓存属于输入，都不能再次加到总 token 上。

`message` 保存完整消息正文，包括初始系统提示词与工具声明、实际交给 Pi 请求适配器的阶段任务说明、模型回复、接口返回的思考内容、工具调用及返回消息。相同消息通过 `messageId` 复用；`transcript_append` 按索引引用新增消息，历史被替换时写 `transcript_truncate`，所以可重建每次请求的消息列表，不会每次复制整份历史。`model_response` 通过 `callId` 与 `messageId` 关联模型回复，也保留未展示到网页的回复。

`tool_call` 保存模型请求参数；`tool_result` 保存实际返回值、错误和执行耗时。`executed=false` 表示没有进入工具执行函数，可能是参数校验失败、工具不存在或被前置检查拦截，具体原因见返回内容；`executed=true` 且 `isError=true` 则表示工具已经执行但失败。`tool_progress` 保存工具主动返回的中间结果。模型请求抛出的异常名称与消息也会记录。

日志会保存对话正文；已加载环境变量中的常见密钥值、鉴权字段和 Bearer 凭据会在写入前脱敏，不记录鉴权请求头，也不修改实际模型输入。旧版日志没有保存的正文无法补回。模型正文按结束时接口返回的完整消息保存；进程在响应中途被强制终止时，没有结束记录的调用可能缺少正文或用量，不能据此认定未产生 token。

目录或文件无法创建时，在模型调用前报错；运行期间写入失败时只警告一次，不改动战斗状态。日志暂不轮转或自动清理，可按需删除旧文件。此功能不改变现有调度、上下文或调用策略。

## 验证

```sh
npm run typecheck
npm test
```

测试在本地构建后运行，不请求模型。测试覆盖数据工具、回合调度，以及战斗页 HTTP 接口的开局、移动、技能和结束回合。
