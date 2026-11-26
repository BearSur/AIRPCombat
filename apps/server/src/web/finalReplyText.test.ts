import assert from 'node:assert/strict';
import test from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { finalReplyText } from './finalReplyText.js';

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
