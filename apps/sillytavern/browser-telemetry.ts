import type { Agent } from '@earendil-works/pi-agent-core';

export class AiCallLog {
    readonly path = '浏览器内存';

    recordPlayerInput() {}
    close() {}
}

export function trackAgentMetrics(agent: Agent): Agent {
    return agent;
}

export function setAgentLog() {
    return () => {};
}

export function getAgentStats() {
    return undefined;
}

export function trackAgentWithRaindrop(agent: Agent): Agent {
    return agent;
}

export async function shutdownAgentRaindrop() {}
