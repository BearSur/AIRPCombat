import { createBattleAgent, createDemoAgent, readAgentConfig } from './index.js';
import { mockBattleState } from './mock.js';

const agent = process.argv.includes('--live')
  ? createBattleAgent(readAgentConfig(), async () => mockBattleState)
  : createDemoAgent();
const timeout = setTimeout(() => agent.abort(), 60_000);
try {
  console.log(await agent.prompt('请读取当前战斗状态，告诉我当前回合及行动者。'));
} catch {
  console.error('Agent example failed. Check server provider configuration and connectivity.');
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
}
