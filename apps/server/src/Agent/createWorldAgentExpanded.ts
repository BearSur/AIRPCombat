import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentInitialState, AgentOptions, AgentTool } from '@earendil-works/pi-agent-core';
import { createModels } from '@earendil-works/pi-ai';
import type {
    Api,
    AssistantMessageEventStream,
    Model,
    SimpleStreamOptions,
    TranscriptContext,
} from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { World } from '../Battle/World/World.js';
import { createGetWorldStateToolExpanded } from './tools/getWorldStateToolExpanded.js';
import { createBattleTools } from './tools/createBattleTools.js';
import { buildBattleSystemPrompt } from './prompts/battleSystemPrompt.js';
import { trackAgentMetrics } from './telemetry/aiMetrics.js';
import { trackAgentWithRaindrop } from './telemetry/raindrop.js';
import { attachOperationScheduling } from './attachOperationScheduling.js';

export function createWorldAgentExpanded(world: World, battleContext: Encounter | string = ''): Agent {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
        throw new Error('请配置 DEEPSEEK_API_KEY');
    }

    const models = createModels();
    const provider = deepseekProvider();
    models.setProvider(provider);

    let modelName = process.env.AGENT_MODEL;
    if (modelName === undefined || modelName === null) {
        modelName = 'deepseek-flash';
    }

    const model = models.getModel('deepseek', modelName);
    if (!model) {
        throw new Error('找不到 DeepSeek 模型：' + modelName);
    }

    const worldStateTool = createGetWorldStateToolExpanded(world);
    const tools: AgentTool[] = [];
    tools.push(worldStateTool);
    tools.push(...createBattleTools(world));

    const systemPrompt = buildBattleSystemPrompt(battleContext);

    // Pi 把 systemPrompt 标为 readonly，因此创建时填写，不能创建后再给该成员赋值。
    const initialState: AgentInitialState = {
        model: model,
        thinkingLevel: 'high',
        systemPrompt: systemPrompt,
        tools: tools,
    };

    function requestModel(
        selectedModel: Model<Api>,
        context: TranscriptContext,
        options?: SimpleStreamOptions,
    ): AssistantMessageEventStream {
        const responseStream = models.streamSimple(selectedModel, context, options);
        return responseStream;
    }

    const options: AgentOptions = {
        streamFn: requestModel,
    };
    options.initialState = initialState;

    const agent = new Agent(options);
    return trackAgentWithRaindrop(trackAgentMetrics(attachOperationScheduling(agent)));
}
