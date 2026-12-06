import type { Agent, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { PromptAgentRole } from '../server/src/Agent/prompts/promptCustomization.js';

interface AgentLogContext {
    round: number;
    phase: string;
    agentId?: string;
    agentName?: string;
}
type ResponseContent =
    | { type: 'thinking'; thinking: string }
    | { type: 'text'; text: string };

export class BattleCallLog {
    private readonly lines: string[] = [];
    private readonly apiKeys: readonly string[];
    private eventId = 0;
    private modelCallId = 0;

    constructor(apiKeys: string | readonly string[]) {
        const list = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
        this.apiKeys = [...new Set(list.map(key => key.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
        this.write('session_start', { schemaVersion: 1 });
    }

    write(type: string, fields: Record<string, unknown>): void {
        try {
            this.lines.push(JSON.stringify({
                type, eventId: ++this.eventId, timestamp: new Date().toISOString(), ...fields,
            }, (key, value: unknown) => {
                if (/^(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|secret)$/i.test(key)) return '[REDACTED]';
                if (typeof value !== 'string') return value;
                let text = value;
                for (const secret of this.apiKeys) {
                    text = text.replaceAll(secret, '[REDACTED]');
                }
                return text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
            }) + '\n');
        } catch {
            console.warn('AIRPCombat 无法记录战斗日志事件', type);
        }
    }

    trackAgent(agent: Agent, agentRole: PromptAgentRole, battleContext?: () => AgentLogContext): () => void {
        const stream = agent.streamFunction;
        let currentModelCallId: number | undefined;

        agent.streamFunction = async (model, context, options) => {
            const modelCallId = ++this.modelCallId;
            currentModelCallId = modelCallId;
            this.write('model_call_start', {
                agentRole, modelCallId, model: model.id, provider: model.provider,
                messageCount: context.messages.length, ...battleContext?.(),
            });
            const startedAt = performance.now();
            const finish = (response?: AssistantMessage, error?: unknown) => {
                this.write('model_call_end', {
                    agentRole, modelCallId, ...battleContext?.(), durationMs: performance.now() - startedAt,
                    stopReason: response?.stopReason ?? 'exception', usage: response?.usage,
                    error: response?.errorMessage ?? (error === undefined ? undefined : String(error)),
                content: response?.content.flatMap<ResponseContent>(block => {
                    if (block.type === 'text') return [{ type: block.type, text: block.text }];
                    if (block.type === 'thinking' && !block.redacted) {
                        return [{ type: block.type, thinking: block.thinking }];
                    }
                    return [];
                }),
                });
            };
            try {
                const response = await stream(model, context, options);
                void response.result().then(message => finish(message), error => finish(undefined, error));
                return response;
            } catch (error) {
                finish(undefined, error);
                throw error;
            }
        };

        const unsubscribe = agent.subscribe(event => {
            if (event.type === 'agent_start') {
                currentModelCallId = undefined;
                this.write('task_start', { agentRole, ...battleContext?.() });
            } else if (event.type === 'agent_end') {
                this.write('task_end', { agentRole, modelCallId: currentModelCallId, error: agent.state.errorMessage, ...battleContext?.() });
            } else if (event.type === 'tool_execution_start') {
                this.write('tool_call', {
                    agentRole, modelCallId: currentModelCallId, toolCallId: event.toolCallId,
                    toolName: event.toolName, args: event.args, ...battleContext?.(),
                });
            } else if (event.type === 'tool_execution_update' && event.toolName === 'execute_operations') {
                const result: AgentToolResult = event.partialResult;
                this.write('tool_progress', {
                    agentRole, modelCallId: currentModelCallId, toolCallId: event.toolCallId,
                    toolName: event.toolName, result: result.details, ...battleContext?.(),
                });
            } else if (event.type === 'tool_execution_end') {
                const result: AgentToolResult = event.result;
                this.write('tool_result', {
                    agentRole, modelCallId: currentModelCallId, toolCallId: event.toolCallId,
                    toolName: event.toolName, isError: event.isError, executed: event.durationMs !== undefined,
                    durationMs: event.durationMs, result: result.details,
                    error: event.isError ? result.content.find(block => block.type === 'text')?.text : undefined,
                    ...battleContext?.(),
                });
            }
        });
        return () => {
            unsubscribe();
            agent.streamFunction = stream;
        };
    }

    toJsonl(): string {
        return this.lines.join('');
    }
}
