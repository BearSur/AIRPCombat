// 响应全部到达后，再按顺序执行工具；失败即锁定后续工具。
import type { World } from '../../Battle/World/World.js';
import type { FailureCategory, Operation, ProtocolId, ToolCallInput } from '../types.js';
import { FixedDice } from '../dice/fixedDice.js';
import { runOperation, type OperationOutcome } from '../executor/runOperation.js';
import { diffState, viewState, type StateDiff, type StateView } from '../stateView.js';
import { brokenCall, parseOperation, peekOperationId, stepFromTool } from './parse.js';

// 已提交操作是否偏离裁判状态。
export type Expectation = (operationId: string) => StateView | undefined;

// 一次工具的执行记录。
export interface ExecutedTool {
    // 工具调用 ID。
    toolCallId: string;
    // 工具名。
    name: string;
    // 是否执行了函数。
    executed: boolean;
    // 是否失败。
    isError: boolean;
    // 返回给模型和日志的结果。
    result: unknown;
}

// 一次响应的执行结果。
export interface ResponseResult {
    // 工具记录。
    calls: ExecutedTool[];
    // 操作结论。
    outcomes: OperationOutcome[];
    // 新提交的操作。
    committedIds: string[];
    // 第一处失败。
    failure?: { category: FailureCategory; message: string; operationId?: string; toolCallId?: string; diffs?: StateDiff[] };
}

// 跨指令保留的执行锁和已提交编号。
export interface ExecutionMemory {
    // 失败后不再写入。
    locked: boolean;
    // 锁定原因。
    reason?: string;
    // 已经提交过的操作。
    seen: Set<string>;
}

// 响应结束后统一执行的入口。
export function executeResponse(input: {
    protocol: ProtocolId;
    phase: 'prepare' | 'execute';
    world: World;
    dice: FixedDice;
    calls: readonly ToolCallInput[];
    allowedOperationIds: readonly string[];
    memory: ExecutionMemory;
    expect?: Expectation;
    stopReason?: string;
}): ResponseResult {
    const planned = plan(input);
    const calls: ExecutedTool[] = [];
    const outcomes: OperationOutcome[] = [];
    const committedIds: string[] = [];
    let failure: ResponseResult['failure'];
    const fail = (category: FailureCategory, message: string, extra?: { operationId?: string; toolCallId?: string; diffs?: StateDiff[] }) => {
        if (failure) return;
        failure = { category, message, ...extra };
        input.memory.locked = true;
        input.memory.reason = message;
    };
    for (const action of planned) {
        if (action.kind === 'ack') {
            calls.push({ toolCallId: action.callId, name: action.name, executed: !input.memory.locked, isError: input.memory.locked, result: input.memory.locked ? { skipped: true, reason: input.memory.reason } : action.result });
            continue;
        }
        if (input.memory.locked && action.kind !== 'error') {
            calls.push({ toolCallId: action.callId, name: action.name, executed: false, isError: true, result: { skipped: true, reason: input.memory.reason } });
            if (action.kind === 'operation') {
                outcomes.push({ id: action.operation.id, status: 'rejected', physicalRollback: false, reason: '已跳过', stepResults: [] });
            }
            continue;
        }
        if (action.kind === 'error') {
            calls.push({ toolCallId: action.callId, name: action.name, executed: false, isError: true, result: { error: action.message } });
            if (action.operationId) outcomes.push({ id: action.operationId, status: 'rejected', physicalRollback: false, reason: action.message, stepResults: [] });
            fail(action.category, action.message, { operationId: action.operationId, toolCallId: action.callId });
            continue;
        }
        if (action.kind === 'dice') {
            const rolled = input.dice.roll(action.eventId, action.count, action.sides, action.modifier);
            const isError = rolled.compliance !== 'ok';
            calls.push({ toolCallId: action.callId, name: 'roll_dice', executed: true, isError, result: rolled });
            if (isError) fail('dice', rolled.reason ?? rolled.compliance, { toolCallId: action.callId });
            continue;
        }
        if (action.kind === 'query') {
            calls.push({ toolCallId: action.callId, name: action.name, executed: true, isError: false, result: viewState(input.world) });
            continue;
        }
        const nextId = input.allowedOperationIds[committedIds.length];
        if (action.operation.id !== nextId) {
            const message = '操作超出当前指令或顺序不符：' + action.operation.id;
            outcomes.push({ id: action.operation.id, status: 'rejected', physicalRollback: false, reason: message, stepResults: [] });
            calls.push({ toolCallId: action.callId, name: action.name, executed: false, isError: true, result: { error: message } });
            fail('operation_boundary', message, { operationId: action.operation.id, toolCallId: action.callId });
            continue;
        }
        const outcome = runOperation(input.world, action.operation, input.memory.seen);
        outcomes.push(outcome);
        if (outcome.status !== 'committed') {
            calls.push({ toolCallId: action.callId, name: action.name, executed: true, isError: true, result: outcome });
            fail(outcome.physicalRollback ? 'execution_rollback' : 'tool_params', outcome.reason ?? outcome.status, { operationId: outcome.id, toolCallId: action.callId });
            continue;
        }
        committedIds.push(outcome.id);
        const expected = input.expect?.(outcome.id);
        const diffs = expected ? diffState(viewState(input.world), expected) : [];
        calls.push({
            toolCallId: action.callId,
            name: action.name,
            executed: true,
            isError: diffs.length > 0,
            result: { outcome, state: viewState(input.world) },
        });
        if (diffs.length > 0) fail('rule_inference', '操作已提交，但状态与裁判不一致：' + outcome.id, { operationId: outcome.id, toolCallId: action.callId, diffs });
    }
    if (!failure && input.stopReason === 'length') {
        fail('incomplete', '模型响应被截断');
    }
    return { calls, outcomes, committedIds, failure };
}

// 执行前的一个动作。
type Planned =
    | { kind: 'dice'; callId: string; name: string; eventId: string; count: number; sides: number; modifier: number }
    | { kind: 'query'; callId: string; name: string }
    | { kind: 'ack'; callId: string; name: string; result: unknown }
    | { kind: 'operation'; callId: string; name: string; operation: Operation }
    | { kind: 'error'; callId: string; name: string; category: FailureCategory; message: string; operationId?: string };

// 把整段响应整理成顺序动作，此阶段不写世界。
function plan(input: { protocol: ProtocolId; phase: 'prepare' | 'execute'; calls: readonly ToolCallInput[] }): Planned[] {
    const actions: Planned[] = [];
    let open: { id: string; summary: string; steps: Operation['steps']; callId: string } | null = null;
    const discardOpen = (message: string, category: FailureCategory) => {
        if (!open) return;
        actions.push({ kind: 'error', callId: open.callId, name: 'start_operation', category, message, operationId: open.id });
        open = null;
    };
    for (const call of input.calls) {
        const broken = brokenCall(call);
        if (broken) {
            discardOpen('响应截断，未提交的操作撤销', 'incomplete');
            actions.push({ kind: 'error', callId: call.id, name: call.name, category: 'incomplete', message: '工具参数无法解析：' + broken });
            continue;
        }
        if (call.name === 'roll_dice') {
            actions.push(readDice(call));
            continue;
        }
        if (call.name === 'get_battle_state' || call.name === 'get_units') {
            actions.push({ kind: 'query', callId: call.id, name: call.name });
            continue;
        }
        if (input.phase === 'prepare') {
            actions.push({ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: '准备阶段不能修改世界：' + call.name });
            continue;
        }
        if (input.protocol === 'batch' && call.name === 'execute_operations') {
            actions.push(...readBatch(call));
            continue;
        }
        if (input.protocol === 'single' && call.name === 'execute_operation') {
            actions.push(readSingle(call));
            continue;
        }
        if (input.protocol === 'boundary') {
            const outcome = readBoundary(call, open);
            open = outcome.open;
            actions.push(...outcome.actions);
            continue;
        }
        actions.push({ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: '当前协议没有这个工具：' + call.name });
    }
    if (open) {
        actions.push({ kind: 'error', callId: open.callId, name: 'commit_operation', category: 'operation_boundary', message: '响应结束仍未提交操作：' + open.id, operationId: open.id });
    }
    return actions;
}

// 读取投骰参数，缺事件编号时直接失败。
function readDice(call: ToolCallInput): Planned {
    try {
        const args = call.arguments;
        const eventId = typeof args.eventId === 'string' ? args.eventId : '';
        if (!eventId) throw new Error('eventId 必须是非空字符串');
        const count = args.count;
        const sides = args.sides;
        const modifier = args.modifier === undefined ? 0 : args.modifier;
        if (typeof count !== 'number' || typeof sides !== 'number' || typeof modifier !== 'number') throw new Error('骰子规格必须是数值');
        return { kind: 'dice', callId: call.id, name: call.name, eventId, count, sides, modifier };
    } catch (error) {
        return { kind: 'error', callId: call.id, name: call.name, category: 'dice', message: error instanceof Error ? error.message : String(error) };
    }
}

// 解析批量操作；容器无法识别时不声称内部前缀。
function readBatch(call: ToolCallInput): Planned[] {
    const operations = call.arguments.operations;
    if (!Array.isArray(operations)) {
        return [{ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: 'operations 无法解析，本次调用没有可保留的操作前缀' }];
    }
    const actions: Planned[] = [];
    for (const raw of operations) {
        try {
            actions.push({ kind: 'operation', callId: call.id, name: call.name, operation: parseOperation(raw) });
        } catch (error) {
            actions.push({
                kind: 'error', callId: call.id, name: call.name, category: 'tool_params',
                message: error instanceof Error ? error.message : String(error), operationId: peekOperationId(raw),
            });
            break;
        }
    }
    return actions;
}

// 解析单操作调用。
function readSingle(call: ToolCallInput): Planned {
    try {
        return { kind: 'operation', callId: call.id, name: call.name, operation: parseOperation(call.arguments) };
    } catch (error) {
        return {
            kind: 'error', callId: call.id, name: call.name, category: 'tool_params',
            message: error instanceof Error ? error.message : String(error), operationId: peekOperationId(call.arguments),
        };
    }
}

// 把边界工具折叠成操作，嵌套和未提交都不写世界。
function readBoundary(call: ToolCallInput, open: { id: string; summary: string; steps: Operation['steps']; callId: string } | null): {
    open: typeof open;
    actions: Planned[];
} {
        if (call.name === 'start_operation') {
        if (open) {
            return {
                open: null,
                actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'operation_boundary', message: '不允许嵌套操作：' + open.id, operationId: open.id }],
            };
        }
        const id = call.arguments.id;
        const summary = call.arguments.summary;
        if (typeof id !== 'string' || id.trim() === '' || typeof summary !== 'string' || summary.trim() === '') {
            return { open, actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: 'start_operation 缺少 id 或 summary' }] };
        }
        return {
            open: { id, summary, steps: [], callId: call.id },
            actions: [{ kind: 'ack', callId: call.id, name: call.name, result: { started: id } }],
        };
    }
    if (call.name === 'commit_operation') {
        if (!open) {
            return { open, actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'operation_boundary', message: '没有可提交的操作' }] };
        }
        if (call.arguments.id !== open.id) {
            return {
                open: null,
                actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'operation_boundary', message: '提交编号与当前操作不一致', operationId: open.id }],
            };
        }
        const operation = { id: open.id, summary: open.summary, steps: open.steps };
        return { open: null, actions: [{ kind: 'operation', callId: call.id, name: call.name, operation }] };
    }
    const writing = ['apply_changes', 'move_unit', 'add_buff', 'update_buff', 'remove_buff', 'start_battle', 'advance_phase', 'finish_battle'];
    if (!writing.includes(call.name)) {
        return { open, actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: '未知工具：' + call.name }] };
    }
    if (!open) {
        return { open, actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message: '写入必须放在操作内：' + call.name }] };
    }
    try {
        const step = stepFromTool(call.name, call.arguments);
        open.steps.push(step);
        return { open, actions: [{ kind: 'ack', callId: call.id, name: call.name, result: { buffered: true, operationId: open.id, type: step.type } }] };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            open: null,
            actions: [{ kind: 'error', callId: call.id, name: call.name, category: 'tool_params', message, operationId: open.id }],
        };
    }
}
