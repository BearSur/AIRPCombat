import type { DecisionAgentSpec } from '../../Battle/encounters/Encounter.js';
import { findUnit } from '../tools/toolHelpers.js';
import { DecisionAgentInstance } from './DecisionAgentInstance.js';
import type {
    DecisionAgentManagerOptions,
    DecisionAgentManagerSnapshot,
    DecisionReactionBatchParams,
    DecisionReactionBatchResult,
    DecisionTurnParams,
} from './types.js';

export class DecisionAgentManager {
    private readonly instances = new Map<string, DecisionAgentInstance>();
    private readonly unitToAgent = new Map<string, DecisionAgentInstance>();
    private disposed = false;

    constructor(private readonly options: DecisionAgentManagerOptions) {
        for (const spec of options.specs ?? options.encounter.decisionAgents ?? []) this.register(spec);
    }

    private register(spec: DecisionAgentSpec) {
        if (this.disposed) throw new Error('决策 AI 管理器已释放');
        if (!spec.unitIds.length || this.instances.has(spec.id)) throw new Error('无效或重复的决策 AI 编组');
        if (new Set(spec.unitIds).size !== spec.unitIds.length) throw new Error('编组内单位重复');
        for (const id of spec.unitIds) {
            findUnit(this.options.encounter.world, id);
            if (this.options.encounter.playerUnitIds.includes(id) || this.unitToAgent.has(id)) {
                throw new Error('不能绑定玩家或已编组单位：' + id);
            }
        }
        const instance = new DecisionAgentInstance(spec, this.options);
        this.instances.set(spec.id, instance);
        for (const id of spec.unitIds) this.unitToAgent.set(id, instance);
        return instance;
    }

    getSpecs(): readonly DecisionAgentSpec[] { return Array.from(this.instances.values(), instance => instance.spec); }
    getManagedUnitIds(): string[] { return [...this.unitToAgent.keys()]; }
    findSpecForUnit(unitId: string) { return this.unitToAgent.get(unitId)?.spec; }
    hasAgentForUnit(unitId: string) { return this.unitToAgent.has(unitId); }

    ensureUnitSpec(unitId: string): DecisionAgentSpec {
        const existing = this.findSpecForUnit(unitId);
        if (existing) return existing;
        const unit = findUnit(this.options.encounter.world, unitId);
        const base = 'da_' + unitId;
        let id = base;
        for (let n = 2; this.instances.has(id); n++) id = base + '_' + n;
        return this.register({ id, name: unit.name, unitIds: [unitId] }).spec;
    }

    async playTurn(params: DecisionTurnParams) {
        const instance = this.unitToAgent.get(params.unitId);
        if (!instance) throw new Error('单位未编组：' + params.unitId);
        return instance.playTurn(params);
    }

    async reactUnits(params: DecisionReactionBatchParams): Promise<DecisionReactionBatchResult> {
        const active = new Set(params.activeUnitIds);
        const skipped: { unitId: string; reason: string }[] = [];
        const grouped = new Map<DecisionAgentInstance, string[]>();
        for (const unitId of [...new Set(params.unitIds)]) {
            if (!active.has(unitId)) {
                skipped.push({ unitId, reason: '该单位当前未启用独立决策 AI' });
                continue;
            }
            const unit = this.options.encounter.world.units.find(candidate => candidate.id === unitId);
            if (!unit || (unit.resources.HP?.current ?? 0) <= 0) {
                skipped.push({ unitId, reason: '该单位不存在或已倒下' });
                continue;
            }
            const instance = this.unitToAgent.get(unitId);
            if (!instance) {
                skipped.push({ unitId, reason: '该单位未编组到独立决策 AI' });
                continue;
            }
            if (instance.busy) {
                skipped.push({ unitId, reason: '该角色当前正在行动，无需回合外唤醒' });
                continue;
            }
            const list = grouped.get(instance);
            if (list) list.push(unitId);
            else grouped.set(instance, [unitId]);
        }
        const snapshotNarrations = params.allNarrations.slice();
        const snapshotSpeeches = params.allSpeeches.slice();
        const reactions = await Promise.all(Array.from(grouped.entries(), ([instance, targetUnitIds]) =>
            instance.react({
                targetUnitIds,
                event: params.event,
                allNarrations: snapshotNarrations,
                allSpeeches: snapshotSpeeches,
                signal: params.signal,
            }),
        ));
        return { reactions, ...(skipped.length ? { skipped } : {}) };
    }

    captureState(): DecisionAgentManagerSnapshot {
        return { instances: Array.from(this.instances.values(), instance => ({
            spec: structuredClone(instance.spec), state: instance.captureState(),
        })) };
    }

    restoreState(snapshot: DecisionAgentManagerSnapshot): void {
        const ids = new Set(snapshot.instances.map(({ spec }) => spec.id));
        for (const [id, instance] of this.instances) {
            if (ids.has(id)) continue;
            instance.dispose();
            this.instances.delete(id);
            for (const unitId of instance.spec.unitIds) this.unitToAgent.delete(unitId);
        }
        for (const { spec, state } of snapshot.instances) {
            const instance = this.instances.get(spec.id) ?? this.register(structuredClone(spec));
            instance.restoreState(state);
        }
    }

    abortAll(): void { for (const instance of this.instances.values()) instance.abort(); }
    async abortAllAndWaitIdle(): Promise<void> {
        await Promise.all(Array.from(this.instances.values(), instance => instance.abortAndWaitIdle()));
    }
    dispose(): void {
        this.disposed = true;
        for (const instance of this.instances.values()) instance.dispose();
        this.instances.clear();
        this.unitToAgent.clear();
    }
}
