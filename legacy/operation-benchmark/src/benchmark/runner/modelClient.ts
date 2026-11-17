// 真实模型只通过 Pi 发一次请求；脚本化客户端只用于离线调度测试。
import { createModels, calculateCost, clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import type { AssistantMessage, Context, Message, Tool } from '@earendil-works/pi-ai';
import type { ToolCallInput } from '../types.js';

// 一次模型往返的公开记录。
export interface ModelTurn {
    // 接口返回的助手消息。没有真实接口时为空。
    message?: AssistantMessage;
    // 停止原因。
    stopReason: string;
    // 可见文本。
    text: string;
    // 接口实际返回的思考，没有则为空。
    thinking?: string;
    // 工具调用。
    toolCalls: ToolCallInput[];
    // 服务上报的用量；缺失时为空。
    usage?: {
        // 非缓存输入。
        input: number;
        // 输出。
        output: number;
        // 缓存读取。
        cacheRead: number;
        // 缓存写入。
        cacheWrite: number;
        // 服务上报的总量。
        totalTokens: number;
        // 推理子项。
        reasoning?: number;
    };
    // 目录估算费用，不是账单实付。
    estimatedCostUsd?: number;
    // 提供商是否声明这是实付。
    providerBilled?: boolean;
    // 错误正文。
    errorMessage?: string;
}

// 发给模型的一次请求。
export interface ModelRequest {
    // 阶段。
    phase: 'prepare' | 'execute';
    // 当前指令。
    instructionId?: string;
    // 系统提示。
    systemPrompt: string;
    // 已发生的对话。
    messages: Message[];
    // 本阶段工具。
    tools: Tool[];
    // 本轮用户消息。
    user: string;
}

// 可替换的模型客户端。
export interface ModelClient {
    // 实际使用的模型配置。
    readonly config: Record<string, unknown>;
    // 发起一次请求，不继续工具循环。
    complete(request: ModelRequest): Promise<ModelTurn>;
}

// 读取已配置的 DeepSeek。缺密钥时抛出，不创建假响应。
export function createDeepSeekClient(limits: { timeoutMs: number; maxOutputTokens: number }): ModelClient {
    if (!process.env.DEEPSEEK_API_KEY) throw new Error('缺少环境变量 DEEPSEEK_API_KEY');
    const models = createModels();
    models.setProvider(deepseekProvider());
    const modelId = process.env.AGENT_MODEL ?? 'deepseek-flash';
    const model = models.getModel('deepseek', modelId);
    if (!model) throw new Error('找不到 DeepSeek 模型：' + modelId);
    const thinkingLevel = clampThinkingLevel(model, 'high');
    const reasoning = thinkingLevel === 'off' ? undefined : thinkingLevel;
    const config = {
        provider: model.provider, model: model.id, api: model.api,
        thinkingLevel, supportedThinkingLevels: getSupportedThinkingLevels(model),
        temperatureSent: false,
        temperatureNote: '目录没有 temperature 采样参数；思考请求不发送 temperature。',
        maxOutputTokens: limits.maxOutputTokens, timeoutMs: limits.timeoutMs, maxRetries: 0,
        price: { source: '@earendil-works/pi-ai model catalog', currency: 'USD', unit: 'per 1_000_000 tokens', rates: model.cost, billed: false },
    };
    return {
        config,
        async complete(request) {
            const context: Context = { systemPrompt: request.systemPrompt, messages: [...request.messages, { role: 'user', content: request.user, timestamp: Date.now() }], tools: request.tools };
            const stream = models.streamSimple(model, context, {
                reasoning, maxTokens: limits.maxOutputTokens, timeoutMs: limits.timeoutMs, maxRetries: 0,
            });
            const message = await stream.result();
            return turnFromMessage(model, message);
        },
    };
}

// 把 Pi 的助手消息收成运行器记录。用量缺失时不补零冒充成功。
export function turnFromMessage(model: { cost: { input: number; output: number; cacheRead: number; cacheWrite: number } }, message: AssistantMessage): ModelTurn {
    const toolCalls: ToolCallInput[] = [];
    const texts: string[] = [];
    let thinking: string | undefined;
    for (const block of message.content) {
        if (block.type === 'text') texts.push(block.text);
        if (block.type === 'thinking' && !block.redacted) thinking = block.thinking;
        if (block.type === 'toolCall') {
            toolCalls.push({ id: block.id, name: block.name, arguments: block.arguments, argumentsError: block.argumentsError });
        }
    }
    const usage = message.usage;
    const missing = !usage || ((message.stopReason === 'error' || message.stopReason === 'aborted') && usage.totalTokens === 0);
    const estimated = !missing && usage ? calculateCost(model as never, usage) : undefined;
    return {
        message, stopReason: message.stopReason, text: texts.join(''), thinking, toolCalls,
        usage: missing || !usage ? undefined : {
            input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite,
            totalTokens: usage.totalTokens, reasoning: usage.reasoning,
        },
        estimatedCostUsd: estimated?.total,
        providerBilled: usage?.cost.totalFromProvider === true,
        errorMessage: message.errorMessage,
    };
}
