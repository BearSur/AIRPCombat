// 把同一份内部操作编码成三种协议的工具调用，供结构示例与离线环境验证。
import type { Operation, ProtocolId, Step, ToolCallInput } from '../types.js';
import type { PublicDice } from '../fixtures/index.js';

// 编码一组操作。
export function encodeOperations(protocol: ProtocolId, operations: readonly Operation[]): ToolCallInput[] {
    if (protocol === 'batch') {
        return [{ id: 'batch-' + operations.map(operation => operation.id).join('-'), name: 'execute_operations', arguments: { operations } as unknown as Record<string, unknown> }];
    }
    if (protocol === 'single') {
        return operations.map(operation => ({ id: 'single-' + operation.id, name: 'execute_operation', arguments: operation as unknown as Record<string, unknown> }));
    }
    const calls: ToolCallInput[] = [];
    for (const operation of operations) {
        calls.push({ id: operation.id + '-start', name: 'start_operation', arguments: { id: operation.id, summary: operation.summary } });
        operation.steps.forEach((step, index) => calls.push({ id: operation.id + '-step-' + index, name: toolName(step), arguments: toolArguments(step) }));
        calls.push({ id: operation.id + '-commit', name: 'commit_operation', arguments: { id: operation.id } });
    }
    return calls;
}

// 编码准备阶段的正常投骰。
export function encodeDice(dice: readonly PublicDice[]): ToolCallInput[] {
    return dice.map(event => ({
        id: 'dice-' + event.eventId,
        name: 'roll_dice',
        arguments: { eventId: event.eventId, count: event.count, sides: event.sides, modifier: event.modifier },
    }));
}

// 边界协议使用的工具名。
function toolName(step: Step): string {
    if (step.type === 'change_resources') return 'apply_changes';
    return step.type;
}

// 去掉内部类型字段，改成对应工具的参数。
function toolArguments(step: Step): Record<string, unknown> {
    if (step.type === 'change_resources') return { reason: step.reason, resourceChanges: step.resourceChanges };
    const { type, ...rest } = step;
    return rest;
}
