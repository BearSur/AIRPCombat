import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';

export function createDeepSeekAgent(systemPrompt: string, tools: AgentTool[]): Agent {
    if (!process.env.DEEPSEEK_API_KEY) throw new Error('请配置 DEEPSEEK_API_KEY');

    const models = createModels();
    models.setProvider(deepseekProvider());
    const modelName = process.env.AGENT_MODEL ?? 'deepseek-flash';
    const model = models.getModel('deepseek', modelName);
    if (!model) throw new Error(`找不到 DeepSeek 模型：${modelName}`);

    return new Agent({
        initialState: { model, thinkingLevel: 'high', systemPrompt, tools },
        streamFn: (model, context, options) => models.streamSimple(model, context, options),
    });
}
