import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { contentCatalog } from '../Battle/content/catalog.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { BattleSession } from '../Agent/BattleSession.js';
import type { BattleAgent } from '../Agent/BattleSession.js';
import type { MovementRecord } from '../Agent/tools/MoveUnitTool.js';
import {
    createAgentActivityForwarder,
    deriveNarrationTone,
    deriveOperationActorId,
} from './battleActivity.js';
import type {
    ActivityListener,
    BattleNarration,
    BattleStreamEvent,
    BuffChangeRecord,
    ResourceDeltaRecord,
} from './battleActivity.js';
import { finalReplyText } from './finalReplyText.js';

export type BattleAction =
    | { kind: 'move'; x: number; y: number }
    | { kind: 'skill'; skillId: string; targetUnitId: string }
    | { kind: 'endTurn' }
    | { kind: 'continue' };

export interface WebBattleAgent extends BattleAgent {
    subscribe?(listener: (event: AgentEvent) => void): () => void;
}

export interface WebBattleRuntime {
    agent: WebBattleAgent;
    recordPlayerInput?(text: string): void;
    close?(): Promise<void>;
}

export class WebBattleError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

function assetFor<T>(definitions: Readonly<Record<string, T>>, definitionId: string | undefined): T | undefined {
    return definitionId && Object.hasOwn(definitions, definitionId) ? definitions[definitionId] : undefined;
}

function unitView(unit: Unit, encounter: Encounter) {
    return {
        id: unit.id,
        definitionId: unit.definitionId,
        name: unit.name,
        teamId: unit.teamId,
        portraitKey: encounter.portraits?.get(unit.id) ?? assetFor(contentCatalog.units, unit.definitionId)?.portraitKey,
        position: { x: unit.gridPosition.x, y: unit.gridPosition.y },
        stats: unit.stats,
        resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, { ...resource }])),
        skills: unit.skills.map(skill => ({
            id: skill.id,
            definitionId: skill.definitionId,
            kind: skill.kind,
            name: skill.name,
            description: skill.description,
            type: skill.type,
            range: skill.range,
            target: skill.target,
            cost: skill.cost,
            effect: Object.fromEntries(skill.effect),
            specialRules: Object.fromEntries(skill.specialRules),
            iconKey: encounter.skillIcons?.get(skill.id) ?? assetFor(contentCatalog.skills, skill.definitionId)?.iconKey,
        })),
        items: unit.items.map(item => ({
            id: item.id,
            definitionId: item.definitionId,
            name: item.name,
            description: item.description,
            count: item.count,
            iconKey: assetFor(contentCatalog.items, item.definitionId)?.iconKey,
        })),
        equipments: unit.equipments.map(equipment => ({
            id: equipment.id,
            definitionId: equipment.definitionId,
            name: equipment.name,
            description: equipment.description,
            type: equipment.type,
            slot: equipment.slot,
            isEquipped: equipment.isEquipped,
            iconKey: assetFor(contentCatalog.equipments, equipment.definitionId)?.iconKey,
        })),
        buffs: unit.buffInstance.map(buff => ({
            id: buff.id,
            definitionId: buff.definitionId,
            name: buff.name,
            description: buff.description,
            remainingRounds: buff.remainingRounds,
            iconKey: assetFor(contentCatalog.buffs, buff.definitionId)?.iconKey,
        })),
    };
}

interface UnitOperationBaseline {
    resources: Record<string, { current: number; max: number }>;
    buffs: Map<string, string>;
}

interface OperationBaseline {
    operationStartUnitId: string | null;
    units: Map<string, UnitOperationBaseline>;
}

function captureOperationBaseline(units: readonly Unit[], currentUnitId: string | null): OperationBaseline {
    const unitBaselines = new Map<string, UnitOperationBaseline>();
    for (const unit of units) {
        const resources: Record<string, { current: number; max: number }> = {};
        for (const [key, resource] of Object.entries(unit.resources)) {
            resources[key] = { current: resource.current, max: resource.max };
        }
        const buffs = new Map<string, string>();
        for (const buff of unit.buffInstance) {
            buffs.set(buff.id, buff.name);
        }
        unitBaselines.set(unit.id, { resources, buffs });
    }
    return { operationStartUnitId: currentUnitId, units: unitBaselines };
}

function diffOperationWorld(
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
            const before = previous.resources[resourceKey]?.current ?? resource.current;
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

export type BattleViewSnapshot = ReturnType<BattlePageSession['snapshot']>;

export class BattlePageSession {
    readonly id = randomUUID();
    private readonly session: BattleSession;
    private readonly flow: BattleFlow;
    private readonly narrations: BattleNarration[] = [];
    private readonly listeners = new Set<ActivityListener<BattleViewSnapshot>>();
    private readonly unsubscribe: (() => void) | undefined;
    private revision = 0;
    private error: string | undefined;
    private pendingView: BattleViewSnapshot | undefined;
    private stepCommittedNarrationCount = 0;
    private finalReply: string | undefined;
    private operationFailure: string | undefined;
    private operationBaseline: OperationBaseline | undefined;
    private closePromise: Promise<void> | undefined;

    constructor(private readonly encounter: Encounter, private readonly runtime: WebBattleRuntime) {
        this.session = new BattleSession(encounter, runtime.agent);
        this.flow = new BattleFlow(encounter.world);
        const forwardActivity = createAgentActivityForwarder<BattleViewSnapshot>('battle', event => this.emit(event), this.id);
        this.unsubscribe = runtime.agent.subscribe?.(event => {
            if (event.type === 'tool_execution_start' && event.toolName === 'execute_operations') {
                this.operationBaseline = captureOperationBaseline(encounter.world.units, this.flow.currentUnitId);
            }
            forwardActivity(event);
            if (event.type === 'tool_execution_end' && event.toolName === 'execute_operations') {
                const baseline = this.operationBaseline;
                this.operationBaseline = undefined;
                const details = event.result.details;
                if (!event.isError && details?.status === 'committed') {
                    const { resourceDeltas, buffChanges } = diffOperationWorld(baseline, encounter.world.units);
                    const movements: MovementRecord[] = Array.isArray(details.movements) ? details.movements : [];
                    const actorId = deriveOperationActorId(baseline?.operationStartUnitId ?? this.flow.currentUnitId, resourceDeltas, movements);
                    const tone = deriveNarrationTone(resourceDeltas, buffChanges, movements);
                    const rawNarration = typeof details.narration === 'string' && details.narration.trim()
                        ? details.narration.trim()
                        : undefined;
                    const narration: BattleNarration | undefined = rawNarration
                        ? { text: rawNarration, actorId: actorId ?? undefined, tone }
                        : undefined;
                    if (narration) {
                        this.pushNarration(narration);
                        this.stepCommittedNarrationCount += 1;
                    }
                    const operationName = typeof details.name === 'string' && details.name.trim()
                        ? details.name.trim()
                        : '执行战斗操作';
                    this.emit({
                        type: 'operation_committed',
                        battleId: this.id,
                        toolCallId: event.toolCallId,
                        name: operationName,
                        actorId,
                        movements,
                        resourceDeltas,
                        buffChanges,
                        narration,
                        snapshot: this.snapshot(true),
                    });
                }
                if (details?.status === 'rolled_back' && typeof details.error === 'string') {
                    this.operationFailure ??= '本次结算有操作失败，已提交的操作保留：' + details.error;
                }
            }
            this.finalReply = finalReplyText(event) ?? this.finalReply;
        });
    }

    subscribe(listener: ActivityListener<BattleViewSnapshot>): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private emit(event: BattleStreamEvent<BattleViewSnapshot>): void {
        for (const listener of this.listeners) {
            try {
                listener(event);
            } catch (error) {
                console.error('分发战斗实时事件失败', error);
            }
        }
    }

    private pushNarration(entry: BattleNarration): void {
        this.narrations.push(entry);
        this.narrations.splice(0, Math.max(0, this.narrations.length - 100));
    }

    get busy(): boolean {
        return this.pendingView !== undefined;
    }

    get view() {
        return this.pendingView ?? this.snapshot(false);
    }

    async start(): Promise<void> {
        await this.run();
    }

    async act(revision: number, action: BattleAction): Promise<void> {
        if (this.busy) throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成');
        if (revision !== this.revision) throw new WebBattleError(409, '战斗状态已更新，请按最新状态操作');
        const playerInput = this.playerInstruction(action);
        this.runtime.recordPlayerInput?.(playerInput ?? '/continue');
        await this.run(playerInput);
    }

    close(): Promise<void> {
        return this.closePromise ??= this.dispose();
    }

    private async dispose(): Promise<void> {
        try {
            this.unsubscribe?.();
            this.listeners.clear();
            if (this.busy) this.runtime.agent.abort();
            await this.runtime.close?.();
        } catch (error) {
            console.error('关闭战斗会话失败', error);
        }
    }

    snapshot(busy: boolean) {
        const { world, title, playerUnitIds, turnOrder, map } = this.encounter;
        const { battleMap, battleState } = world;
        return {
            battleId: this.id,
            revision: this.revision,
            title,
            map,
            width: battleMap.width,
            height: battleMap.height,
            heights: battleMap.grids.map(row => row.map(grid => grid.height)),
            units: world.units.map(unit => unitView(unit, this.encounter)),
            playerUnitIds: [...playerUnitIds],
            turnOrder: battleState.phase === 'preparing' ? [...turnOrder] : [...battleState.turnOrder],
            round: battleState.round,
            phase: battleState.phase,
            currentUnitId: this.flow.currentUnitId,
            needsPlayerInput: this.session.needsPlayerInput,
            busy,
            endReason: battleState.endReason,
            narrations: this.narrations.map(entry => ({ ...entry })),
            error: this.error,
        };
    }

    private playerInstruction(action: BattleAction): string | undefined {
        const { world } = this.encounter;
        if (world.battleState.phase === 'finished') throw new WebBattleError(409, '战斗已结束');
        if (action.kind === 'continue') {
            if (this.session.needsPlayerInput) throw new WebBattleError(409, '当前回合需要玩家选择行动');
            return undefined;
        }

        const currentUnit = world.units.find(unit => unit.id === this.flow.currentUnitId);
        if (!this.session.needsPlayerInput || !currentUnit) throw new WebBattleError(409, '当前阶段不接受玩家行动');
        const actor = currentUnit.name + '（' + currentUnit.id + '）';

        switch (action.kind) {
            case 'move': {
                const { x, y } = action;
                if (x < 0 || y < 0 || x >= world.battleMap.width || y >= world.battleMap.height) {
                    throw new WebBattleError(400, '目标坐标超出地图范围');
                }
                if (world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y
                    && (unit.resources.HP?.current ?? 0) > 0)) {
                    throw new WebBattleError(400, '目标格已有存活单位');
                }
                return actor + '移动到 (' + x + ', ' + y + ')。本条只移动，保持当前回合。';
            }
            case 'skill': {
                const skill = currentUnit.skills.find(candidate => candidate.id === action.skillId);
                if (!skill) throw new WebBattleError(400, '当前角色没有这个技能');
                if (skill.kind === 'dash') {
                    if (action.targetUnitId !== currentUnit.id) throw new WebBattleError(400, '疾跑只能对自身使用');
                    if ((currentUnit.resources.BONUS_ACTION?.current ?? 0) < 1) {
                        throw new WebBattleError(400, '本回合没有可用的附赠动作');
                    }
                    return actor + '使用「' + skill.name + '」（' + skill.id
                        + '，kind=dash）。仅通过 execute_operations 调用 dash，保持当前回合。';
                }
                if (skill.kind === 'basicAttack' && (currentUnit.resources.ACTION?.current ?? 0) < 1) {
                    throw new WebBattleError(400, '本回合没有可用的动作');
                }
                const targetUnit = world.units.find(unit => unit.id === action.targetUnitId);
                if (!targetUnit || (targetUnit.resources.HP?.current ?? 0) <= 0) {
                    throw new WebBattleError(400, '目标单位不存在或已倒下');
                }
                const target = targetUnit.name + '（' + targetUnit.id + '）';
                return actor + '对' + target + '使用「' + skill.name + '」（' + skill.id + '）。本条只施放这个技能，保持当前回合。';
            }
            case 'endTurn':
                return actor + '结束回合。';
        }
    }

    private async run(playerInput?: string): Promise<void> {
        this.error = undefined;
        this.pendingView = this.snapshot(true);
        this.emit({
            type: 'activity_start',
            scope: 'battle',
            battleId: this.id,
            actorId: this.flow.currentUnitId,
        });
        try {
            if (playerInput !== undefined) await this.step(playerInput);
            const maxAutomaticSteps = this.encounter.turnOrder.length * 3 + 1;
            for (let automaticSteps = 0; !this.session.needsPlayerInput && this.encounter.world.battleState.phase !== 'finished'; automaticSteps++) {
                if (automaticSteps === maxAutomaticSteps || !await this.step()) {
                    throw new Error('自动结算已暂停，可查看当前状态后继续');
                }
            }
        } catch (error) {
            this.error = error instanceof Error ? error.message : '本次战斗结算失败';
        } finally {
            this.revision += 1;
            this.pendingView = undefined;
            const settledView = this.view;
            this.emit({
                type: 'activity_end',
                scope: 'battle',
                battleId: this.id,
                error: this.error,
            });
            this.emit({ type: 'battle_sync', battle: settledView });
            if (this.encounter.world.battleState.phase === 'finished') void this.close();
        }
    }

    private async step(playerInput?: string): Promise<boolean> {
        this.stepCommittedNarrationCount = 0;
        this.finalReply = undefined;
        this.operationFailure = undefined;
        try {
            const changed = await this.session.step(playerInput);
            if (this.operationFailure) throw new Error(this.operationFailure);
            return changed;
        } finally {
            if (this.stepCommittedNarrationCount === 0 && this.finalReply) {
                this.pushNarration({
                    text: this.finalReply,
                    actorId: this.flow.currentUnitId ?? undefined,
                    tone: 'normal',
                });
            }
        }
    }
}
