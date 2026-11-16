# AIRPCombat

使用 Agent 作为战斗运行时的 CRPG 原型。程序保存世界、推进阶段并提供数据工具；Agent 阅读规则，判断技能、伤害、Buff 和胜负。当前提供四人战斗 CLI，尚无前端。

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

然后运行：

```sh
npm run battle
```

脚本载入 `apps/server/.env`。真实战斗会请求模型服务；密钥由后端读取，`.env` 已被 Git 忽略。当前 Agent 工厂只使用 DeepSeek，不读取 `AGENT_PROVIDER`。`agent:demo` 是预览的别名，`agent:live` 是交互战斗的别名。

## 营地高台：哥布林伏击

这是采用 MP 的 DND 风格简化遭遇，具体规则以场景配置为准。

| 角色 | 控制方 | 技能 |
| --- | --- | --- |
| 战士 | 玩家 | 长剑攻击、盾击并推开 |
| 法师 | 玩家 | 火焰术并附加燃烧、减速术、法杖敲击 |
| 哥布林打手 | Agent | 短刀攻击，优先接近法师 |
| 哥布林弓手 | Agent | 短弓射击，贴身时尝试拉开距离 |

固定顺序：战士 → 打手 → 法师 → 弓手。CLI 自动请求 Agent 处理回合开始、敌人行动、回合结束；玩家角色进入行动阶段时等待你的输入。

```text
移动到 (4,4)，然后用长剑攻击哥布林打手，结束回合。
```

也可以分多条输入移动和攻击，最后明确输入“结束回合”。无效指令由 Agent 解释，保留当前行动阶段。

- `/state`：查看地图、HP、MP、剩余动作、移动和 Buff。
- `/skills`：查看全体角色的完整技能描述。
- `/rules`：查看场景规则。
- `/help`：查看帮助。
- `/continue`：自动阶段暂停后继续；玩家行动阶段仍需具体指令。
- `/quit` 或 Ctrl+C：退出；当前原型不保存进度。

地图为 10×8，仅有现成的 `Grid.height`；右上角四格高台为高度 1，其余为 0。没有添加墙体、障碍、掩体、遮挡或其他地形字段。普通相邻移动消耗 1 点移动，向更高格子移动额外消耗 1 点，位于高处的远程攻击获得 +1 命中；这些是场景交给 Agent 的规则，不是工具自动执行的地形逻辑。

攻击、伤害和豁免使用 `roll_dice`，资源与伤害通过 `apply_changes` 写入，燃烧与减速通过 Buff 工具维护。倒下角色保留在行动顺序中并跳过行动，胜负由 Agent 判断后调用结束工具。

## 代码入口

- `apps/server/src/Battle/encounters/goblinAmbush.ts`：场景、四个角色、技能和自然语言规则。
- `apps/server/src/cli/main.ts`：CLI 启动入口。
- `apps/server/src/cli/battleCli.ts`：输入、地图和状态输出。
- `apps/server/src/cli/BattleSession.ts`：外层阶段调度。
- `apps/server/src/agent/createWorldAgent.ts`：Pi Agent 工厂，第二个可选参数用于补充场景规则。
- `apps/server/src/agent/README.md`：工具参数及结算边界。

Pi 提供模型与工具循环。CLI 每次只调度一个阶段或一条玩家指令，工具按顺序执行；阶段改变后，后续调用会被阻止。单次请求最多 40 次工具调用、超时 120 秒。失败时暂停并保留已写入状态，不自动重放；使用 `/state` 核对后，只继续未完成的操作。跨工具事务、自动回滚和持久化尚未实现，Agent 对规则的理解仍需真实对战验证。

## 验证

```sh
npm run typecheck
npm test
```

测试在本地构建后运行，不请求模型，覆盖数据工具、四人阶段轮转、玩家等待、阶段边界、超预算、中断与超时，以及无需密钥的 CLI 预览。这些测试不代表已经验证真实模型能正确完成整场战斗。
