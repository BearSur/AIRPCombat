// 把三种协议的工具参数解析成同一个 Operation，不补写缺失步骤。
import type { Operation, Step, ToolCallInput } from '../types.js';

// 读取对象并拒绝未声明字段。
function objectOf(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(label + ' 必须是对象');
    return value as Record<string, unknown>;
}

// 读取非空字符串。
function text(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(label + ' 必须是非空字符串');
    return value;
}

// 读取整数。
function integer(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(label + ' 必须是整数');
    return value;
}

// 读取有限数字。
function finite(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(label + ' 必须是有限数值');
    return value;
}

// 把一条步骤参数变成内部步骤。
export function parseStep(value: unknown): Step {
    const raw = objectOf(value, '步骤');
    const type = text(raw.type, '步骤类型');
    if (type === 'change_resources') {
        if (!Array.isArray(raw.resourceChanges)) throw new Error('resourceChanges 必须是数组');
        return {
            type,
            reason: text(raw.reason, 'reason'),
            resourceChanges: raw.resourceChanges.map(entry => {
                const change = objectOf(entry, '资源修改');
                return {
                    unitId: text(change.unitId, 'unitId'),
                    resource: text(change.resource, 'resource'),
                    delta: finite(change.delta, 'delta'),
                    allowPartial: change.allowPartial === undefined ? undefined : change.allowPartial === true,
                };
            }),
        };
    }
    if (type === 'move_unit') {
        if (!Array.isArray(raw.path)) throw new Error('path 必须是数组');
        return {
            type,
            unitId: text(raw.unitId, 'unitId'),
            moveCost: integer(raw.moveCost, 'moveCost'),
            path: raw.path.map(cell => {
                const point = objectOf(cell, '格子');
                return { x: integer(point.x, 'x'), y: integer(point.y, 'y') };
            }),
        };
    }
    if (type === 'add_buff') {
        return {
            type,
            unitId: text(raw.unitId, 'unitId'),
            name: text(raw.name, 'name'),
            description: text(raw.description, 'description'),
            sourceId: text(raw.sourceId, 'sourceId'),
            remainingRounds: integer(raw.remainingRounds, 'remainingRounds'),
        };
    }
    if (type === 'update_buff') {
        return {
            type,
            unitId: text(raw.unitId, 'unitId'),
            buffId: raw.buffId === undefined ? undefined : text(raw.buffId, 'buffId'),
            name: raw.name === undefined ? undefined : text(raw.name, 'name'),
            sourceId: raw.sourceId === undefined ? undefined : text(raw.sourceId, 'sourceId'),
            remainingRounds: integer(raw.remainingRounds, 'remainingRounds'),
        };
    }
    if (type === 'remove_buff') {
        return {
            type,
            unitId: text(raw.unitId, 'unitId'),
            buffId: raw.buffId === undefined ? undefined : text(raw.buffId, 'buffId'),
            name: raw.name === undefined ? undefined : text(raw.name, 'name'),
            sourceId: raw.sourceId === undefined ? undefined : text(raw.sourceId, 'sourceId'),
        };
    }
    if (type === 'start_battle') {
        if (!Array.isArray(raw.turnOrder)) throw new Error('turnOrder 必须是数组');
        return { type, turnOrder: raw.turnOrder.map(id => text(id, 'turnOrder')) };
    }
    if (type === 'advance_phase') {
        const expectedPhase = text(raw.expectedPhase, 'expectedPhase');
        if (expectedPhase !== 'turn_start' && expectedPhase !== 'acting' && expectedPhase !== 'turn_end') {
            throw new Error('expectedPhase 无效');
        }
        return { type, expectedPhase };
    }
    if (type === 'finish_battle') return { type, reason: text(raw.reason, 'reason') };
    throw new Error('未知步骤：' + type);
}

// 解析一个完整操作。
export function parseOperation(value: unknown): Operation {
    const raw = objectOf(value, '操作');
    if (!Array.isArray(raw.steps)) throw new Error('steps 必须是数组');
    return { id: text(raw.id, 'id'), summary: text(raw.summary, 'summary'), steps: raw.steps.map(parseStep) };
}

// 尽量读出操作编号，解析失败时用于定位。
export function peekOperationId(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null || !('id' in value)) return undefined;
    const id = value.id;
    return typeof id === 'string' && id.trim() !== '' ? id : undefined;
}

// 边界工具的修改参数转换成步骤。
export function stepFromTool(name: string, args: unknown): Step {
    const raw = objectOf(args, name);
    if (name === 'apply_changes') return parseStep({ type: 'change_resources', reason: raw.reason, resourceChanges: raw.resourceChanges });
    if (name === 'move_unit') return parseStep({ type: 'move_unit', unitId: raw.unitId, path: raw.path, moveCost: raw.moveCost });
    if (name === 'add_buff' || name === 'update_buff' || name === 'remove_buff' || name === 'start_battle' || name === 'advance_phase' || name === 'finish_battle') {
        return parseStep({ type: name, ...raw });
    }
    throw new Error('不是写入工具：' + name);
}

// 判断工具调用能否安全读取参数。
export function brokenCall(call: ToolCallInput): string | undefined {
    return call.argumentsError;
}
