import assert from 'node:assert/strict';
import test from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { createGoblinAmbush } from '../Battle/encounters/goblinAmbush.js';
import { BuffInstance } from '../Battle/Unit/BuffInstance.js';
import { finalReplyText, formatAiStats, narrativeState } from './chatPresentation.js';
import { AiMetrics } from '../Agent/telemetry/aiMetrics.js';

// 本地响应样本，区分工具调用中的计划与真正面向玩家的回复。
function message(text: string, stopReason: AssistantMessage['stopReason']): AssistantMessage {
    return {
        role: 'assistant', content: [{ type: 'text', text }],
        api: 'openai-completions', provider: 'deepseek', model: 'offline', timestamp: Date.now(), stopReason,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
}

test('隐藏调用工具时的中间文本与错误残文，只展示最终回复', () => {
    assert.equal(finalReplyText({ type: 'message_end', message: message('先查询，再扣资源', 'toolUse') }), undefined);
    assert.equal(finalReplyText({ type: 'message_end', message: message('未完成的回复', 'error') }), undefined);
    assert.equal(finalReplyText({ type: 'message_end', message: message('你挥剑落空，哥布林侧身躲过。', 'stop') }), '你挥剑落空，哥布林侧身躲过。');
    const withTool = message('我将调用工具', 'stop');
    withTool.content.push({ type: 'toolCall', id: 'offline', name: 'get_units', arguments: {} });
    assert.equal(finalReplyText({ type: 'message_end', message: withTool }), undefined);
});

test('例行阶段切换和资源恢复不触发叙述，伤害、位移和状态解除触发', () => {
    const encounter = createGoblinAmbush();
    const unit = encounter.world.units[0]!;
    const initial = narrativeState(encounter);
    encounter.world.battleState.phase = 'acting';
    unit.resources.MOVE!.current = 4;
    unit.resources.ACTION!.current = 1;
    assert.equal(narrativeState(encounter), initial);
    unit.resources.HP!.current -= 1;
    assert.notEqual(narrativeState(encounter), initial);
    const wounded = narrativeState(encounter);
    unit.gridPosition.x += 1;
    assert.notEqual(narrativeState(encounter), wounded);
    unit.buffInstance.push(new BuffInstance({ id: 'buff_1', name: '燃烧', description: '持续伤害', remainingRounds: 2 }));
    const burning = narrativeState(encounter);
    unit.buffInstance[0]!.remainingRounds = 1;
    assert.equal(narrativeState(encounter), burning);
    unit.buffInstance.splice(0, 1);
    assert.notEqual(narrativeState(encounter), burning);
});

test('空统计可显示，失败或缺少用量时说明统计口径', () => {
    const metrics = new AiMetrics(() => 0);
    const empty = formatAiStats(metrics.snapshot());
    assert.match(empty, /总 token 0/);
    assert.match(empty, /0.0 token\/s/);
    metrics.beginCall()();
    const failed = formatAiStats(metrics.snapshot());
    assert.match(failed, /未上报用量/);
    assert.match(failed, /失败或取消 1 次/);
    assert.doesNotMatch(failed, /NaN|Infinity/);
});
