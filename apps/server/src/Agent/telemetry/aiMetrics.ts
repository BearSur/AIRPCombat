import type { Agent, StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import type { AiCallLog, AiRequestInfo } from './aiCallLog.js';

// 一次实际模型请求的结果，不包含工具执行或玩家输入等待。
export interface AiCallRecord {
    // 从调用 streamFn 到模型响应结束的毫秒数，包含服务等待与流式接收。
    durationMs: number;
    // 非缓存输入 token。
    uncachedInputTokens: number;
    // 缓存读取 token，属于输入，不再叠加到 totalTokens。
    cacheReadTokens: number;
    // 缓存写入 token，属于输入，不再叠加到 totalTokens。
    cacheWriteTokens: number;
    // 全部输入 token：非缓存输入、缓存读与缓存写之和。
    inputTokens: number;
    // 服务上报的总 token，缓存和推理子项不重复累加。
    totalTokens: number;
    // 服务上报的输出 token，包含其已计入的推理 token。
    outputTokens: number;
    // 推理 token 是输出的子项；服务未提供时省略，不再次累加。
    reasoningTokens?: number;
    // 请求是否失败或取消。
    failed: boolean;
    // 是否缺少可用的 token 用量，缺失时不估算。
    missingUsage: boolean;
}

// 当前会话中所有已完成模型请求的统计。
export interface AiStats {
    // 已完成请求数，工具调用后再次请求模型也单独计数。
    calls: number;
    // 失败或取消的请求数。
    failedCalls: number;
    // 未获得可用用量的请求数。
    missingUsageCalls: number;
    // 各次请求服务上报的总 token 之和。
    totalTokens: number;
    // 各次请求输出 token 之和。
    outputTokens: number;
    // 各次模型请求耗时之和。
    totalDurationMs: number;
    // 累计模型请求耗时除以已完成请求数。
    averageDurationMs: number;
    // 累计输出 token 除以累计模型请求秒数，包含首字等待。
    outputTokensPerSecond: number;
}

// 收集模型请求数据，使用可注入的单调时钟进行离线验证。
export class AiMetrics {
    // 仅保存数值，不记录提示词、回答或密钥。
    private readonly records: AiCallRecord[] = [];
    // 毫秒单调时钟，不受系统时间调整影响。
    private readonly now: () => number;
    // 可选的会话日志；不影响现有内存统计与请求策略。
    private log?: AiCallLog;

    // 默认使用 performance.now，测试可提供确定性的时钟。
    constructor(now = () => performance.now()) { this.now = now; }

    // 将后续实际模型调用写入指定的会话日志。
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
        // 请求正文按增量保存，日志序列化开销不计入模型耗时。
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

// 统计按 Agent 实例隔离，不改变其公开返回类型。
const agentMetrics = new WeakMap<Agent, AiMetrics>();
// 保存日志订阅清理函数，重复挂载时不会重复记录。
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

// 读取该 Agent 的会话累计统计。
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
