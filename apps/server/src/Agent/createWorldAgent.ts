// 普通 import 导入运行时需要的类或函数；Agent 是类，后面会用 new 创建实例。
import { Agent } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';

// import type 只导入类型；下面的普通 import 导入可调用的工具工厂函数。
import type { World } from '../Battle/World/World.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { battleAgentPrompt } from './prompts/battleAgentPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

// 紧凑版；展开版见 createWorldAgentExpanded.ts。
// world: World 是参数类型，): Agent 是返回类型。此函数创建 Agent，尚未向模型提问。
export function createWorldAgent(world: World, additionalInstructions = ''): Agent {
    // process.env 是 Node.js 的环境变量入口；! 表示逻辑非，空值会进入分支。
    if (!process.env.DEEPSEEK_API_KEY) {
        // new Error 创建错误对象；throw 抛出错误并中止当前正常执行流程。
        throw new Error('请配置 DEEPSEEK_API_KEY');
    }

    // const 声明的变量不能重新赋值，但变量指向的对象仍可修改。
    const models = createModels();
    // 先执行内层 deepseekProvider() 创建提供商，再交给外层 setProvider 注册。
    models.setProvider(deepseekProvider());

    // ?? 是空值合并：左边是 undefined 或 null 时才使用右边，空字符串不会触发默认值。
    const modelName = process.env.AGENT_MODEL ?? 'deepseek-flash';
    const model = models.getModel('deepseek', modelName);

    // 找不到模型时会返回 undefined；通过检查后，TypeScript 知道后面的 model 存在。
    if (!model) {
        // 反引号创建模板字符串，${modelName} 把变量的值插入字符串。
        throw new Error(`找不到 DeepSeek 模型：${modelName}`);
    }

    const worldStateTool = createGetWorldStateTool(world);
    const battleTools = createBattleTools(world);

    // new 调用构造函数；圆括号里只有一个参数，即 { ... } 创建的配置对象。
    const agent = new Agent({
        // initialState 的值是另一个对象，用来填写 Agent 的初始状态。
        initialState: {
            // 左边 model 是配置成员名，右边 model 是上面找到的模型变量。
            model: model,
            // 启用模型的 high 级别思考模式。
            thinkingLevel: 'high',
            // 场景可补充角色控制权和规则，通用工具不绑定具体遭遇。
            systemPrompt: [battleAgentPrompt, additionalInstructions].filter(Boolean).join('\n\n'),
            // 注册完整查询与战斗工具；注册本身不会执行工具。
            tools: [worldStateTool, ...battleTools],
        },

        // => 定义箭头函数（类似 lambda）；这里把函数交给 Agent 保存，没有调用它。
        // 参数类型由 Agent 的接口推导。这里的 model 是回调参数，遮蔽了外层同名变量。
        // 函数使用外层 models，形成闭包；Agent 需要请求模型时才会执行这个函数。
        streamFn: (model, context, options) => {
            // 把模型、对话上下文和请求选项交给 Pi AI，并返回它产生的响应事件流。
            return models.streamSimple(model, context, options);
        },
    });

    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
