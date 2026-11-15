import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattleAgent, createDemoAgent, readAgentConfig } from './index.js';

test('Pi executes the tool and sends its actual result to the next model turn', async () => {
  let calls = 0;
  const agent = createDemoAgent(async () => {
    calls++;
    return { round: 7, activeActor: 'test-actor' };
  });
  const result = await agent.prompt('Read the battle state');
  assert.equal(calls, 1);
  assert.deepEqual(result.toolCalls, ['get_battle_state']);
  assert.match(result.text, /"round":7/);
  assert.match(result.text, /test-actor/);
});

test('missing credentials and invalid provider fail before requests', () => {
  assert.throws(() => readAgentConfig({}), /Missing DEEPSEEK_API_KEY/);
  assert.throws(() => readAgentConfig({ AGENT_PROVIDER: 'invalid' }), /AGENT_PROVIDER/);
});

test('both real provider catalogs import and validate model selection offline', () => {
  for (const [provider, model] of [['deepseek', 'deepseek-flash'], ['openai', 'gpt-4o-mini']] as const) {
    const agent = createBattleAgent({ provider, model, apiKey: 'test-placeholder' }, async () => ({ round: 1, activeActor: 'hero' }));
    assert.equal(typeof agent.prompt, 'function');
    assert.throws(() => createBattleAgent({ provider, model: 'invalid-model', apiKey: 'test-placeholder' }, async () => ({ round: 1, activeActor: 'hero' })), /Unknown model/);
  }
});

test('tool failures reject the business call', async () => {
  const agent = createDemoAgent(async () => { throw new Error('unavailable'); });
  await assert.rejects(agent.prompt('Read battle state'), /Battle state tool failed/);
});
