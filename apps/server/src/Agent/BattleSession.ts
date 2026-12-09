import type { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import type { BattlePhase } from '../Battle/BattleState.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createPlayerActionPlanTool, PlayerActionPlan } from './PlayerActionPlan.js';
import { buildBattleStepPrompt } from './prompts/battleStepPrompt.js';
import type { DecisionAiUnitSummary, UnitReactionPolicySummary } from './prompts/battleStepPrompt.js';
import {
    collectUnitReactions,
    DEFAULT_REACTION_POLICY,
    isReactionPolicy,
} from './reactionPolicies.js';
import type { ReactionPolicy } from './reactionPolicies.js';
import { AskPlayerTool } from './tools/AskPlayerTool.js';
import type { AskPlayerHandler } from './tools/AskPlayerTool.js';
import { TriggerDecisionAiReactionTool } from './tools/TriggerDecisionAiReactionTool.js';
import type { DecisionAiReactionHandler } from './tools/TriggerDecisionAiReactionTool.js';

export interface BattleAgent {
    state: {
        readonly errorMessage?: string;
        tools?: AgentTool[];
        messages?: unknown[];
    };
    toolExecution: Agent['toolExecution'];
    beforeToolCall?: Agent['beforeToolCall'];
    finishTurn?: Agent['finishTurn'];
    prompt(input: string): Promise<void>;
    abort(): void;
    waitForIdle?(): Promise<void>;
    clearAllQueues?(): void;
}

export interface BattleSessionSnapshot {
    messages: unknown[];
    decisionAiUnitIds: Set<string>;
    aiControlledPlayerUnitIds: Set<string>;
    reactionPolicies: Map<string, Map<string, ReactionPolicy>>;
}

export interface DecisionAiCommandStepResult {
    phaseChanged: boolean;
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
}

export interface GodCommandStepResult {
    phaseChanged: boolean;
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
}

export interface BattleSessionOptions {
    decisionAiUnitIds?: readonly string[];
    timeoutMs?: number;
    onAskPlayer?: AskPlayerHandler;
    onDecisionAiReaction?: DecisionAiReactionHandler;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 1_200_000;
const MIN_REQUEST_TOOL_CALL_LIMIT = 80;
const MAX_REQUEST_TOOL_CALL_LIMIT = 160;
const TOOL_CALLS_PER_UNIT = 20;
const MAX_ASK_PLAYER_CALLS_PER_REQUEST = 5;
const MAX_DECISION_REACTIONS_PER_REQUEST = 2;
export const BATTLE_INPUT_BOUNDARY_REASON = '已到玩家输入点或战斗结束，请停止并等待玩家';

function resolveToolCallLimit(unitCount: number): number {
    const unclampedLimit = unitCount * TOOL_CALLS_PER_UNIT;
    return Math.min(MAX_REQUEST_TOOL_CALL_LIMIT, Math.max(MIN_REQUEST_TOOL_CALL_LIMIT, unclampedLimit));
}

function turnPhaseKey(encounter: Encounter): string {
    const { world } = encounter;
    const { round, phase } = world.battleState;
    const currentUnitId = new BattleFlow(world).currentUnitId;
    return `${round}/${currentUnitId}/${phase}`;
}

export class BattleSession {
    readonly encounter: Encounter;
    private readonly agent: BattleAgent;
    private readonly timeoutMs: number;
    private readonly onAskPlayer: AskPlayerHandler | undefined;
    private readonly onDecisionAiReaction: DecisionAiReactionHandler | undefined;
    private activePlayerPlan?: PlayerActionPlan;
    private activeAskHandler?: AskPlayerHandler;
    private activeReactionHandler?: DecisionAiReactionHandler;
    private requestActive = false;
    private readonly decisionAiUnitIds = new Set<string>();
    private readonly aiControlledPlayerUnitIds = new Set<string>();
    private readonly reactionPolicies = new Map<string, Map<string, ReactionPolicy>>();

    constructor(encounter: Encounter, agent: BattleAgent, timeoutMsOrOptions: number | BattleSessionOptions = DEFAULT_REQUEST_TIMEOUT_MS) {
        this.encounter = encounter;
        this.agent = agent;
        if (typeof timeoutMsOrOptions === 'number') {
            this.timeoutMs = timeoutMsOrOptions;
            this.onAskPlayer = undefined;
            this.onDecisionAiReaction = undefined;
        } else {
            this.timeoutMs = timeoutMsOrOptions.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
            this.onAskPlayer = timeoutMsOrOptions.onAskPlayer;
            this.onDecisionAiReaction = timeoutMsOrOptions.onDecisionAiReaction;
            for (const id of timeoutMsOrOptions.decisionAiUnitIds ?? []) {
                if (this.canUseDecisionAi(id)) this.decisionAiUnitIds.add(id);
            }
        }
        agent.toolExecution = 'sequential';
        if (agent.state.tools) {
            const sessionTools = [createPlayerActionPlanTool(() => this.needsPlayerInput ? this.activePlayerPlan : undefined)];
            if (this.onAskPlayer) {
                sessionTools.push(new AskPlayerTool((request, signal) => {
                    if (!this.activeAskHandler) throw new Error('当前没有可处理 ask_player 的请求');
                    return this.activeAskHandler(request, signal);
                }));
            }
            if (this.onDecisionAiReaction) {
                sessionTools.push(new TriggerDecisionAiReactionTool((request, signal) => {
                    if (!this.activeReactionHandler) throw new Error('当前没有可处理 trigger_decision_ai_reaction 的请求');
                    return this.activeReactionHandler(request, signal);
                }));
            }
            const names = new Set(sessionTools.map(tool => tool.name));
            agent.state.tools = [...agent.state.tools.filter(tool => !names.has(tool.name)), ...sessionTools];
        }
    }

    captureSessionState(): BattleSessionSnapshot {
        return {
            decisionAiUnitIds: new Set(this.decisionAiUnitIds),
            messages: this.agent.state.messages?.slice() ?? [],
            aiControlledPlayerUnitIds: new Set(this.aiControlledPlayerUnitIds),
            reactionPolicies: structuredClone(this.reactionPolicies),
        };
    }

    restoreSessionState(snapshot: BattleSessionSnapshot): void {
        this.agent.clearAllQueues?.();
        const messages = this.agent.state.messages;
        if (messages) messages.splice(0, messages.length, ...snapshot.messages);
        this.decisionAiUnitIds.clear();
        for (const id of snapshot.decisionAiUnitIds ?? []) this.decisionAiUnitIds.add(id);
        this.aiControlledPlayerUnitIds.clear();
        for (const id of snapshot.aiControlledPlayerUnitIds) this.aiControlledPlayerUnitIds.add(id);
        this.reactionPolicies.clear();
        for (const [id, policies] of snapshot.reactionPolicies) this.reactionPolicies.set(id, new Map(policies));
    }

    async abortAndWaitIdle(): Promise<void> {
        this.agent.abort();
        await this.agent.waitForIdle?.();
    }

    get playerUnitIds(): string[] {
        const { world, playerUnitIds } = this.encounter;
        return world.units.filter(unit => unit.controller === undefined
            ? playerUnitIds.includes(unit.id) : unit.controller === 'player').map(unit => unit.id);
    }

    private canUseDecisionAi(id: string): boolean {
        return this.encounter.world.units.some(unit => unit.id === id) && !this.playerUnitIds.includes(id);
    }

    getDecisionAiUnitIds(): string[] {
        return [...this.decisionAiUnitIds].filter(id => this.canUseDecisionAi(id));
    }

    setUnitDecisionAiControl(unitId: string, enabled: boolean): boolean {
        return this.setAllDecisionAiControl([unitId], enabled);
    }

    setAllDecisionAiControl(unitIds: readonly string[], enabled: boolean): boolean {
        for (const id of unitIds) {
            if (!this.canUseDecisionAi(id)) throw new RangeError(`独立决策 AI 仅可控制本场非玩家单位：${id}`);
        }
        const before = this.decisionAiUnitIds.size;
        for (const id of unitIds) {
            if (enabled) this.decisionAiUnitIds.add(id);
            else this.decisionAiUnitIds.delete(id);
        }
        return before !== this.decisionAiUnitIds.size;
    }

    getAiControlledPlayerUnitIds(): string[] {
        const current = new Set(this.playerUnitIds);
        return [...this.aiControlledPlayerUnitIds].filter(id => current.has(id));
    }

    // 切换玩家角色的托管状态，返回集合是否发生变化。
    setUnitAutoControl(unitId: string, enabled: boolean): boolean {
        if (!this.playerUnitIds.includes(unitId)) {
            throw new RangeError(`角色不属于本场玩家可控角色：${unitId}`);
        }
        if (!enabled) return this.aiControlledPlayerUnitIds.delete(unitId);
        if (this.aiControlledPlayerUnitIds.has(unitId)) return false;
        this.aiControlledPlayerUnitIds.add(unitId);
        return true;
    }

    getReactionPolicy(unitId: string, reactionId: string): ReactionPolicy {
        return this.reactionPolicies.get(unitId)?.get(reactionId) ?? DEFAULT_REACTION_POLICY;
    }

    // 切换玩家角色某项反应的触发策略（自动 / 每次询问 / 关闭），返回策略是否发生变化。
    setReactionPolicy(unitId: string, reactionId: string, policy: ReactionPolicy): boolean {
        if (!this.playerUnitIds.includes(unitId)) {
            throw new RangeError(`角色不属于本场玩家可控角色：${unitId}`);
        }
        if (!isReactionPolicy(policy)) {
            throw new RangeError(`无效的反应策略：${String(policy)}`);
        }
        const unit = this.encounter.world.units.find(candidate => candidate.id === unitId);
        if (!unit) {
            throw new RangeError(`角色不存在：${unitId}`);
        }
        const reactions = collectUnitReactions(unit, this.encounter.world);
        if (!reactions.some(reaction => reaction.id === reactionId)) {
            throw new RangeError(`该角色没有这个反应项：${reactionId}`);
        }
        let unitMap = this.reactionPolicies.get(unitId);
        const current = unitMap?.get(reactionId) ?? DEFAULT_REACTION_POLICY;
        if (current === policy) return false;
        if (!unitMap) {
            unitMap = new Map<string, ReactionPolicy>();
            this.reactionPolicies.set(unitId, unitMap);
        }
        if (policy === DEFAULT_REACTION_POLICY) {
            unitMap.delete(reactionId);
        } else {
            unitMap.set(reactionId, policy);
        }
        return true;
    }

    private collectManualPlayerReactionSummaries(): UnitReactionPolicySummary[] {
        const playerIds = new Set(this.playerUnitIds);
        return this.encounter.world.units
            .filter(unit => playerIds.has(unit.id)
                && (unit.resources.HP?.current ?? 0) > 0
                && !this.aiControlledPlayerUnitIds.has(unit.id))
            .map(unit => ({
                unitId: unit.id,
                unitName: unit.name,
                reactions: collectUnitReactions(
                    unit,
                    this.encounter.world,
                    reactionId => this.getReactionPolicy(unit.id, reactionId),
                ).map(({ name, policy }) => ({ name, policy })),
            }));
    }

    private collectActiveDecisionAiUnitSummaries(): DecisionAiUnitSummary[] {
        if (!this.onDecisionAiReaction || this.decisionAiUnitIds.size === 0) return [];
        const activeIds = new Set(this.getDecisionAiUnitIds());
        return this.encounter.world.units
            .filter(unit => activeIds.has(unit.id) && (unit.resources.HP?.current ?? 0) > 0)
            .map(unit => ({ unitId: unit.id, unitName: unit.name }));
    }

    // 当前 acting 角色是否需要玩家输入，托管和倒下角色交给 Agent。
    get needsPlayerInput(): boolean {
        const currentUnitId = new BattleFlow(this.encounter.world).currentUnitId;
        const currentUnit = this.encounter.world.units.find(candidate => candidate.id === currentUnitId);
        return this.encounter.world.battleState.phase === 'acting' && currentUnitId !== null
            && this.playerUnitIds.includes(currentUnitId) && (currentUnit?.resources.HP?.current ?? 0) > 0
            && !this.aiControlledPlayerUnitIds.has(currentUnitId);
    }

    get needsDecisionAiInput(): boolean {
        const { world } = this.encounter;
        if (world.battleState.phase !== 'acting' || !this.decisionAiUnitIds.size) return false;
        const id = new BattleFlow(world).currentUnitId;
        if (id === null || !this.decisionAiUnitIds.has(id) || this.playerUnitIds.includes(id)) return false;
        const unit = world.units.find(candidate => candidate.id === id);
        return (unit?.resources.HP?.current ?? 0) > 0;
    }

    get pendingInputSource(): 'player' | 'decision_ai' | null {
        if (this.needsPlayerInput) return 'player';
        return this.needsDecisionAiInput ? 'decision_ai' : null;
    }

    // 执行一条玩家指令及后续自动段，或直接执行自动段；失败时保留已提交操作。
    async step(playerInput?: string): Promise<boolean> {
        const needsPlayerInput = this.needsPlayerInput;
        if (needsPlayerInput && playerInput === undefined) throw new Error('当前角色需要玩家输入');
        if (!needsPlayerInput && playerInput !== undefined) throw new Error('当前阶段不接受玩家角色指令');
        if (this.needsDecisionAiInput) return false;
        const { world } = this.encounter;
        const { round, phase } = world.battleState;
        const currentUnitId = new BattleFlow(world).currentUnitId;
        const reactionPolicies = this.collectManualPlayerReactionSummaries();
        const decisionAiUnits = this.collectActiveDecisionAiUnitSummaries();
        const prompt = buildBattleStepPrompt({ round, phase, currentUnitId, playerInput, reactionPolicies, decisionAiUnits });
        const stepStartPhaseKey = turnPhaseKey(this.encounter);
        await this.runAgentRequest(prompt, playerInput === undefined ? undefined : { source: 'player', text: playerInput });
        return turnPhaseKey(this.encounter) !== stepStartPhaseKey;
    }

    async stepDecisionAiCommand(commandText: string, allowedUnitIds?: readonly string[]): Promise<DecisionAiCommandStepResult> {
        if (!this.needsDecisionAiInput) throw new Error('当前阶段不接受独立决策 AI 指令');
        if (!commandText.trim()) throw new Error('独立决策 AI 指令不能为空');
        const { world } = this.encounter;
        const flow = new BattleFlow(world);
        const currentUnitId = flow.currentUnitId!;
        const requested = new Set(allowedUnitIds ?? [currentUnitId]);
        const allowed = new Set(this.getDecisionAiUnitIds().filter(id => requested.has(id)));
        if (!allowed.has(currentUnitId)) throw new Error('当前单位不在本次独立决策 AI 指令的放行范围内');
        const { round, phase } = world.battleState;
        const prompt = buildBattleStepPrompt({
            round, phase, currentUnitId, playerInput: commandText,
            inputSource: 'decision_ai',
            reactionPolicies: this.collectManualPlayerReactionSummaries(),
            decisionAiUnits: this.collectActiveDecisionAiUnitSummaries(),
        });
        const start = turnPhaseKey(this.encounter);
        await this.runAgentRequest(prompt, { source: 'decision_ai', allowed });
        return { phaseChanged: start !== turnPhaseKey(this.encounter), round: world.battleState.round,
            phase: world.battleState.phase, currentUnitId: flow.currentUnitId };
    }

    async stepGodCommand(commandText: string): Promise<GodCommandStepResult> {
        const trimmed = commandText.trim();
        if (!trimmed) throw new Error('上帝模式改局指令不能为空');
        const { world } = this.encounter;
        const flow = new BattleFlow(world);
        const { round, phase } = world.battleState;
        const prompt = buildBattleStepPrompt({
            round, phase, currentUnitId: flow.currentUnitId, inputSource: 'god_override', playerInput: trimmed,
        });
        const start = turnPhaseKey(this.encounter);
        await this.runAgentRequest(prompt, { source: 'god_override' });
        return {
            phaseChanged: start !== turnPhaseKey(this.encounter),
            round: world.battleState.round, phase: world.battleState.phase, currentUnitId: flow.currentUnitId,
        };
    }

    private async runAgentRequest(prompt: string, input?:
        { source: 'player'; text: string } | { source: 'decision_ai'; allowed: ReadonlySet<string> }
        | { source: 'god_override' }): Promise<void> {
        const agent = this.agent;
        const previousBeforeToolCall = agent.beforeToolCall;
        const previousFinishTurn = agent.finishTurn;
        if (this.requestActive) throw new Error('上一条战斗请求仍在执行');
        const playerPlan = input?.source === 'player'
            ? new PlayerActionPlan(this.encounter.world, this.playerUnitIds, input.text) : undefined;
        let operationStartPhaseKey = turnPhaseKey(this.encounter);
        const toolCallLimit = resolveToolCallLimit(this.encounter.world.units.length);
        let toolCallsUsed = 0;
        let askCallsUsed = 0;
        let reactionCallsUsed = 0;
        let stoppedReason: string | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let remainingTimeoutMs = this.timeoutMs;
        let timerStartedAt: number | undefined;
        let finished = false;

        const pauseTimeout = () => {
            if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
            }
            if (timerStartedAt !== undefined) {
                remainingTimeoutMs = Math.max(1000, remainingTimeoutMs - (Date.now() - timerStartedAt));
                timerStartedAt = undefined;
            }
        };

        const resumeTimeout = () => {
            if (finished || stoppedReason || timer !== undefined) return;
            timerStartedAt = Date.now();
            timer = setTimeout(() => {
                timer = undefined;
                timerStartedAt = undefined;
                stoppedReason = '模型请求超时，已中止；已提交操作保留，请先查看状态再继续未完成操作';
                agent.abort();
            }, remainingTimeoutMs);
        };

        const decisionTurnAllowed = () => input?.source === 'decision_ai'
            && input.allowed.has(new BattleFlow(this.encounter.world).currentUnitId!);
        const reachedInputBoundary = () => {
            if (input?.source === 'god_override') return false;
            return this.encounter.world.battleState.phase === 'finished'
                || (this.needsPlayerInput && !playerPlan?.allowsCurrentTurn())
                || (this.needsDecisionAiInput && !decisionTurnAllowed());
        };

        try {
            this.requestActive = true;
            this.activePlayerPlan = playerPlan;
            const onAskPlayer = this.onAskPlayer;
            if (onAskPlayer) {
                this.activeAskHandler = async (request, signal) => {
                    if (++askCallsUsed > MAX_ASK_PLAYER_CALLS_PER_REQUEST) {
                        throw new Error(`单次结算最多调用 ${MAX_ASK_PLAYER_CALLS_PER_REQUEST} 次 ask_player，请直接按当前战局和规则自行裁决`);
                    }
                    pauseTimeout();
                    try {
                        return await onAskPlayer(request, signal);
                    } finally {
                        resumeTimeout();
                    }
                };
            }
            const onDecisionAiReaction = this.onDecisionAiReaction;
            if (onDecisionAiReaction) {
                this.activeReactionHandler = async (request, signal) => {
                    if (++reactionCallsUsed > MAX_DECISION_REACTIONS_PER_REQUEST) {
                        throw new Error(`单次结算最多调用 ${MAX_DECISION_REACTIONS_PER_REQUEST} 次 trigger_decision_ai_reaction，请直接完成结算`);
                    }
                    pauseTimeout();
                    try {
                        return await onDecisionAiReaction(request, signal);
                    } finally {
                        resumeTimeout();
                    }
                };
            }
            agent.beforeToolCall = async (context, signal) => {
                if (stoppedReason) return { block: true, terminate: true, reason: stoppedReason };
                if ('operationBoundary' in context && context.operationBoundary === 'operation_start') {
                    if (reachedInputBoundary()) {
                        return { block: true, terminate: true, reason: BATTLE_INPUT_BOUNDARY_REASON };
                    }
                    operationStartPhaseKey = turnPhaseKey(this.encounter);
                    return previousBeforeToolCall?.(context, signal);
                }
                if ('operationCallId' in context && turnPhaseKey(this.encounter) !== operationStartPhaseKey) {
                    return { block: true, reason: '阶段切换必须是 operation 的最后一项，请将下一阶段放入新的 operation' };
                }
                // operation 已在入口检查输入边界，托管切换在下一项生效。
                if (!('operationCallId' in context) && reachedInputBoundary()) {
                    return { block: true, terminate: true, reason: BATTLE_INPUT_BOUNDARY_REASON };
                }
                if (context.toolCall.name === 'execute_operations') {
                    operationStartPhaseKey = turnPhaseKey(this.encounter);
                } else {
                    toolCallsUsed += 1;
                }
                if (toolCallsUsed > toolCallLimit) {
                    stoppedReason = `本次请求超过 ${toolCallLimit} 次工具调用，已暂停；请查看状态，不要直接重放已执行的操作`;
                    return { block: true, terminate: true, reason: stoppedReason };
                }
                return previousBeforeToolCall?.(context, signal);
            };
            // 工具结果已保留在历史中；到达边界或本次指令已带 done=true 全部提交后，不再额外请求模型生成收尾文本。
            agent.finishTurn = async (turn, signal) => {
                const lastTool = turn.toolResults.at(-1);
                const completedWithDone = turn.toolResults.length > 0
                    && turn.toolResults.every(result => !result.isError)
                    && lastTool?.toolName === 'execute_operations'
                    && (lastTool.details as { done?: unknown } | undefined)?.done === true;
                if (stoppedReason || reachedInputBoundary() || completedWithDone) return { action: 'end' };
                const decision = await previousFinishTurn?.(turn, signal);
                return decision || undefined;
            };
            resumeTimeout();

            await agent.prompt(prompt);
            if (stoppedReason) throw new Error(stoppedReason);
            if (agent.state.errorMessage) throw new Error('Agent 运行中断：' + agent.state.errorMessage);
        } finally {
            finished = true;
            pauseTimeout();
            agent.beforeToolCall = previousBeforeToolCall;
            agent.finishTurn = previousFinishTurn;
            this.activeAskHandler = undefined;
            this.activeReactionHandler = undefined;
            this.activePlayerPlan = undefined;
            this.requestActive = false;
        }
    }
}
