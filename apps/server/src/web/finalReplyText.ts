import type { AgentEvent } from '@earendil-works/pi-agent-core';

// 仅提取模型最终回复，隐藏工具调用之间的计划、分析和计算文本。
export function finalReplyText(event: AgentEvent): string | undefined {
    if (event.type !== 'message_end' || event.message.role !== 'assistant') return undefined;
    const message = event.message;
    if (message.stopReason !== 'stop' && message.stopReason !== 'length') return undefined;
    if (message.content.some(block => block.type === 'toolCall')) return undefined;
    const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
    return text || undefined;
}
