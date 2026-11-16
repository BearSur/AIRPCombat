import type { Agent, StreamFn } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';

// 一次实际模型请求的结果，不包含工具执行或玩家输入等待。
export interface AiCallRecord {
    // 从调用 streamFn 到模型响应结束的毫秒数，包含服务等待与流式接收。
    durationMs: number;
    // 服务上报的总 token，缓存和推理子项不重复累加。
    totalTokens: number;
    // 服务上报的输出 token，包含其已计入的推理 token。
    outputTokens: number;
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

    // 默认使用 performance.now，测试可提供确定性的时钟。
    constructor(now = () => performance.now()) { this.now = now; }

    // 发起模型调用时开始计时，返回只会结算一次的完成回调。
    beginCall(): (message?: AssistantMessage) => void {
        const startedAt = this.now();
        let completed = false;
        return message => {
            if (completed) return;
            completed = true;
            const failed = !message || message.stopReason === 'error' || message.stopReason === 'aborted';
            const usage = message?.usage;
            this.records.push({
                durationMs: Math.max(0, this.now() - startedAt),
                totalTokens: usage?.totalTokens ?? 0,
                outputTokens: usage?.output ?? 0,
                failed,
                missingUsage: !usage || (failed && usage.totalTokens === 0),
            });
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
        const finish = metrics.beginCall();
        try {
            const stream = await streamFn(model, context, options);
            void stream.result().then(message => finish(message), () => finish());
            return stream;
        } catch (error) {
            finish();
            throw error;
        }
    };
}

// 统计按 Agent 实例隔离，不改变其公开返回类型。
const agentMetrics = new WeakMap<Agent, AiMetrics>();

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
