import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { contentCatalog } from '../Battle/content/catalog.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { BattleSession } from '../Agent/BattleSession.js';
import type { BattleAgent } from '../Agent/BattleSession.js';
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

export class BattlePageSession {
    readonly id = randomUUID();
    private readonly session: BattleSession;
    private readonly flow: BattleFlow;
    private readonly narrations: string[] = [];
    private readonly unsubscribe: (() => void) | undefined;
    private revision = 0;
    private error: string | undefined;
    private pendingView: ReturnType<BattlePageSession['snapshot']> | undefined;
    private committedNarrations: string[] = [];
    private finalReply: string | undefined;
    private operationFailure: string | undefined;
    private closePromise: Promise<void> | undefined;

    constructor(private readonly encounter: Encounter, private readonly runtime: WebBattleRuntime) {
        this.session = new BattleSession(encounter, runtime.agent);
        this.flow = new BattleFlow(encounter.world);
        this.unsubscribe = runtime.agent.subscribe?.(event => {
            if (event.type === 'tool_execution_end' && event.toolName === 'execute_operations') {
                const details = event.result.details;
                if (!event.isError && details?.status === 'committed' && typeof details.narration === 'string') {
                    this.committedNarrations.push(details.narration);
                }
                if (details?.status === 'rolled_back' && typeof details.error === 'string') {
                    this.operationFailure ??= '本次结算有操作失败，已提交的操作保留：' + details.error;
                }
            }
            this.finalReply = finalReplyText(event) ?? this.finalReply;
        });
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
            if (this.busy) this.runtime.agent.abort();
            await this.runtime.close?.();
        } catch (error) {
            console.error('关闭战斗会话失败', error);
        }
    }

    private snapshot(busy: boolean) {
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
            narrations: [...this.narrations],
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
            if (this.encounter.world.battleState.phase === 'finished') void this.close();
        }
    }

    private async step(playerInput?: string): Promise<boolean> {
        this.committedNarrations = [];
        this.finalReply = undefined;
        this.operationFailure = undefined;
        try {
            const changed = await this.session.step(playerInput);
            if (this.operationFailure) throw new Error(this.operationFailure);
            return changed;
        } finally {
            const narrated = this.committedNarrations.length > 0 ? this.committedNarrations : [this.finalReply];
            for (const narration of narrated) if (narration) this.narrations.push(narration);
            this.narrations.splice(0, Math.max(0, this.narrations.length - 100));
        }
    }
}
