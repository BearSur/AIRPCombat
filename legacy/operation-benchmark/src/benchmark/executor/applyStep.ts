// 把单个步骤写入世界；只检查结构和资源边界，不推演技能对错。
import { BattleFlow } from '../../Battle/BattleFlow.js';
import { BuffInstance } from '../../Battle/Unit/BuffInstance.js';
import type { BuffInstance as Buff } from '../../Battle/Unit/BuffInstance.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit } from '../../Agent/tools/toolHelpers.js';
import type { Step } from '../types.js';

// 记录本操作是否已经改到世界，用来区分拒绝和物理回滚。
export interface WriteProbe {
    // 已发生的写入次数。
    count: number;
}

// 按名称和来源查找唯一 Buff。
function findBuff(world: World, unitId: string, buffId?: string, name?: string, sourceId?: string): Buff {
    const unit = findUnit(world, unitId);
    const matches = unit.buffInstance.filter(buff => {
        if (buffId) return buff.id === buffId;
        return buff.name === name && buff.sourceId === sourceId;
    });
    if (matches.length !== 1) throw new Error('Buff 不存在或不唯一：' + unitId);
    return matches[0]!;
}

// 存活角色是否占着格子。
function occupied(world: World, x: number, y: number, moverId: string): boolean {
    return world.units.some(unit => unit.id !== moverId
        && (unit.resources.HP?.current ?? 0) > 0
        && unit.gridPosition.x === x && unit.gridPosition.y === y);
}

// 执行一个步骤，失败时由操作层负责整组恢复。
export function applyStep(world: World, step: Step, writes: WriteProbe): unknown {
    switch (step.type) {
        case 'change_resources':
            return applyResources(world, step, writes);
        case 'move_unit':
            return applyMove(world, step, writes);
        case 'add_buff':
            return applyAddBuff(world, step, writes);
        case 'update_buff': {
            const buff = findBuff(world, step.unitId, step.buffId, step.name, step.sourceId);
            if (!Number.isSafeInteger(step.remainingRounds) || step.remainingRounds < 0) throw new Error('剩余轮数无效');
            writes.count += 1;
            const before = buff.remainingRounds;
            buff.remainingRounds = step.remainingRounds;
            return { buffId: buff.id, before, remainingRounds: buff.remainingRounds };
        }
        case 'remove_buff': {
            const unit = findUnit(world, step.unitId);
            const buff = findBuff(world, step.unitId, step.buffId, step.name, step.sourceId);
            writes.count += 1;
            unit.buffInstance.splice(unit.buffInstance.indexOf(buff), 1);
            return { removed: buff.id };
        }
        case 'start_battle': {
            writes.count += 1;
            new BattleFlow(world).startBattle(step.turnOrder);
            return { phase: world.battleState.phase, round: world.battleState.round };
        }
        case 'advance_phase': {
            writes.count += 1;
            new BattleFlow(world).advancePhase(step.expectedPhase);
            return { phase: world.battleState.phase, round: world.battleState.round, turnIndex: world.battleState.turnIndex };
        }
        case 'finish_battle': {
            writes.count += 1;
            new BattleFlow(world).finishBattle(step.reason);
            return { phase: world.battleState.phase, endReason: world.battleState.endReason };
        }
        default:
            throw new Error('未知步骤');
    }
}

// 先检查整批资源，再一次性写入。
function applyResources(world: World, step: Extract<Step, { type: 'change_resources' }>, writes: WriteProbe): unknown {
    if (!Array.isArray(step.resourceChanges) || step.resourceChanges.length === 0) throw new Error('resourceChanges 必须是非空数组');
    const pending = [];
    const seen = new Set<string>();
    for (const change of step.resourceChanges) {
        if (typeof change.delta !== 'number' || !Number.isFinite(change.delta)) throw new Error('delta 必须是有限数值');
        const unit = findUnit(world, change.unitId);
        if (!Object.hasOwn(unit.resources, change.resource)) throw new Error('角色没有资源：' + change.unitId + '/' + change.resource);
        const key = change.unitId + '/' + change.resource;
        if (seen.has(key)) throw new Error('一批中不能重复修改同一资源：' + key);
        seen.add(key);
        const target = unit.resources[change.resource]!;
        const next = target.current + change.delta;
        const allowPartial = change.allowPartial ?? (change.resource === 'HP');
        if (next < 0 && !allowPartial) throw new Error('资源不足：' + key);
        const after = Math.min(target.max, Math.max(0, next));
        pending.push({ target, change, before: target.current, after });
    }
    writes.count += 1;
    for (const item of pending) item.target.current = item.after;
    return {
        reason: step.reason,
        resourceChanges: pending.map(item => ({
            unitId: item.change.unitId,
            resource: item.change.resource,
            requestedDelta: item.change.delta,
            actualDelta: item.after - item.before,
            before: item.before,
            current: item.after,
            max: item.target.max,
        })),
    };
}

// 检查路径连通和占位后，按模型声明的消耗移动。
function applyMove(world: World, step: Extract<Step, { type: 'move_unit' }>, writes: WriteProbe): unknown {
    const unit = findUnit(world, step.unitId);
    if (!Array.isArray(step.path) || step.path.length === 0) throw new Error('路径不能为空');
    if (!Number.isSafeInteger(step.moveCost) || step.moveCost < 0) throw new Error('moveCost 必须是非负整数');
    let x = unit.gridPosition.x;
    let y = unit.gridPosition.y;
    for (const cell of step.path) {
        if (!Number.isInteger(cell.x) || !Number.isInteger(cell.y)) throw new Error('坐标必须是整数');
        if (cell.x < 0 || cell.y < 0 || cell.x >= world.battleMap.width || cell.y >= world.battleMap.height) {
            throw new Error('目标坐标超出地图范围');
        }
        if (Math.abs(cell.x - x) + Math.abs(cell.y - y) !== 1) throw new Error('只能上下左右逐格移动');
        if (occupied(world, cell.x, cell.y, unit.id)) throw new Error('不能经过存活角色：' + cell.x + ',' + cell.y);
        x = cell.x;
        y = cell.y;
    }
    const move = unit.resources.MOVE;
    if (!move) throw new Error('角色没有 MOVE');
    if (move.current < step.moveCost) throw new Error('移动资源不足');
    writes.count += 1;
    const before = move.current;
    move.current -= step.moveCost;
    unit.gridPosition.x = x;
    unit.gridPosition.y = y;
    return { unitId: unit.id, x, y, moveBefore: before, moveCurrent: move.current, requestedCost: step.moveCost };
}

// 确认目标存在后才分配 Buff ID。
function applyAddBuff(world: World, step: Extract<Step, { type: 'add_buff' }>, writes: WriteProbe): unknown {
    const unit = findUnit(world, step.unitId);
    if (step.sourceId && !world.units.some(candidate => candidate.id === step.sourceId)) {
        throw new Error('Buff 来源不存在：' + step.sourceId);
    }
    if (!step.name || !step.description) throw new Error('Buff 名称和说明不能为空');
    if (!Number.isSafeInteger(step.remainingRounds) || step.remainingRounds < 0) throw new Error('剩余轮数无效');
    writes.count += 1;
    const buff = new BuffInstance({
        id: world.idGenerator.next('buff'),
        name: step.name,
        description: step.description,
        sourceId: step.sourceId,
        remainingRounds: step.remainingRounds,
    });
    unit.buffInstance.push(buff);
    return { id: buff.id, unitId: unit.id, name: buff.name, sourceId: buff.sourceId, remainingRounds: buff.remainingRounds };
}
