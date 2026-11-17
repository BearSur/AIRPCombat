// 把世界收成可比较、可写入日志的公开状态。
import { BattleFlow } from '../Battle/BattleFlow.js';
import type { World } from '../Battle/World/World.js';

// 一个 Buff 的评分视图，不要求生成 ID 逐字相同。
export interface BuffView {
    // 实例 ID，评分时允许做一致映射。
    id: string;
    // 名称。
    name: string;
    // 来源。
    sourceId?: string;
    // 剩余轮数。
    remainingRounds: number | null;
}

// 一个角色的评分视图。
export interface UnitView {
    // 角色 ID。
    id: string;
    // 名称。
    name: string;
    // 阵营。
    teamId: string;
    // 横坐标。
    x: number;
    // 纵坐标。
    y: number;
    // 资源当前值和上限。
    resources: Record<string, { current: number; max: number }>;
    // 当前 Buff。
    buffs: BuffView[];
}

// 一场战斗的评分视图。
export interface StateView {
    // 阶段。
    phase: string;
    // 轮数。
    round: number;
    // 行动顺序。
    turnOrder: string[];
    // 当前下标。
    turnIndex: number | null;
    // 当前角色。
    currentUnitId: string | null;
    // 结束原因。
    endReason: string | null;
    // Buff 计数器，回滚后必须回到成功前缀。
    buffSerial: number;
    // 角色。
    units: UnitView[];
}

// 读取世界的当前视图。
export function viewState(world: World): StateView {
    const flow = new BattleFlow(world);
    return {
        phase: world.battleState.phase,
        round: world.battleState.round,
        turnOrder: [...world.battleState.turnOrder],
        turnIndex: world.battleState.turnIndex,
        currentUnitId: flow.currentUnitId,
        endReason: world.battleState.endReason,
        buffSerial: world.idGenerator.toJSON().buff,
        units: world.units.map(unit => ({
            id: unit.id,
            name: unit.name,
            teamId: unit.teamId,
            x: unit.gridPosition.x,
            y: unit.gridPosition.y,
            resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, { current: resource.current, max: resource.max }])),
            buffs: unit.buffInstance.map(buff => ({
                id: buff.id, name: buff.name, sourceId: buff.sourceId, remainingRounds: buff.remainingRounds,
            })),
        })),
    };
}

// 一条状态差异。
export interface StateDiff {
    // 字段路径。
    path: string;
    // 裁判期望。
    expected: unknown;
    // 实际值。
    actual: unknown;
}

// 比较状态；Buff ID 只要求数量、归属和唯一，不要求字面值。
export function diffState(actual: StateView, expected: StateView): StateDiff[] {
    const diffs: StateDiff[] = [];
    const push = (path: string, exp: unknown, got: unknown) => {
        if (JSON.stringify(exp) !== JSON.stringify(got)) diffs.push({ path, expected: exp, actual: got });
    };
    push('phase', expected.phase, actual.phase);
    push('round', expected.round, actual.round);
    push('turnOrder', expected.turnOrder, actual.turnOrder);
    push('turnIndex', expected.turnIndex, actual.turnIndex);
    push('currentUnitId', expected.currentUnitId, actual.currentUnitId);
    push('endReason', expected.endReason, actual.endReason);
    push('buffSerial', expected.buffSerial, actual.buffSerial);
    push('unitIds', expected.units.map(unit => unit.id), actual.units.map(unit => unit.id));
    for (const wanted of expected.units) {
        const unit = actual.units.find(candidate => candidate.id === wanted.id);
        if (!unit) continue;
        push(wanted.id + '.xy', [wanted.x, wanted.y], [unit.x, unit.y]);
        push(wanted.id + '.team', wanted.teamId, unit.teamId);
        push(wanted.id + '.resources', wanted.resources, unit.resources);
        push(wanted.id + '.buffs', semanticBuffs(wanted.buffs), semanticBuffs(unit.buffs));
    }
    return diffs;
}

// 去掉生成 ID，只保留评分需要的 Buff 语义。
function semanticBuffs(buffs: BuffView[]): unknown[] {
    return [...buffs]
        .map(buff => ({ name: buff.name, sourceId: buff.sourceId ?? null, remainingRounds: buff.remainingRounds }))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
