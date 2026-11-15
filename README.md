# AIRPCombat

运行 `npm run agent:demo` 后，终端会显示 `get_battle_state` 的调用记录，以及包含当前回合和行动者的回答。这个示例使用官方 faux provider，也就是按预设顺序返回模型消息的内存模拟器。Pi Agent Core 收到第一条消息中的工具请求后，会执行读取战斗状态的回调，再把结果交给模拟器生成回答，因此无需 API Key 就能检查完整的工具调用流程。Agent 封装位于 `apps/server/src/agent`，业务代码通过该模块的入口使用它。目前 workspace 只有后端，尚未创建 React 前端。

## 安装和运行

请使用 Node.js 22.19.0 或更新版本，并在 `AIRPCombat` 目录执行以下命令。根目录的 npm workspace 配置会将任务转交给 `apps/server`；后端 `package.json` 声明了 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai`，两者均固定为 `1.5.2`。

```sh
npm install
npm run typecheck
npm run build
npm test
npm run agent:demo
```

TypeScript 使用 `NodeNext` 模块配置，编译产物写入 `apps/server/dist`。测试会检查工具实际返回的数据是否进入模型的下一轮回答，并在离线状态下检查模型选择及缺少环境变量时的行为。此时无需配置真实模型服务。项目代码保持严格类型检查；`skipLibCheck` 跳过第三方声明检查，因为传递依赖中的 Google SDK 声明引用了未安装的可选 MCP 类型。

## 在后端使用 Agent

例如，在 `apps/server/src` 目录下创建业务文件，并在启动进程时载入后端环境变量后，可以这样回答“当前轮到谁行动”：

```ts
import { createBattleAgent, readAgentConfig } from './agent/index.js';

const agent = createBattleAgent(readAgentConfig(), async () => ({
  round: 1,
  activeActor: 'hero',
}));

const result = await agent.prompt('请读取当前战斗状态，告诉我轮到谁行动。');
console.log(result.text);
console.log(result.toolCalls);
```

`readAgentConfig()` 只读取进程环境变量；后面的 `agent:live` 脚本会负责载入 `.env`，自行编写的启动脚本也需要完成这一步。

`createBattleAgent` 的第二个参数是异步读取战斗状态的函数。模型请求 `get_battle_state` 时，模块调用该函数并将返回值交给模型。`prompt()` 等待这一过程结束，返回回答文本 `text` 和本次完成的工具名称列表 `toolCalls`。同一个实例保留对话上下文，应等待上一次 `prompt()` 完成后再发起下一次请求；需要取消正在执行的请求时，调用 `agent.abort()`。业务层只需依赖模块导出的接口，不需要导入 Pi 类型。

## 接入真实模型

先在项目根目录复制环境变量模板，再填写后端配置：

```sh
cp apps/server/.env.example apps/server/.env
```

使用 DeepSeek 时，配置内容如下，API Key 由你填入本机文件。随后在项目根目录执行 `npm run agent:live`，脚本会读取后端 `.env`，使用真实模型运行同一份战斗状态示例。该请求会访问模型服务，并可能产生费用。

```dotenv
AGENT_PROVIDER=deepseek
AGENT_MODEL=deepseek-flash
DEEPSEEK_API_KEY=你的实际密钥
```

当前封装也支持 OpenAI：将 `AGENT_PROVIDER` 改为 `openai`，将 `AGENT_MODEL` 改为 `gpt-4o-mini`，并设置 `OPENAI_API_KEY`。模型名须存在于已安装 Pi 版本的模型目录中；`deepseek-flash` 来自 `1.5.2` 发布包的 DeepSeek 目录。模块使用 Pi 内置 provider 的官方服务地址，目前没有提供自定义 URL 配置入口。密钥仅由后端读取，`.env` 已被 Git 忽略；后续添加前端时，仍应通过后端调用 Agent，不应把密钥放入 `VITE_` 环境变量或发送给浏览器。

离线示例验证的是 Pi 工具调用流程，真实服务的认证及模型行为需要配置密钥后另行验证。当前 `get_battle_state` 返回模拟快照，项目尚未实现战斗规则或 AI GM 裁定逻辑。API 接入方式依据 [Agent Core 官方文档](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md) 和 [Pi AI 官方文档](https://github.com/earendil-works/pi/blob/main/packages/ai/README.md)，并以已安装的 `1.5.2` 发布包为准。
