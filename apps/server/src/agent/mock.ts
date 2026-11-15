import { createModels } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { wrapAgent, type BattleState } from './runtime.js';

export const mockBattleState: BattleState = { round: 1, activeActor: 'hero' };

// 模拟模型响应，仍由真实 Pi Agent 循环执行工具并回传结果。
export function createDemoAgent(getBattleState = async () => mockBattleState) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('get_battle_state', {}), { stopReason: 'toolUse' }),
    context => {
      const result = context.messages.at(-1);
      if (result?.role !== 'toolResult' || result.isError) {
        throw new Error('Expected successful battle state tool result');
      }
      const text = result.content.filter(block => block.type === 'text').map(block => block.text).join('');
      return fauxAssistantMessage(`战斗状态：${text}`);
    },
  ]);
  return wrapAgent(faux.getModel(), models.streamSimple.bind(models), getBattleState);
}
