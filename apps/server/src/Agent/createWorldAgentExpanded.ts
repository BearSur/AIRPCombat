// 展开版与 createWorldAgent.ts 对照：分别创建状态和配置，用具名函数处理模型请求。
import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentInitialState, AgentOptions, AgentTool } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
// 以下类型描述请求函数的输入和输出；import type 不会增加运行时对象。
import type {
    Api,
    AssistantMessageEventStream,
    Model,
    SimpleStreamOptions,
    TranscriptContext,
} from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import type { World } from '../Battle/World/World.js';
import { createGetWorldStateToolExpanded } from './tools/getWorldStateToolExpanded.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { battleAgentPrompt } from './prompts/battleAgentPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

// 与紧凑版接收相同的世界、创建相同配置的 Agent，但使用展开版工具工厂。
export function createWorldAgentExpanded(world: World, additionalInstructions = ''): Agent {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    // ! 是逻辑非；保持与紧凑版相同的密钥检查，不打印密钥内容。
    if (!apiKey) {
        throw new Error('请配置 DEEPSEEK_API_KEY');
    }

    const models = createModels();
    const provider = deepseekProvider();
    models.setProvider(provider);

    // let 允许变量重新赋值。这里用普通 if 展开紧凑版的 ?? 运算。
    let modelName = process.env.AGENT_MODEL;
    // === 是严格相等，|| 表示“或者”；空字符串仍然保留，与 ?? 的行为一致。
    if (modelName === undefined || modelName === null) {
        modelName = 'deepseek-flash';
    }

    const model = models.getModel('deepseek', modelName);
    if (!model) {
        // 用 + 拼接字符串，对应紧凑版的模板字符串。
        throw new Error('找不到 DeepSeek 模型：' + modelName);
    }

    const worldStateTool = createGetWorldStateToolExpanded(world);
    // AgentTool[] 是工具对象数组；push 放入工具，不执行工具。
    const tools: AgentTool[] = [];
    tools.push(worldStateTool);
    tools.push(...createBattleTools(world));

    const systemPrompt: string = [battleAgentPrompt, additionalInstructions].filter(Boolean).join('\n\n');

    // 先准备好每个值，再创建一层状态对象，避免在 new Agent 内多层嵌套。
    // Pi 把 systemPrompt 标为 readonly，因此创建时填写，不能创建后再给该成员赋值。
    const initialState: AgentInitialState = {
        model: model,
        // 与紧凑版一致，启用 high 级别思考模式。
        thinkingLevel: 'high',
        systemPrompt: systemPrompt,
        tools: tools,
    };

    // 这是有名字的普通函数，对应紧凑版的箭头函数。
    // Model<Api> 的尖括号提供泛型类型参数，形式类似 C++ 模板；这里只用于检查模型类型。
    // TranscriptContext 是对话上下文类型；这些类型名本身不会创建对象。
    // options? 中的 ? 表示参数可以省略；返回类型表示模型响应的事件流。
    // 函数定义在这里不会发起请求，要等 Agent 调用它才执行函数体。
    // 它仍然引用外层 models，因此仍是闭包；改用 function 不会消除闭包。
    function requestModel(
        selectedModel: Model<Api>,
        context: TranscriptContext,
        options?: SimpleStreamOptions,
    ): AssistantMessageEventStream {
        const responseStream = models.streamSimple(selectedModel, context, options);
        return responseStream;
    }

    // AgentOptions 是配置对象的接口，其中 streamFn 必须提供，所以创建对象时先填它。
    // 右边 requestModel 没有跟 ()，表示传递函数本身；若写 () 则是立即调用函数。
    const options: AgentOptions = {
        streamFn: requestModel,
    };
    options.initialState = initialState;

    // 最后把准备好的配置交给构造函数。这时只创建 Agent，还没有调用 prompt。
    const agent = new Agent(options);
    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
