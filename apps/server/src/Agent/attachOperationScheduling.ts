import type { Agent } from '@earendil-works/pi-agent-core';
import { ExecuteOperationsTool } from './tools/ExecuteOperationsTool.js';

// 为两种 World Agent 共用的 operation 安装串行执行、失败截断和内部写入检查。
export function attachOperationScheduling(agent: Agent): Agent {
    const operationTool = agent.state.tools.find(tool => tool instanceof ExecuteOperationsTool);
    if (!(operationTool instanceof ExecuteOperationsTool)) {
        throw new Error('Agent 未注册 execute_operations');
    }
    agent.toolExecution = 'sequential';
    const previousHook = agent.beforeToolCall;
    let replyHasToolFailure = false;
    // 校验失败不会进入 before/after hooks，因此从最终执行事件捕获失败。
    agent.subscribe(event => {
        if (event.type === 'agent_start' || (event.type === 'message_end' && event.message.role === 'assistant')) {
            replyHasToolFailure = false;
        } else if (event.type === 'tool_execution_end' && event.isError) {
            replyHasToolFailure = true;
        }
    });
    // 失败标记仅属于当前模型回复，下一条回复可以根据错误重新规划。
    agent.beforeToolCall = async (toolCallContext, signal) => {
        if (replyHasToolFailure) {
            return { block: true, reason: '同一条回复中已有工具失败，本调用已跳过；请依据错误重新规划，保留此前已提交的 operation' };
        }
        if (toolCallContext.toolCall.name === operationTool.name) {
            // 动态读取 Agent 当前 hook，使 BattleSession 安装的阶段检查也覆盖内部调用。
            operationTool.beforeCall = async (nestedToolCall, nestedArgs, nestedSignal) => {
                // 标记内部调用，让会话区分 operation 边界与整个自动段的边界。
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
