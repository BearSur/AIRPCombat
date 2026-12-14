import { PlayerAssistantSession, type AssistantAgentLike, type AssistantHost } from '../Agent/assistant/index.js';
import { buildAssistantSystemPrompt } from '../Agent/prompts/assistantSystemPrompt.js';
import { propIconCatalog } from '../Battle/content/propIconCatalog.js';
import { serializeDynamicEntitiesClientState } from '../Battle/dynamicEntities/summaries.js';
import { serializeTerrainClientState } from '../Battle/terrain/index.js';
import { availableSkills } from '../Battle/encounters/basicSkills.js';
import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { DecisionAgentManager, type BattleSpeech, type DecisionAgentManagerSnapshot, type DecisionAgentFactory, type DecisionPlayerAgent, type DecisionAiCommandResult } from '../Agent/decisionAi/index.js';
import type { DecisionAgentSpec, Encounter } from '../Battle/encounters/Encounter.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { BATTLE_INPUT_BOUNDARY_REASON, BattleSession } from '../Agent/BattleSession.js';
import type { BattleAgent } from '../Agent/BattleSession.js';
import type { ReactionPolicy } from '../Agent/reactionPolicies.js';
import type { AskPlayerAnswer, AskPlayerRequest } from '../Agent/tools/AskPlayerTool.js';
import type { DecisionAiReactionRequest, DecisionAiReactionResponse } from '../Agent/tools/TriggerDecisionAiReactionTool.js';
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
    PendingPlayerQuestion,
} from './battleActivity.js';
import { WorldSnapshot } from '../Battle/World/WorldSnapshot.js';
import { BattleCheckpointStore, type CheckpointSummary } from './battleCheckpoints.js';
import { finalReplyText } from './finalReplyText.js';
import { WebBattleError, type BattleAction, type PlayerAction } from './battleAction.js';
import { buildUnitView } from './battleView.js';
import { captureOperationBaseline, diffOperationWorld, type OperationBaseline } from './battleOperationDiff.js';
import { preparePlayerAction } from './preparePlayerAction.js';

export { WebBattleError, parseBattleAction, type BattleAction, type ActionTarget } from './battleAction.js';

export interface WebBattleAgent extends BattleAgent {
    subscribe?(listener: (event: AgentEvent) => void): () => void;
}

export interface WebBattleDecisionAiRuntime {
    agentFactory: DecisionAgentFactory;
    buildSystemPrompt?: (encounter: Encounter, spec: DecisionAgentSpec) => string;
    defaultMode?: 'off' | 'auto' | 'all_npcs';
    onAgentCreated?: (agent: DecisionPlayerAgent, spec: DecisionAgentSpec) => void;
    recordSpeech?(speech: BattleSpeech): void;
}

type WebAssistantAgent = AssistantAgentLike & Pick<WebBattleAgent, 'subscribe'>;

export interface WebAssistantRuntime {
    agentFactory(systemPrompt: string, tools: Parameters<AssistantHost['createAgent']>[1]): WebAssistantAgent;
    buildSystemPrompt?(encounter: Encounter): string;
    trackAgent?(agent: WebAssistantAgent): (() => void) | undefined;
}

export interface WebBattleRuntime {
    assistant?: WebAssistantRuntime;
    assistantEnabled?: boolean;
    decisionAi?: WebBattleDecisionAiRuntime;
    agent: WebBattleAgent;
    captureLogCursor?(): number;
    restoreLogCursor?(cursor: number): void;
    recordPlayerInput?(text: string): void;
    close?(): Promise<void>;
}

interface ActivePlayerQuestion {
    view: PendingPlayerQuestion;
    resolve: (answer: AskPlayerAnswer) => void;
    reject: (error: Error) => void;
    cleanup: () => void;
}

export type BattleViewSnapshot = ReturnType<BattlePageSession['snapshot']>;

export interface BattleCheckpointHooks {
    captureExtras?(): Record<string, unknown>;
    restoreExtras?(extras: Record<string, unknown> | undefined): void;
    abortAndWaitIdle?(): Promise<void>;
    onRollback?(target: CheckpointSummary): void;
}

export class BattlePageSession {
    private readonly checkpoints = new BattleCheckpointStore<{
        hooks?: Record<string, unknown>;
        decisionManager?: DecisionAgentManagerSnapshot;
        speeches: BattleSpeech[];
    }>();
    private readonly speeches: BattleSpeech[] = [];
    private readonly decisionManager?: DecisionAgentManager;
    private readonly decisionSubscriptions = new Map<string, () => void>();
    private assistantSession?: PlayerAssistantSession;
    private assistantRun?: Promise<void>;
    private unsubscribeAssistant?: () => void;
    private detachAssistantCommand?: () => void;
    private decisionTurn?: AbortController;
    private reactionTurn?: AbortController;
    private commandNarrations?: string[];
    private rollbackSeq = 0;
    private runGeneration = 0;
    private interrupting = false;
    readonly id = randomUUID();
    private readonly session: BattleSession;
    private readonly flow: BattleFlow;
    private readonly narrations: BattleNarration[] = [];
    private readonly listeners = new Set<ActivityListener<BattleViewSnapshot>>();
    private readonly unsubscribe: (() => void) | undefined;
    private revision = 0;
    private error: string | undefined;
    private pendingView: BattleViewSnapshot | undefined;
    private activeQuestion: ActivePlayerQuestion | undefined;
    private activeRunPromise: Promise<void> | undefined;
    private stepCommittedNarrationCount = 0;
    private stepCommittedOperationCount = 0;
    private finalReply: string | undefined;
    private operationFailure: string | undefined;
    private operationBaseline: OperationBaseline | undefined;
    private operationStartRound: number | undefined;
    private closePromise: Promise<void> | undefined;

    constructor(private readonly encounter: Encounter, private readonly runtime: WebBattleRuntime,
        private readonly hooks: BattleCheckpointHooks = {}) {
        this.session = new BattleSession(encounter, runtime.agent, {
            onAskPlayer: (request, signal) => this.askPlayer(request, signal),
            ...(runtime.decisionAi && {
                onDecisionAiReaction: (request, signal) => this.triggerDecisionAiReaction(request, signal),
            }),
        });
        this.flow = new BattleFlow(encounter.world);
        const decisionAi = runtime.decisionAi;
        if (decisionAi) {
            this.decisionManager = new DecisionAgentManager({
                ...decisionAi, encounter,
                onSpeech: speech => {
                    this.speeches.push(speech);
                    if (this.speeches.length > 100) this.speeches.shift();
                    if (this.pendingView) this.pendingView = { ...this.pendingView, speeches: this.speeches.map(s => ({ ...s })) };
                    decisionAi.recordSpeech?.(speech);
                    this.emit({ type: 'unit_spoke', battleId: this.id, speech });
                },
                onAgentCreated: (agent, spec) => {
                    const forward = createAgentActivityForwarder<BattleViewSnapshot>('decision_ai', event => {
                        if (!this.interrupting) this.emit(event);
                    }, this.id, { agentId: spec.id, agentName: spec.name });
                    const unsubscribe = agent.subscribe?.(forward);
                    if (unsubscribe) this.decisionSubscriptions.set(spec.id, unsubscribe);
                    decisionAi.onAgentCreated?.(agent, spec);
                },
            });
            if (decisionAi.defaultMode === 'auto' || decisionAi.defaultMode === 'all_npcs') {
                const ids = decisionAi.defaultMode === 'all_npcs' ? this.nonPlayerIds() : this.decisionManager.getManagedUnitIds();
                for (const id of ids) this.decisionManager.ensureUnitSpec(id);
                this.session.setAllDecisionAiControl(ids, true);
            }
        }
        const forwardActivity = createAgentActivityForwarder<BattleViewSnapshot>(
            'battle', event => this.emit(event), this.id,
        );
        this.unsubscribe = runtime.agent.subscribe?.(event => {
            if (this.interrupting) return;
            if (event.type === 'tool_execution_update' && event.toolName === 'execute_operations') {
                const details = event.partialResult?.details;
                if (details?.operationEvent === 'operation_start') {
                    this.operationBaseline = captureOperationBaseline(encounter.world.units, this.flow.currentUnitId);
                    this.operationStartRound = encounter.world.battleState.round;
                } else if (details?.operationEvent === 'operation_committed') {
                    const baseline = this.operationBaseline;
                    this.operationBaseline = undefined;
                    // 后续修正重试成功提交后，清除早先那次回滚的临时报错，避免阻塞结算。
                    this.operationFailure = undefined;
                    const { resourceDeltas, buffChanges } = diffOperationWorld(baseline, encounter.world.units);
                    const movements: MovementRecord[] = Array.isArray(details.movements) ? details.movements : [];
                    const actorId = deriveOperationActorId(baseline?.operationStartUnitId ?? this.flow.currentUnitId, resourceDeltas, movements);
                    const tone = deriveNarrationTone(resourceDeltas, buffChanges, movements);
                    const rawNarration = typeof details.narration === 'string' && details.narration.trim()
                        ? details.narration.trim()
                        : undefined;
                    const narration: BattleNarration | undefined = rawNarration
                        ? {
                            text: rawNarration,
                            actorId: actorId ?? undefined,
                            tone,
                            round: this.operationStartRound ?? encounter.world.battleState.round,
                        }
                        : undefined;
                    this.operationStartRound = undefined;
                    this.stepCommittedOperationCount += 1;
                    if (narration) {
                        this.pushNarration(narration);
                        this.stepCommittedNarrationCount += 1;
                    }
                    const operationName = typeof details.name === 'string' && details.name.trim()
                        ? details.name.trim()
                        : '执行战斗操作';
                    const operationIndex = typeof details.operationIndex === 'number' ? details.operationIndex : 1;
                    const snapshot = this.snapshot(true);
                    if (this.pendingView) this.pendingView = snapshot;
                    this.emit({
                        type: 'operation_committed',
                        battleId: this.id,
                        toolCallId: `${event.toolCallId}#${operationIndex}`,
                        name: operationName,
                        actorId,
                        movements,
                        resourceDeltas,
                        buffChanges,
                        narration,
                        snapshot,
                    });
                }
            }
            forwardActivity(event);
            if (event.type === 'tool_execution_end' && event.toolName === 'execute_operations') {
                this.operationBaseline = undefined;
                this.operationStartRound = undefined;
                const details = event.result.details;
                const failedError = typeof details?.failedOperation?.error === 'string'
                    ? details.failedOperation.error
                    : typeof details?.error === 'string'
                        ? details.error
                        : undefined;
                if (event.isError && failedError && failedError !== BATTLE_INPUT_BOUNDARY_REASON) {
                    this.operationFailure = '本次结算有操作失败，已提交的操作保留：' + failedError;
                }
            }
            this.finalReply = finalReplyText(event) ?? this.finalReply;
        });
    }

    private get assistantEnabled() {
        return !!this.runtime.assistant && this.runtime.assistantEnabled !== false;
    }

    private assistantView() {
        return {
            assistantEnabled: this.assistantEnabled,
            assistantBusy: this.assistantSession?.busy ?? false,
            assistantMessages: this.assistantSession?.messages ?? [],
        };
    }

    private syncAssistant() {
        if (this.interrupting) return;
        if (this.pendingView) this.pendingView = { ...this.pendingView, ...this.assistantView() };
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private createAssistant(runtime: WebAssistantRuntime) {
        return new PlayerAssistantSession({
            encounter: this.encounter,
            getBattleStatus: () => ({
                ...this.encounter.world.battleState, currentUnitId: this.flow.currentUnitId,
                needsPlayerInput: this.session.needsPlayerInput, busy: this.busy || this.interrupting,
                narration: this.narrations.map(entry => entry.text), speeches: this.speeches,
            }),
            createAgent: (prompt, tools) => {
                const agent = runtime.agentFactory(prompt, tools);
                const stopLog = runtime.trackAgent?.(agent);
                const stopEvents = agent.subscribe?.(createAgentActivityForwarder<BattleViewSnapshot>('assistant', e => this.emit(e), this.id));
                this.unsubscribeAssistant = () => { stopEvents?.(); stopLog?.(); };
                return agent;
            },
            runPlayerCommand: (text, endTurn, signal) => this.runAssistantCommand(
                endTurn ? text + '，随后结束本回合。' : text, false, signal),
            runGodCommand: (text, signal) => this.runAssistantCommand(text, true, signal),
            setUnitControl: (ids, enabled) => {
                this.setAutoControl(ids, enabled);
                return { ok: true, summary: '托管设置已更新' };
            },
            setReactionPolicy: async (unitId, reactionId, policy) => {
                await this.startAction(this.revision, { kind: 'setReactionPolicy', unitId, reactionId, policy });
                return { ok: true, summary: '反应策略已更新' };
            },
            onMessagesChange: () => this.syncAssistant(),
        }, { systemPrompt: (runtime.buildSystemPrompt ?? buildAssistantSystemPrompt)(this.encounter) });
    }

    private async runAssistantCommand(text: string, god: boolean, signal: AbortSignal) {
        signal.throwIfAborted();
        if (this.busy || this.interrupting) throw new WebBattleError(409, '战斗正在结算');
        if (!god) this.recordCheckpoint(text, this.encounter.world.units.find(u => u.id === this.flow.currentUnitId));
        this.runtime.recordPlayerInput?.(text);
        let stopping: Promise<void> | undefined;
        const abort = () => { stopping = this.stopRun('助手指令已中止'); };
        signal.addEventListener('abort', abort, { once: true });
        const detach = () => {
            signal.removeEventListener('abort', abort);
            this.detachAssistantCommand = undefined;
        };
        this.detachAssistantCommand = detach;
        try {
            await this.launchRun(text, god);
            await stopping;
            signal.throwIfAborted();
            return { ok: !this.error, summary: this.error ?? this.finalReply ?? '指令已结算' };
        } finally {
            if (this.detachAssistantCommand === detach) detach();
            if (stopping && !this.interrupting && this.busy) this.finishRun();
        }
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
        this.commandNarrations?.push(entry.text);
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
        if (this.closePromise || this.busy || !this.checkpoints.empty) return;
        // prepareEncounter 已进入战斗态。先留锚点，首个自动回合阻塞或团灭也能回档。
        if (this.encounter.world.battleState.phase !== 'preparing') this.recordCheckpoint('战斗开始', undefined, true);
        this.launchRun();
        await this.activeRunPromise;
    }

    async act(revision: number, action: BattleAction): Promise<void> {
        const { accepted } = await this.startAction(revision, action);
        if (action.kind === 'assistantChat') await this.assistantRun;
        else if (accepted && this.activeRunPromise) {
            await this.activeRunPromise;
        }
    }

    // 校验后立即受理并后台启动结算（方案 3：异步触发，进度/提问/结果统一走事件流）。
    async startAction(revision: number | undefined, action: BattleAction): Promise<{ accepted: boolean }> {
        if (this.closePromise || this.interrupting) throw new WebBattleError(409, '战斗会话已关闭或正在中止结算');
        if (action.kind === 'assistantChat' || action.kind === 'assistantAbort' || action.kind === 'assistantClear') {
            if (!this.assistantEnabled) throw new WebBattleError(409, '当前战斗未启用玩家助手');
            if (action.kind === 'assistantChat') {
                if (!action.text.trim()) throw new WebBattleError(400, '玩家消息不能为空');
                const session = this.assistantSession ??= this.createAssistant(this.runtime.assistant!);
                if (session.busy) throw new WebBattleError(409, '助手正在处理请求');
                const chat = session.chat(action.text);
                const end = (error?: string) => {
                    this.emit({ type: 'activity_end', scope: 'assistant', battleId: this.id, error });
                    this.syncAssistant();
                };
                this.assistantRun = chat.then(() => end(), error => end(error instanceof Error ? error.message : String(error)));
                this.emit({ type: 'activity_start', scope: 'assistant', battleId: this.id });
                this.syncAssistant();
                return { accepted: true };
            }
            if (action.kind === 'assistantClear') {
                const unsubscribe = this.unsubscribeAssistant;
                this.unsubscribeAssistant = undefined;
                const clearing = this.assistantSession?.clear();
                this.syncAssistant();
                await clearing;
                unsubscribe?.();
            } else {
                await this.assistantSession?.abortAndWaitIdle();
            }
            this.syncAssistant();
            return { accepted: false };
        }
        if (action.kind === 'rollback') {
            await this.rollback(action.checkpointId);
            return { accepted: false };
        }
        if (action.kind === 'toggleCheckpointPin') {
            if (!this.checkpoints.togglePin(action.checkpointId)) throw new WebBattleError(404, '检查点不存在');
            this.revision++;
            if (this.pendingView) {
                this.pendingView = { ...this.pendingView, revision: this.revision, checkpoints: this.checkpoints.listSummaries() };
            }
            this.emit({ type: 'battle_sync', battle: this.view });
            return { accepted: false };
        }
        if (action.kind === 'setDecisionAiControl' || action.kind === 'setAllDecisionAiControl') {
            this.setDecisionControl(action);
            return { accepted: false };
        }
        if (action.kind === 'setAutoControl') {
            return { accepted: this.setAutoControl([action.unitId], action.enabled) };
        }
        if (action.kind === 'setReactionPolicy') {
            if (this.busy) throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成后再调整反应策略');
            if (this.encounter.world.battleState.phase === 'finished') throw new WebBattleError(409, '战斗已结束');
            this.setReactionPolicy(action.unitId, action.reactionId, action.policy);
            return { accepted: false };
        }
        if (action.kind === 'answerQuestion') {
            this.answerQuestion(action);
            return { accepted: false };
        }
        if (action.kind === 'settle') {
            if (this.busy && !this.activeQuestion && !this.decisionTurn && !this.reactionTurn && !this.detachAssistantCommand) {
                throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成');
            }
            if (revision !== this.revision) throw new WebBattleError(409, '战斗状态已更新，请按最新状态操作');
            this.interrupting = true;
            try {
                await this.stopForLifecycle('战斗已提前结算');
                if (this.closePromise) throw new WebBattleError(409, '战斗会话已关闭');
                this.settleEarly(action.reason);
            } finally {
                this.interrupting = false;
            }
            return { accepted: false };
        }
        if (this.busy) throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成');
        if (revision !== this.revision) throw new WebBattleError(409, '战斗状态已更新，请按最新状态操作');
        const playerInput = this.playerInstruction(action);
        if (action.kind !== 'continue') this.recordActionCheckpoint(action);
        this.runtime.recordPlayerInput?.(playerInput ?? '/continue');
        this.launchRun(playerInput);
        return { accepted: true };
    }

    private askPlayer(request: AskPlayerRequest, signal?: AbortSignal): Promise<AskPlayerAnswer> {
        if (this.closePromise || this.interrupting) {
            return Promise.reject(new Error('战斗会话已关闭，无法向玩家提问'));
        }
        if (signal?.aborted) {
            return Promise.reject(new Error('提问已取消'));
        }
        if (this.activeQuestion) {
            return Promise.reject(new Error('已有尚未回答的玩家提问，不能并发重复提问'));
        }

        const view: PendingPlayerQuestion = {
            questionId: randomUUID(),
            question: request.question,
            options: [...request.options],
            multiSelect: request.multiSelect,
            minSelect: request.minSelect,
            maxSelect: request.maxSelect,
            allowCustom: request.allowCustom,
        };

        return new Promise<AskPlayerAnswer>((resolve, reject) => {
            const onAbort = () => {
                if (this.activeQuestion?.view.questionId !== view.questionId) return;
                this.activeQuestion = undefined;
                this.syncPendingQuestionView(null);
                reject(new Error('提问已取消'));
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            const cleanup = () => {
                signal?.removeEventListener('abort', onAbort);
            };
            this.activeQuestion = { view, resolve, reject, cleanup };
            this.syncPendingQuestionView(view);
            this.emit({ type: 'question_asked', battleId: this.id, question: view });
        });
    }

    private cancelActiveQuestion(reason: string): void {
        const pending = this.activeQuestion;
        if (!pending) return;
        this.activeQuestion = undefined;
        pending.cleanup();
        this.syncPendingQuestionView(null);
        pending.reject(new Error(reason));
    }

    private syncPendingQuestionView(question: PendingPlayerQuestion | null): void {
        if (!this.pendingView) return;
        this.pendingView = {
            ...this.pendingView,
            revision: this.revision,
            pendingQuestion: question,
        };
    }

    private answerQuestion(action: Extract<BattleAction, { kind: 'answerQuestion' }>): void {
        const pending = this.activeQuestion;
        if (!pending || pending.view.questionId !== action.questionId) {
            throw new WebBattleError(409, '当前没有匹配的待回答问题');
        }
        const { view } = pending;
        const selectedOptions: string[] = [];
        const seen = new Set<string>();
        for (const option of action.selectedOptions ?? []) {
            if (!view.options.includes(option)) {
                throw new WebBattleError(400, '所选选项不在本次提问列表中：' + option);
            }
            if (seen.has(option)) continue;
            seen.add(option);
            selectedOptions.push(option);
        }
        const customText = action.customText?.trim();
        if (customText && !view.allowCustom) {
            throw new WebBattleError(400, '本次提问不支持自定义输入');
        }
        const total = selectedOptions.length + (customText ? 1 : 0);
        if (!view.multiSelect) {
            if (total !== 1) {
                throw new WebBattleError(400, '单选提问必须只选择一项或提交一条自定义回复');
            }
        } else if (total < view.minSelect || total > view.maxSelect) {
            throw new WebBattleError(400, `本次提问需要选择 ${view.minSelect} 至 ${view.maxSelect} 项`);
        }

        const answerParts = [...selectedOptions, ...(customText ? [customText] : [])];
        const answer = answerParts.join('；');

        this.activeQuestion = undefined;
        pending.cleanup();
        this.revision += 1;
        this.syncPendingQuestionView(null);
        this.runtime.recordPlayerInput?.('/answer ' + answer);
        this.emit({ type: 'question_answered', battleId: this.id, questionId: view.questionId, answer });
        this.emit({ type: 'battle_sync', battle: this.view });
        pending.resolve({
            selectedOptions,
            ...(customText ? { customText } : {}),
            answer,
        });
    }

    private nonPlayerIds(): string[] {
        const players = new Set(this.session.playerUnitIds);
        return this.encounter.world.units.map(unit => unit.id).filter(id => !players.has(id));
    }

    private decisionControlView() {
        return {
            decisionAiEnabled: Boolean(this.runtime.decisionAi),
            decisionAiUnitIds: this.session.getDecisionAiUnitIds(),
            decisionAgents: this.decisionManager?.getSpecs().map(({ id, name, unitIds, profile }) =>
                ({ id, name, unitIds: [...unitIds], ...(profile && { profile: structuredClone(profile) }) })) ?? [],
        };
    }

    private setDecisionControl(action: Extract<BattleAction, { kind: 'setDecisionAiControl' | 'setAllDecisionAiControl' }>) {
        const manager = this.decisionManager;
        if (!manager) {
            if (action.enabled) throw new WebBattleError(400, '当前战斗未配置独立决策 AI 运行时');
            return;
        }
        const candidates = this.nonPlayerIds();
        let ids: string[];
        if (action.kind === 'setDecisionAiControl') {
            if (!candidates.includes(action.unitId)) throw new WebBattleError(400, '独立决策 AI 仅可控制本场非玩家单位：' + action.unitId);
            ids = [action.unitId];
        } else if (!action.enabled) {
            ids = this.session.getDecisionAiUnitIds();
        } else if (this.runtime.decisionAi?.defaultMode === 'all_npcs' || !this.encounter.decisionAgents?.length) {
            ids = candidates;
        } else {
            ids = candidates.filter(id => manager.hasAgentForUnit(id));
        }
        if (action.enabled) for (const id of ids) manager.ensureUnitSpec(id);
        if (!this.session.setAllDecisionAiControl(ids, action.enabled)) return;
        this.revision++;
        if (this.pendingView) this.pendingView = { ...this.pendingView, revision: this.revision, ...this.decisionControlView() };
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    // 托管按角色写入目标状态，允许在结算期间使用旧版本提交。
    private setAutoControl(unitIds: readonly string[], enabled: boolean): boolean {
        const current = this.flow.currentUnitId;
        const wasWaitingForUnit = current !== null && unitIds.includes(current) && this.session.needsPlayerInput;
        try {
            let changed = false;
            for (const unitId of unitIds) {
                if (this.session.setUnitAutoControl(unitId, enabled)) changed = true;
            }
            if (!changed) return false;
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new WebBattleError(400, error.message);
        }
        this.revision += 1;
        if (this.pendingView) {
            // 保留最近已提交的战况，避免把 operation 中的临时写入广播出去。
            const pending = this.pendingView;
            const unit = pending.units.find(candidate => candidate.id === pending.currentUnitId);
            const needsPlayerInput = pending.currentUnitId !== null && unitIds.includes(pending.currentUnitId)
                ? !enabled && pending.phase === 'acting' && (unit?.resources.HP?.current ?? 0) > 0
                : pending.needsPlayerInput;
            this.pendingView = {
                ...pending,
                revision: this.revision,
                aiControlledPlayerUnitIds: this.session.getAiControlledPlayerUnitIds(),
                needsPlayerInput,
            };
        }
        this.emit({ type: 'battle_sync', battle: this.view });
        if (enabled && wasWaitingForUnit && !this.busy && !this.session.needsPlayerInput) {
            this.launchRun();
            return true;
        }
        return false;
    }

    // 反应策略在非结算期间允许切换，立即更新快照并同步前端。
    private setReactionPolicy(unitId: string, reactionId: string, policy: ReactionPolicy): void {
        try {
            if (!this.session.setReactionPolicy(unitId, reactionId, policy)) return;
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new WebBattleError(400, error.message);
        }
        this.revision += 1;
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private settleEarly(rawReason?: string): void {
        const phase = this.encounter.world.battleState.phase;
        if (phase === 'finished') throw new WebBattleError(409, '战斗已结束');
        if (phase === 'preparing') throw new WebBattleError(409, '战斗尚未开始');
        this.recordCheckpoint('提前结算', this.encounter.world.units.find(unit => unit.id === this.flow.currentUnitId));
        const reason = rawReason?.trim() || '战斗中途终止';
        this.error = undefined;
        const endActivity = this.busy;
        this.pendingView = undefined;
        this.runtime.recordPlayerInput?.('/settle ' + reason);
        this.flow.finishBattle(reason);
        this.pushNarration({
            text: `战斗提前结算：${reason}`,
            tone: 'normal',
            round: this.encounter.world.battleState.round,
        });
        this.revision += 1;
        if (endActivity) this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private recordActionCheckpoint(action: Exclude<PlayerAction, { kind: 'continue' }>): void {
        const { world } = this.encounter;
        // playerInstruction 已校验当前角色、技能和物品。
        const actor = world.units.find(unit => unit.id === this.flow.currentUnitId)!;
        let title: string;
        switch (action.kind) {
            case 'move': title = `移至 (${action.x}, ${action.y})`; break;
            case 'skill': {
                const skill = availableSkills(actor, world).find(skill => skill.id === action.skillId)!;
                title = `施放「${skill.name}」`;
                break;
            }
            case 'item': {
                const item = actor.items.find(item => item.id === action.itemId)!;
                title = `使用「${item.name}」`;
                break;
            }
            case 'equipment': {
                const equipment = actor.equipments.find(equipment => equipment.id === action.equipmentId)!;
                title = `${action.isEquipped ? '穿戴' : '卸下'}「${equipment.name}」`;
                break;
            }
            case 'endTurn': title = '结束回合'; break;
            case 'delayTurn': title = '延迟行动'; break;
        }
        this.recordCheckpoint(title, actor);
    }

    private recordCheckpoint(title: string, actor?: Unit, isAnchor = false): void {
        if (!isAnchor && this.checkpoints.empty) this.recordCheckpoint('战斗开始', undefined, true);
        const { world } = this.encounter;
        this.checkpoints.record({
            title, isAnchor, round: world.battleState.round,
            actorId: actor?.id ?? null, actorName: actor?.name ?? '',
            actionLabel: actor ? `${actor.name} · ${title}` : title,
            narration: this.narrations.at(-1)?.text ?? '',
            // 普通格只存于 battleMap；特殊静态地形和动态地表都在 surfaceEffects 中。
            hasHazardSurface: world.terrain.surfaceEffects.some(surface => surface.cells.length > 0),
            units: world.units.map(({ id, name, teamId, resources }) => ({
                id, name, teamId, hp: resources.HP?.current ?? 0, maxHp: resources.HP?.max ?? 0,
            })),
        }, {
            world: new WorldSnapshot(world), session: this.session.captureSessionState(),
            narrations: this.narrations.slice(), extras: structuredClone({
                hooks: this.hooks.captureExtras?.(), decisionManager: this.decisionManager?.captureState(), speeches: this.speeches,
            }),
            logCursor: this.runtime.captureLogCursor?.(),
        });
    }

    private async stopRun(reason: string): Promise<void> {
        this.runGeneration++;
        this.decisionTurn?.abort();
        this.reactionTurn?.abort();
        this.cancelActiveQuestion(reason);
        try {
            await Promise.all([this.session.abortAndWaitIdle(), this.decisionManager?.abortAllAndWaitIdle(), this.hooks.abortAndWaitIdle?.()]);
        } finally {
            // 即便提问订阅者在 prompt() 返回前立即回档，也要等该次应用层结算退出。
            await this.activeRunPromise;
        }
    }

    private async stopForLifecycle(reason: string, stopIdle = false) {
        // 助手的 AbortSignal 会中止它发起的裁判结算，独立的棋盘任务由宿主中止。
        const owned = !!this.detachAssistantCommand;
        const assistant = this.assistantSession?.abortAndWaitIdle();
        await Promise.all([assistant, (this.busy || stopIdle) && !owned ? this.stopRun(reason) : undefined]);
    }

    private async rollback(checkpointId: string): Promise<void> {
        if (!this.checkpoints.get(checkpointId)) throw new WebBattleError(404, '检查点不存在');
        const endActivity = this.busy && (!!this.decisionManager || !!this.detachAssistantCommand);
        this.interrupting = true;
        try {
            await this.stopForLifecycle('战斗已回溯', true);
            if (this.closePromise) throw new WebBattleError(409, '战斗会话已关闭');
            const target = this.checkpoints.rollbackTo(checkpointId)!;
            this.session.restoreSessionState(target.session);
            this.narrations.splice(0, this.narrations.length, ...target.narrations);
            const extras = structuredClone(target.extras);
            if (extras?.decisionManager) {
                const initialized = new Set(extras.decisionManager.instances.filter(i => i.state.initialized).map(i => i.spec.id));
                for (const [id, unsubscribe] of this.decisionSubscriptions) {
                    if (initialized.has(id)) continue;
                    unsubscribe();
                    this.decisionSubscriptions.delete(id);
                }
                this.decisionManager?.restoreState(extras.decisionManager);
            }
            this.speeches.splice(0, this.speeches.length, ...(extras?.speeches ?? []));
            this.hooks.restoreExtras?.(extras?.hooks);
            if (target.logCursor !== undefined) this.runtime.restoreLogCursor?.(target.logCursor);
            try {
                this.hooks.onRollback?.(structuredClone(target.summary));
            } catch (error) {
                console.error('通知回溯完成失败', error);
            }
            this.error = undefined;
            this.operationFailure = undefined;
            this.operationBaseline = undefined;
            this.operationStartRound = undefined;
            this.finalReply = undefined;
            await this.assistantSession?.notifyRollback(target.summary);
            this.rollbackSeq++;
            this.revision++;
        } finally {
            this.pendingView = undefined;
            this.interrupting = false;
        }
        if (endActivity) this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    close(): Promise<void> {
        return this.closePromise ??= this.dispose();
    }

    private async dispose(): Promise<void> {
        try {
            this.interrupting = true;
            await this.stopForLifecycle('战斗会话已关闭');
            this.unsubscribeAssistant?.();
            this.unsubscribe?.();
            for (const unsubscribe of this.decisionSubscriptions.values()) unsubscribe();
            this.decisionSubscriptions.clear();
            if (this.busy) {
                this.endRunActivity();
            }
            this.listeners.clear();
            this.decisionManager?.dispose();
            this.pendingView = undefined;
            this.checkpoints.clear();
            await this.runtime.close?.();
        } catch (error) {
            console.error('关闭战斗会话失败', error);
        }
    }

    snapshot(busy: boolean) {
        const { world, title, turnOrder, map } = this.encounter;
        const { battleMap, battleState } = world;
        return {
            propIcons: propIconCatalog,
            terrain: serializeTerrainClientState(world.terrain),
            dynamicEntities: serializeDynamicEntitiesClientState(world.dynamicEntities),
            battleId: this.id,
            revision: this.revision,
            ...this.assistantView(),
            rollbackSeq: this.rollbackSeq,
            checkpoints: this.checkpoints.listSummaries(),
            title,
            map,
            width: battleMap.width,
            height: battleMap.height,
            heights: battleMap.grids.map(row => row.map(grid => grid.height)),
            units: world.units.map(unit => buildUnitView(unit, this.encounter, (unitId, reactionId) =>
                this.session.getReactionPolicy(unitId, reactionId))),
            ...this.decisionControlView(),
            speeches: this.speeches.map(entry => ({ ...entry })),
            playerUnitIds: this.session.playerUnitIds,
            aiControlledPlayerUnitIds: this.session.getAiControlledPlayerUnitIds(),
            turnOrder: battleState.phase === 'preparing' ? [...turnOrder] : [...battleState.turnOrder],
            turnDiagonalSteps: { ...battleState.turnDiagonalSteps },
            delayedUnitIds: [...(battleState.delayedUnitIds ?? [])],
            round: battleState.round,
            phase: battleState.phase,
            currentUnitId: this.flow.currentUnitId,
            needsPlayerInput: this.session.needsPlayerInput,
            busy,
            pendingQuestion: this.activeQuestion?.view ?? null,
            endReason: battleState.endReason,
            narrations: this.narrations.map(entry => ({ ...entry })),
            error: this.error,
        };
    }

    // 会话只负责检查输入时机，动作校验和指令拼装在生成检查点之前完成。
    private playerInstruction(action: PlayerAction): string | undefined {
        const { world } = this.encounter;
        const invalidActionStatus = action.kind === 'delayTurn' ? 400 : 409;
        if (world.battleState.phase === 'finished') throw new WebBattleError(invalidActionStatus, '战斗已结束');
        if (action.kind === 'continue') {
            if (this.session.needsPlayerInput) throw new WebBattleError(409, '当前回合需要玩家选择行动');
            return undefined;
        }

        const currentUnit = world.units.find(unit => unit.id === this.flow.currentUnitId);
        if (!this.session.needsPlayerInput || !currentUnit) {
            throw new WebBattleError(invalidActionStatus, '当前阶段不接受玩家行动');
        }
        return preparePlayerAction(world, currentUnit, this.flow, action);
    }

    private launchRun(playerInput?: string, god = false) {
        this.error = undefined;
        this.pendingView = this.snapshot(true);
        const generation = this.runGeneration;
        this.emit({
            type: 'activity_start',
            scope: 'battle',
            battleId: this.id,
            actorId: this.flow.currentUnitId,
        });
        if (generation !== this.runGeneration) return;
        const runPromise = this.runPrepared(generation, playerInput, god).finally(() => {
            if (this.activeRunPromise === runPromise) this.activeRunPromise = undefined;
            if (generation === this.runGeneration) this.finishRun();
        });
        this.activeRunPromise = runPromise;
        return runPromise;
    }

    private async runPrepared(generation: number, playerInput?: string, god = false): Promise<void> {
        try {
            if (god && playerInput !== undefined) {
                await this.captureStep(() => this.session.stepGodCommand(playerInput));
                return;
            }
            if (playerInput !== undefined) await this.step(playerInput);
            const maxAutomaticSteps = this.encounter.turnOrder.length * 3 + 1;
            for (let automaticSteps = 0; generation === this.runGeneration && !this.session.needsPlayerInput && this.encounter.world.battleState.phase !== 'finished'; automaticSteps++) {
                if (automaticSteps === maxAutomaticSteps) throw new Error('自动结算已暂停，可查看当前状态后继续');
                if (this.session.needsDecisionAiInput && this.decisionManager) {
                    await this.playDecisionTurn(this.decisionManager, this.flow.currentUnitId!);
                } else if (!await this.step() && !this.session.needsPlayerInput && !this.session.needsDecisionAiInput) {
                    throw new Error('自动结算已暂停，可查看当前状态后继续');
                }
            }
        } catch (error) {
            if (generation === this.runGeneration && (god || this.encounter.world.battleState.phase !== 'finished')) {
                this.error = error instanceof Error ? error.message : '本次战斗结算失败';
            }
        }
    }

    private finishRun() {
        if (this.checkpoints.empty && this.session.needsPlayerInput) this.recordCheckpoint('战斗开始', undefined, true);
        this.cancelActiveQuestion('本次结算已结束');
        this.revision++;
        this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private endRunActivity() {
        this.detachAssistantCommand?.();
        this.pendingView = undefined;
        this.emit({ type: 'activity_end', scope: 'battle', battleId: this.id, error: this.error });
    }

    private async triggerDecisionAiReaction(
        request: DecisionAiReactionRequest,
        signal?: AbortSignal,
    ): Promise<DecisionAiReactionResponse> {
        if (this.closePromise || this.interrupting) {
            throw new Error('战斗会话已关闭，无法唤醒决策 AI');
        }
        const manager = this.decisionManager;
        if (!manager) {
            return {
                reactions: [],
                skipped: request.unitIds.map(unitId => ({ unitId, reason: '当前战斗未启用独立决策 AI' })),
            };
        }
        const controller = new AbortController();
        this.reactionTurn = controller;
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        try {
            const batch = await manager.reactUnits({
                unitIds: request.unitIds,
                activeUnitIds: this.session.getDecisionAiUnitIds(),
                event: request.event,
                allNarrations: this.narrations.map(entry => entry.text),
                allSpeeches: this.speeches,
                signal: combined,
            });
            return {
                reactions: batch.reactions.map(item => ({
                    agentId: item.agentId,
                    agentName: item.agentName,
                    unitIds: item.unitIds,
                    speeches: item.speeches.map(({ unitId, unitName, text, tone, targetUnitId }) => ({
                        unitId, unitName, text, tone, ...(targetUnitId ? { targetUnitId } : {}),
                    })),
                    ...(item.attitude ? { attitude: item.attitude } : {}),
                    ...(item.timedOut ? { timedOut: true } : {}),
                    ...(item.error ? { error: item.error } : {}),
                })),
                ...(batch.skipped ? { skipped: batch.skipped } : {}),
            };
        } finally {
            if (this.reactionTurn === controller) this.reactionTurn = undefined;
        }
    }

    private async playDecisionTurn(manager: DecisionAgentManager, unitId: string) {
        const controller = new AbortController();
        this.decisionTurn = controller;
        try {
            await manager.playTurn({
                unitId, allNarrations: this.narrations.map(entry => entry.text), allSpeeches: this.speeches,
                signal: controller.signal,
                executeCommand: (instruction, allowedUnitIds, signal) =>
                    this.stepDecisionAiCommand(instruction, allowedUnitIds, unitId, signal),
            });
        } catch (error) {
            // 玩家在决策期间收回控制权时，由外层循环将本回合交还裁判。
            if (controller.signal.aborted || this.session.getDecisionAiUnitIds().includes(unitId)) throw error;
        } finally {
            this.decisionTurn = undefined;
        }
    }

    private async stepDecisionAiCommand(instruction: string, allowedUnitIds: readonly string[], unitId: string,
        signal: AbortSignal): Promise<DecisionAiCommandResult> {
        signal.throwIfAborted();
        const { world } = this.encounter;
        const startRound = world.battleState.round;
        const narrations: string[] = [];
        this.commandNarrations = narrations;
        let failure: string | undefined;
        try {
            await this.captureStep(() => this.session.stepDecisionAiCommand(instruction, allowedUnitIds));
            if (this.stepCommittedOperationCount === 0 && this.finalReply) {
                failure = this.finalReply;
            }
        } catch (error) {
            if (this.interrupting || this.closePromise || (error instanceof Error && error.name === 'AbortError')) throw error;
            failure = error instanceof Error ? error.message : String(error);
        } finally {
            this.commandNarrations = undefined;
        }
        signal.throwIfAborted();
        const { round, phase } = world.battleState;
        const currentUnitId = this.flow.currentUnitId;
        const unit = world.units.find(entry => entry.id === unitId);
        return {
            ok: failure === undefined, error: failure, narrations, round, phase, currentUnitId,
            unitStillActing: phase === 'acting' && round === startRound && currentUnitId === unitId,
            battleFinished: phase === 'finished',
            ...(unit && { unitPosition: { ...unit.gridPosition }, remainingResources: structuredClone(unit.resources) }),
        };
    }

    private step(playerInput?: string) {
        return this.captureStep(() => this.session.step(playerInput));
    }

    private async captureStep<T>(run: () => Promise<T>): Promise<T> {
        this.stepCommittedNarrationCount = 0;
        this.stepCommittedOperationCount = 0;
        this.finalReply = undefined;
        this.operationFailure = undefined;
        try {
            const changed = await run();
            if (this.operationFailure) throw new Error(this.operationFailure);
            return changed;
        } finally {
            if (this.stepCommittedOperationCount === 0 && this.stepCommittedNarrationCount === 0 && this.finalReply) {
                this.pushNarration({
                    text: this.finalReply,
                    actorId: this.flow.currentUnitId ?? undefined,
                    tone: 'normal',
                    round: this.encounter.world.battleState.round,
                });
            }
        }
    }
}
