import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import type { AiStats } from '../Agent/telemetry/aiMetrics.js';

// 仅提取模型最终回复，隐藏工具调用之间的计划、分析和计算文本。
export function finalReplyText(event: AgentEvent): string | undefined {
    if (event.type !== 'message_end' || event.message.role !== 'assistant') return undefined;
    const message = event.message;
    if (message.stopReason !== 'stop' && message.stopReason !== 'length') return undefined;
    if (message.content.some(block => block.type === 'toolCall')) return undefined;
    const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
    return text || undefined;
}

// 追踪值得叙述的变化，忽略例行动作恢复、Buff 扣轮和阶段推进。
export function narrativeState(encounter: Encounter): string {
    return JSON.stringify({
        finished: encounter.world.battleState.phase === 'finished',
        units: encounter.world.units.map(unit => ({
            id: unit.id, position: unit.gridPosition,
            resources: Object.fromEntries(Object.entries(unit.resources).filter(([key]) => key !== 'ACTION' && key !== 'MOVE')),
            buffs: unit.buffInstance.map(buff => ({ id: buff.id, name: buff.name })),
        })),
    });
}

// 紧凑显示会话累计数据；速率使用输出 token 和实际模型请求耗时。
export function formatAiStats(stats: AiStats): string {
    const summary = `AI 调用 ${stats.calls} 次 | 总 token ${stats.totalTokens}（输出 ${stats.outputTokens}） | 输出 ${stats.outputTokensPerSecond.toFixed(1)} token/s | AI 累计 ${(stats.totalDurationMs / 1000).toFixed(2)}s | 平均 ${(stats.averageDurationMs / 1000).toFixed(2)}s/次`;
    return summary + (stats.missingUsageCalls ? `\n其中 ${stats.missingUsageCalls} 次未上报用量，token 未估算。` : '')
        + (stats.failedCalls ? `\n失败或取消 ${stats.failedCalls} 次，耗时已计入。` : '');
}
