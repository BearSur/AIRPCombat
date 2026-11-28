import type { Agent } from '@earendil-works/pi-agent-core';
import type { ToolCall } from '@earendil-works/pi-ai';
import { ExecuteOperationsTool } from './tools/ExecuteOperationsTool.js';

const RECEIVED_ARGUMENTS_MARKER = '\n\nReceived arguments:\n';

function stripTrailingCommasOutsideStrings(rawJson: string): string {
    let result = '';
    let inString = false;
    let escaped = false;
    for (let index = 0; index < rawJson.length; index += 1) {
        const char = rawJson[index]!;
        if (inString) {
            result += char;
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            continue;
        }
        if (char === '"') {
            inString = true;
            result += char;
            continue;
        }
        if (char === ',') {
            let lookahead = index + 1;
            while (lookahead < rawJson.length && /\s/.test(rawJson[lookahead]!)) {
                lookahead += 1;
            }
            const nextChar = rawJson[lookahead];
            if (nextChar === '}' || nextChar === ']') continue;
        }
        result += char;
    }
    return result;
}

function tryParseJsonObject(candidateJson: string): Record<string, unknown> | undefined {
    try {
        const parsed: unknown = JSON.parse(candidateJson);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
        }
    } catch {
        // 严格解析失败，交由下一候选或原样报错。
    }
    return undefined;
}

// 仅做零歧义、不改语义的尾部闭合格式微修（多余 1~2 个 `}`、缺尾 `}`、引号外尾逗号）；其余损坏原样报错。
export function repairMalformedToolCallArguments(toolCall: ToolCall): boolean {
    if (!toolCall.argumentsError) return false;
    const markerIndex = toolCall.argumentsError.indexOf(RECEIVED_ARGUMENTS_MARKER);
    if (markerIndex === -1) return false;

    const rawJson = toolCall.argumentsError.slice(markerIndex + RECEIVED_ARGUMENTS_MARKER.length).trim();
    if (!rawJson.startsWith('{')) return false;

    const cleanedJson = stripTrailingCommasOutsideStrings(rawJson);
    const candidates: string[] = [];
    if (cleanedJson !== rawJson) candidates.push(cleanedJson);
    if (cleanedJson.endsWith('}')) candidates.push(cleanedJson.slice(0, -1));
    if (cleanedJson.endsWith('}}')) candidates.push(cleanedJson.slice(0, -2));
    candidates.push(cleanedJson + '}');

    for (const candidateJson of candidates) {
        const parsedArguments = tryParseJsonObject(candidateJson);
        if (parsedArguments) {
            toolCall.arguments = parsedArguments as ToolCall['arguments'];
            delete toolCall.argumentsError;
            return true;
        }
    }
    return false;
}

export function attachOperationScheduling(agent: Agent): Agent {
    const operationTool = agent.state.tools.find(tool => tool instanceof ExecuteOperationsTool);
    if (!(operationTool instanceof ExecuteOperationsTool)) {
        throw new Error('Agent 未注册 execute_operations');
    }
    agent.toolExecution = 'sequential';
    const previousHook = agent.beforeToolCall;
    let replyHasToolFailure = false;
    // 校验失败不会进入 before/after hooks，因此从最终执行事件捕获失败；同时在校验前先做无损 JSON 尾部微修。
    agent.subscribe(event => {
        if (event.type === 'agent_start') {
            replyHasToolFailure = false;
        } else if (event.type === 'message_end' && event.message.role === 'assistant') {
            replyHasToolFailure = false;
            for (const block of event.message.content) {
                if (block.type === 'toolCall') {
                    repairMalformedToolCallArguments(block);
                }
            }
        } else if (event.type === 'tool_execution_end' && event.isError) {
            replyHasToolFailure = true;
        }
    });
    agent.beforeToolCall = async (toolCallContext, signal) => {
        if ('operationBoundary' in toolCallContext && toolCallContext.operationBoundary === 'operation_start') {
            return previousHook?.(toolCallContext, signal);
        }
        if (replyHasToolFailure) {
            return { block: true, reason: '同一条回复中已有工具失败，本调用已跳过；请依据错误重新规划，保留此前已提交的 operation' };
        }
        if (toolCallContext.toolCall.name === operationTool.name && !('operationCallId' in toolCallContext)) {
            operationTool.beforeOperation = async (operationIndex, name, nestedSignal) => {
                const boundaryCall: ToolCall = {
                    type: 'toolCall',
                    id: `${toolCallContext.toolCall.id}/${operationIndex}`,
                    name: operationTool.name,
                    arguments: { name } as ToolCall['arguments'],
                };
                const boundaryContext = {
                    ...toolCallContext,
                    toolCall: boundaryCall,
                    args: boundaryCall.arguments,
                    operationBoundary: 'operation_start' as const,
                };
                const decision = await agent.beforeToolCall?.(boundaryContext, nestedSignal);
                if (decision?.block) {
                    throw new Error(decision.reason ?? 'operation 被调度阻止');
                }
            };
            operationTool.beforeCall = async (nestedToolCall, nestedArgs, nestedSignal) => {
                const nestedContext = { ...toolCallContext, toolCall: nestedToolCall, args: nestedArgs, operationCallId: toolCallContext.toolCall.id };
                const decision = await agent.beforeToolCall?.(nestedContext, nestedSignal);
                if (decision?.block) {
                    throw new Error(decision.reason ?? '内部调用被调度阻止');
                }
            };
        }
        return previousHook?.(toolCallContext, signal);
    };
    return agent;
}
