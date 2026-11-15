import { Agent, type AgentTool, type StreamFn } from '@earendil-works/pi-agent-core';
import { createModels, type Api, type Model } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';

export interface BattleState {
  round: number;
  activeActor: string;
}

export interface BattleAgent {
  prompt(text: string): Promise<{ text: string; toolCalls: string[] }>;
  abort(): void;
}

export interface AgentConfig {
  provider: 'deepseek' | 'openai';
  model: string;
  apiKey: string;
}

// 仅在后端读取配置，错误信息不包含环境变量值。
export function readAgentConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const provider = env.AGENT_PROVIDER ?? 'deepseek';
  if (provider !== 'deepseek' && provider !== 'openai') {
    throw new Error('AGENT_PROVIDER must be deepseek or openai');
  }
  const keyName = provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'OPENAI_API_KEY';
  const apiKey = env[keyName]?.trim();
  if (!apiKey) throw new Error(`Missing ${keyName}`);
  const model = env.AGENT_MODEL?.trim();
  if (!model) throw new Error('Missing AGENT_MODEL');
  return { provider, model, apiKey };
}

// 工具和 Pi 类型留在模块内部，业务层只提供战斗快照读取函数。
export function wrapAgent(model: Model<Api>, streamFn: StreamFn, getBattleState: () => Promise<BattleState>, apiKey?: string): BattleAgent {
  const tool: AgentTool = {
    name: 'get_battle_state',
    label: '读取战斗状态',
    description: 'Read the current battle round and active actor.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute() {
      const state = await getBattleState();
      return { content: [{ type: 'text', text: JSON.stringify(state) }], details: state };
    },
  };
  const agent = new Agent({
    initialState: {
      model,
      systemPrompt: 'Read get_battle_state before answering questions about the current battle. Summarize the returned state. Do not invent rules or actions.',
      tools: [tool],
    },
    streamFn,
    ...(apiKey ? { getApiKey: () => apiKey } : {}),
  });
  return {
    abort: () => agent.abort(),
    async prompt(text) {
      const toolCalls: string[] = [];
      let toolFailed = false;
      const unsubscribe = agent.subscribe(event => {
        if (event.type === 'tool_execution_end') {
          if (event.isError) toolFailed = true;
          toolCalls.push(event.toolName);
        }
      });
      try {
        await agent.prompt(text);
        if (toolFailed) throw new Error('Battle state tool failed');
        if (agent.state.errorMessage) throw new Error('Agent provider request failed');
        const message = agent.state.messages.at(-1);
        if (message?.role !== 'assistant' || message.stopReason === 'error' || message.stopReason === 'aborted') {
          throw new Error('Agent did not complete an answer');
        }
        return {
          text: message.content.filter(block => block.type === 'text').map(block => block.text).join(''),
          toolCalls,
        };
      } finally {
        unsubscribe();
      }
    },
  };
}

export function createBattleAgent(config: AgentConfig, getBattleState: () => Promise<BattleState>): BattleAgent {
  const models = createModels();
  models.setProvider(config.provider === 'deepseek' ? deepseekProvider() : openaiProvider());
  const model = models.getModel(config.provider, config.model);
  if (!model) throw new Error('Unknown model for configured provider');
  return wrapAgent(model, models.streamSimple.bind(models), getBattleState, config.apiKey);
}
