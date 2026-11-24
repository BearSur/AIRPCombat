import type { Agent, StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import type { AiCallLog, AiRequestInfo } from './aiCallLog.js';

// 一次实际模型请求的结果，不包含工具执行或玩家输入等待。
export interface AiCallRecord {
    // 从调用 streamFn 到模型响应结束的毫秒数，包含服务等待与流式接收。
    durationMs: number;
    uncachedInputTokens: number;
    // 缓存读取 token，属于输入，不再叠加到 totalTokens。
    cacheReadTokens: number;
    // 缓存写入 token，属于输入，不再叠加到 totalTokens。
    cacheWriteTokens: number;
    // 全部输入 token：非缓存输入、缓存读与缓存写之和。
    inputTokens: number;
    // Pi 归一化用量中的总 token，缓存和推理子项不重复累加。
    totalTokens: number;
    // 输出 token，包含推理 token。
    outputTokens: number;
    // Pi 提供的推理 token 明细，已计入输出。
    reasoningTokens?: number;
    failed: boolean;
    // 是否缺少可用的 token 用量，缺失时不估算。
    missingUsage: boolean;
}

export interface AiStats {
    // 已完成请求数，工具调用后再次请求模型也单独计数。
    calls: number;
    failedCalls: number;
    missingUsageCalls: number;
    totalTokens: number;
    outputTokens: number;
    totalDurationMs: number;
    averageDurationMs: number;
    // 累计输出 token 除以累计模型请求秒数，包含首字等待。
    outputTokensPerSecond: number;
}

export class AiMetrics {
    private readonly records: AiCallRecord[] = [];
    private readonly now: () => number;
    private log?: AiCallLog;

    constructor(now = () => performance.now()) { this.now = now; }

    setLog(log: AiCallLog): void { this.log = log; }

    // 发起模型调用时开始计时，返回只会结算一次的完成回调。
    beginCall(info?: AiRequestInfo, messages?: readonly Message[]): (message?: AssistantMessage, error?: unknown) => void {
        const callLog = this.log;
        const callId = callLog?.startCall(info, messages);
        const startedAtMs = this.now();
        let completed = false;
        return (message, error) => {
            if (completed) return;
            completed = true;
            const failed = !message || message.stopReason === 'error' || message.stopReason === 'aborted';
            const usage = message?.usage;
            const record: AiCallRecord = {
                durationMs: Math.max(0, this.now() - startedAtMs),
                uncachedInputTokens: usage?.input ?? 0,
                cacheReadTokens: usage?.cacheRead ?? 0,
                cacheWriteTokens: usage?.cacheWrite ?? 0,
                inputTokens: (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0),
                totalTokens: usage?.totalTokens ?? 0,
                outputTokens: usage?.output ?? 0,
                reasoningTokens: usage?.reasoning,
                failed,
                missingUsage: !usage || (failed && usage.totalTokens === 0),
            };
            this.records.push(record);
            if (callLog && callId !== undefined) callLog.finishCall(callId, record, message, error);
        };
    }

    // 返回累计统计副本，不把两次调用之间的时间计入耗时。
    snapshot(): AiStats {
        const totalDurationMs = this.records.reduce((sum, record) => sum + record.durationMs, 0);
        const outputTokens = this.records.reduce((sum, record) => sum + record.outputTokens, 0);
        return {
            calls: this.records.length,
            failedCalls: this.records.filter(record => record.failed).length,
            missingUsageCalls: this.records.filter(record => record.missingUsage).length,
            totalTokens: this.records.reduce((sum, record) => sum + record.totalTokens, 0),
            outputTokens,
            totalDurationMs,
            averageDurationMs: this.records.length ? totalDurationMs / this.records.length : 0,
            outputTokensPerSecond: totalDurationMs > 0 ? outputTokens / (totalDurationMs / 1000) : 0,
        };
    }
}

// 包装实际请求入口；监听 result 不消费或替换模型事件流。
export function measureModelCalls(streamFn: StreamFn, metrics: AiMetrics): StreamFn {
    return async (model, context, options) => {
        const finishCall = metrics.beginCall({
            provider: model.provider, model: model.id,
            messageCount: context.messages.length,
            contextBytes: Buffer.byteLength(JSON.stringify(context.messages), 'utf8'),
            thinkingLevel: options?.reasoning ?? 'off',
        }, context.messages);
        try {
            const stream = await streamFn(model, context, options);
            void stream.result().then(message => finishCall(message), error => finishCall(undefined, error));
            return stream;
        } catch (error) {
            finishCall(undefined, error);
            throw error;
        }
    };
}

const agentMetrics = new WeakMap<Agent, AiMetrics>();
const agentLogSubscriptions = new WeakMap<Agent, () => void>();

// 为 Agent 的实际模型调用安装一次统计，不计入 prompt 外层工具循环耗时。
export function trackAgentMetrics(agent: Agent): Agent {
    if (!agentMetrics.has(agent)) {
        const metrics = new AiMetrics();
        agent.streamFunction = measureModelCalls(agent.streamFunction, metrics);
        agentMetrics.set(agent, metrics);
    }
    return agent;
}

export function getAgentStats(agent: Agent): AiStats {
    const metrics = agentMetrics.get(agent);
    if (!metrics) throw new Error('此 Agent 未安装调用统计');
    return metrics.snapshot();
}

// 给已经安装统计的 Agent 附加日志，不重复包装模型请求入口。
export function setAgentLog(agent: Agent, log: AiCallLog): () => void {
    const metrics = agentMetrics.get(agent);
    if (!metrics) throw new Error('此 Agent 未安装调用统计');
    agentLogSubscriptions.get(agent)?.();
    metrics.setLog(log);
    const unsubscribe = agent.subscribe(event => log.recordAgentEvent(event));
    agentLogSubscriptions.set(agent, unsubscribe);
    return unsubscribe;
}
