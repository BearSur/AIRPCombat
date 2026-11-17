// 按操作提交世界修改：失败操作全部撤销，成功前缀由调用方保留。
import type { World } from '../../Battle/World/World.js';
import type { Operation } from '../types.js';
import { captureWorld, restoreWorld } from '../worldSnapshot.js';
import { applyStep } from './applyStep.js';

// 一个操作的执行结论。
export interface OperationOutcome {
    // 操作编号。
    id: string;
    // 提交、拒绝或发生了物理回滚。
    status: 'committed' | 'rejected' | 'rolled_back';
    // 是否把已经写入的世界恢复了。
    physicalRollback: boolean;
    // 失败原因，成功时为空。
    reason?: string;
    // 各步骤的工具返回。
    stepResults: unknown[];
}

// 执行一个操作，重复编号不会再次写入。
export function runOperation(world: World, operation: Operation, seen: Set<string>): OperationOutcome {
    if (seen.has(operation.id)) {
        return { id: operation.id, status: 'rejected', physicalRollback: false, reason: '重复操作：' + operation.id, stepResults: [] };
    }
    if (!operation.steps.length) {
        return { id: operation.id, status: 'rejected', physicalRollback: false, reason: '操作没有步骤', stepResults: [] };
    }
    const snapshot = captureWorld(world);
    const writes = { count: 0 };
    const stepResults: unknown[] = [];
    try {
        for (const step of operation.steps) {
            stepResults.push(applyStep(world, step, writes));
        }
        seen.add(operation.id);
        return { id: operation.id, status: 'committed', physicalRollback: false, stepResults };
    } catch (error) {
        restoreWorld(world, snapshot);
        const physicalRollback = writes.count > 0;
        return {
            id: operation.id,
            status: physicalRollback ? 'rolled_back' : 'rejected',
            physicalRollback,
            reason: error instanceof Error ? error.message : String(error),
            stepResults,
        };
    }
}
