import { randomUUID } from 'node:crypto';
import type { Agent } from '@earendil-works/pi-agent-core';
import { createRaindropPiAgent } from '@raindrop-ai/pi-agent';

const shutdownHandlers = new WeakMap<Agent, () => Promise<void>>();

// 配置本地 Workshop 或云端 Write Key 后订阅模型与工具事件。
export function trackAgentWithRaindrop(agent: Agent, runName = 'AIRPCombat 战斗 Agent'): Agent {
    const writeKey = process.env.RAINDROP_WRITE_KEY?.trim();
    const localWorkshopUrl = process.env.RAINDROP_LOCAL_DEBUGGER?.trim() || null;
    if ((!writeKey && !localWorkshopUrl) || shutdownHandlers.has(agent)) return agent;

    const client = createRaindropPiAgent({
        writeKey,
        // 可选的项目 slug；留空使用 Raindrop 默认项目。
        projectId: process.env.RAINDROP_PROJECT_ID?.trim() || undefined,
        userId: process.env.RAINDROP_USER_ID?.trim() || undefined,
        convoId: randomUUID(),
        eventName: 'airpcombat_agent_prompt',
        redactPii: true,
        flushTimeoutMs: 5_000,
        // 显式指定本地接收地址；未配置时关闭自动探测。
        localWorkshopUrl,
    });
    const unsubscribe = client.subscribe(agent, { runName });
    let shutdownPromise: Promise<void> | undefined;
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
