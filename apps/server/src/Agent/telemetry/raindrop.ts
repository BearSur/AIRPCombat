import { randomUUID } from 'node:crypto';
import type { Agent } from '@earendil-works/pi-agent-core';
import { createRaindropPiAgent } from '@raindrop-ai/pi-agent';

// 按 Agent 保存关闭操作，重复挂载不会重复上传同一次调用。
const shutdownHandlers = new WeakMap<Agent, () => Promise<void>>();

// 配置本地 Workshop 或云端 Write Key 后订阅模型与工具事件。
export function trackAgentWithRaindrop(agent: Agent): Agent {
    const writeKey = process.env.RAINDROP_WRITE_KEY?.trim();
    const localWorkshopUrl = process.env.RAINDROP_LOCAL_DEBUGGER?.trim() || null;
    if ((!writeKey && !localWorkshopUrl) || shutdownHandlers.has(agent)) return agent;

    const client = createRaindropPiAgent({
        // 使用独立的 Raindrop 写入凭证，不复用模型服务密钥。
        writeKey,
        // 可选的项目 slug；留空使用 Raindrop 默认项目。
        projectId: process.env.RAINDROP_PROJECT_ID?.trim() || undefined,
        // 可选的玩家标识，供控制台筛选。
        userId: process.env.RAINDROP_USER_ID?.trim() || undefined,
        // 同一个 Agent 的多个阶段归入同一个会话。
        convoId: randomUUID(),
        // 在控制台区分本项目的请求。
        eventName: 'airpcombat_agent_prompt',
        // 上传前启用 SDK 提供的敏感信息脱敏。
        redactPii: true,
        // 退出时最多等待五秒发送剩余数据。
        flushTimeoutMs: 5_000,
        // 显式指定本地接收地址；未配置时关闭自动探测。
        localWorkshopUrl,
    });
    const unsubscribe = client.subscribe(agent, { runName: 'AIRPCombat 战斗 Agent' });
    let shutdownPromise: Promise<void> | undefined;
    // 先解除订阅，再发送队列；重复关闭复用同一个 Promise。
    shutdownHandlers.set(agent, () => {
        shutdownPromise ??= (async () => {
            unsubscribe();
            const shutdownResult = await client.shutdown();
            if (shutdownResult.timedOut || shutdownResult.dropped || shutdownResult.queued || shutdownResult.inFlight) {
                console.warn('Raindrop 追踪未全部送达，请检查网络和 Write Key。');
            }
        })();
        return shutdownPromise;
    });
    return agent;
}

// 调用方应在 Agent 请求结束后的 finally 中等待发送，避免进程退出丢失追踪。
export async function shutdownAgentRaindrop(agent: Agent): Promise<void> {
    await shutdownHandlers.get(agent)?.();
}
