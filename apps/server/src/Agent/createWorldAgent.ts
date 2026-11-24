import { Agent } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';

import type { World } from '../Battle/World/World.js';
import { createGetWorldStateTool } from './tools/getWorldStateTool.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { battleAgentPrompt } from './prompts/battleAgentPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

export function createWorldAgent(world: World, additionalInstructions = ''): Agent {
    if (!process.env.DEEPSEEK_API_KEY) {
        throw new Error('请配置 DEEPSEEK_API_KEY');
    }

    const models = createModels();
    models.setProvider(deepseekProvider());

    const modelName = process.env.AGENT_MODEL ?? 'deepseek-flash';
    const model = models.getModel('deepseek', modelName);

    if (!model) {
        throw new Error(`找不到 DeepSeek 模型：${modelName}`);
    }

    const worldStateTool = createGetWorldStateTool(world);
    const battleTools = createBattleTools(world);

    const agent = new Agent({
        initialState: {
            model: model,
            thinkingLevel: 'high',
            systemPrompt: [battleAgentPrompt, additionalInstructions].filter(Boolean).join('\n\n'),
            tools: [worldStateTool, ...battleTools],
        },

        streamFn: (model, context, options) => {
            return models.streamSimple(model, context, options);
        },
    });

    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
