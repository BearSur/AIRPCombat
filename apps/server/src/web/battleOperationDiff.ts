import type { Unit } from '../Battle/Unit/Unit.js';
import type { ResourceDeltaRecord, BuffChangeRecord } from './battleActivity.js';

interface UnitOperationBaseline {
    resources: Record<string, { current: number; max: number }>;
    buffs: Map<string, string>;
}

export interface OperationBaseline {
    operationStartUnitId: string | null;
    units: Map<string, UnitOperationBaseline>;
}

// 演出只比较资源和状态变化。用于撤销写入的完整快照由 WorldSnapshot 负责。
export function captureOperationBaseline(units: readonly Unit[], currentUnitId: string | null): OperationBaseline {
    const unitBaselines = new Map<string, UnitOperationBaseline>();
    for (const unit of units) {
        const resources = Object.fromEntries(Object.entries(unit.resources).map(([key, { current, max }]) =>
            [key, { current, max }]));
        const buffs = new Map<string, string>();
        for (const buff of unit.buffInstance) {
            buffs.set(buff.id, buff.name);
        }
        unitBaselines.set(unit.id, { resources, buffs });
    }
    return { operationStartUnitId: currentUnitId, units: unitBaselines };
}

export function diffOperationWorld(
    baseline: OperationBaseline | undefined,
    units: readonly Unit[],
): { resourceDeltas: ResourceDeltaRecord[]; buffChanges: BuffChangeRecord[] } {
    const resourceDeltas: ResourceDeltaRecord[] = [];
    const buffChanges: BuffChangeRecord[] = [];
    if (!baseline) return { resourceDeltas, buffChanges };

    for (const unit of units) {
        const previous = baseline.units.get(unit.id);
        if (!previous) continue;
        for (const [resourceKey, resource] of Object.entries(unit.resources)) {
            const before = Object.hasOwn(previous.resources, resourceKey) ? previous.resources[resourceKey]!.current : 0;
            const delta = resource.current - before;
            if (delta !== 0) {
                resourceDeltas.push({
                    unitId: unit.id,
                    resource: resourceKey,
                    delta,
                    before,
                    current: resource.current,
                    max: resource.max,
                });
            }
        }
        const currentBuffIds = new Set<string>();
        for (const buff of unit.buffInstance) {
            currentBuffIds.add(buff.id);
            if (!previous.buffs.has(buff.id)) {
                buffChanges.push({ unitId: unit.id, kind: 'add', name: buff.name });
            }
        }
        for (const [buffId, buffName] of previous.buffs.entries()) {
            if (!currentBuffIds.has(buffId)) {
                buffChanges.push({ unitId: unit.id, kind: 'remove', name: buffName });
            }
        }
    }
    return { resourceDeltas, buffChanges };
}
