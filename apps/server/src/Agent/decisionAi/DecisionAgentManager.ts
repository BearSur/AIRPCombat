import type { DecisionAgentSpec } from '../../Battle/encounters/Encounter.js';
import { findUnit } from '../tools/toolHelpers.js';
import { DecisionAgentInstance } from './DecisionAgentInstance.js';
import type { DecisionAgentManagerOptions, DecisionAgentManagerSnapshot, DecisionTurnParams } from './types.js';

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
