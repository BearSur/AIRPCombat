import type { AgentTool } from '@earendil-works/pi-agent-core';
import { finalReplyText } from '../../web/finalReplyText.js';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { DecisionAgentSpec } from '../../Battle/encounters/Encounter.js';
import { decisionAgentFallbackPrompt } from '../prompts/decisionAgentFallbackPrompt.js';
import { findUnit } from '../tools/toolHelpers.js';
import { createDecisionAgentTools, createDecisionReactionTools } from './tools.js';
import type { DecisionToolHooks } from './tools.js';
import { buildDecisionReactionPrompt, buildDecisionTurnPrompt, formatDecisionAgentProfileBlock } from './turnPrompt.js';
import type {
    BattleSpeech,
    DecisionAgentManagerOptions,
    DecisionAgentSnapshot,
    DecisionPlayerAgent,
    DecisionReactionOutcome,
    DecisionReactionParams,
    DecisionTurnOutcome,
    DecisionTurnParams,
} from './types.js';

// 裁判可能挂起等待玩家，只有决策 Agent 自己占用的时间计入预算。
function turnTimer(budget: number, signal: AbortSignal, onTimeout: () => void) {
    let remaining = budget;
    let started = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
        pauseTimeout() {
            if (timer === undefined) return;
            clearTimeout(timer);
            timer = undefined;
            remaining -= performance.now() - started;
        },
        resumeTimeout() {
            if (signal.aborted || timer !== undefined) return;
            started = performance.now();
            timer = setTimeout(onTimeout, Math.max(0, remaining));
        },
    };
}

export class DecisionAgentInstance {
    private agent?: DecisionPlayerAgent;
    private lastSeenNarrationIndex = 0;
    private lastNarrations: string[] = [];
    private lastSeenSpeechIndex = 0;
    private lastSeenSpeechId?: string;
    private controller?: AbortController;
    private pending?: Promise<unknown>;
    private disposed = false;

    constructor(readonly spec: DecisionAgentSpec, private readonly options: DecisionAgentManagerOptions) {}

    get busy(): boolean { return Boolean(this.pending); }

    private initialize(tools: AgentTool[]) {
        const { encounter, buildSystemPrompt, agentFactory, onAgentCreated } = this.options;
        const prompt = buildSystemPrompt?.(encounter, this.spec) ??
            [decisionAgentFallbackPrompt, formatDecisionAgentProfileBlock(this.spec, encounter.world.units)].join('\n');
        const agent = agentFactory(prompt, tools, this.spec);
        agent.toolExecution = 'sequential';
        this.agent = agent;
        onAgentCreated?.(agent, this.spec);
        return agent;
    }

    async playTurn(params: DecisionTurnParams): Promise<DecisionTurnOutcome> {
        if (this.disposed || this.pending) throw new Error('决策 AI 已释放或正在行动');
        const controller = new AbortController();
        this.controller = controller;
        const cancel = () => this.abort();
        params.signal?.addEventListener('abort', cancel, { once: true });
        if (params.signal?.aborted) cancel();
        try {
            const run = Promise.resolve().then(() => this.runTurn(params, controller.signal));
            this.pending = run;
            return await run;
        } finally {
            params.signal?.removeEventListener('abort', cancel);
            this.pending = undefined;
            this.controller = undefined;
        }
    }

    async react(params: DecisionReactionParams): Promise<DecisionReactionOutcome> {
        if (this.disposed || this.pending) throw new Error('决策 AI 已释放或正在行动');
        const controller = new AbortController();
        this.controller = controller;
        const cancel = () => this.abort();
        params.signal?.addEventListener('abort', cancel, { once: true });
        if (params.signal?.aborted) cancel();
        try {
            const run = Promise.resolve().then(() => this.runReaction(params, controller.signal));
            this.pending = run;
            return await run;
        } finally {
            params.signal?.removeEventListener('abort', cancel);
            this.pending = undefined;
            this.controller = undefined;
        }
    }

    private async runReaction(params: DecisionReactionParams, external: AbortSignal): Promise<DecisionReactionOutcome> {
        external.throwIfAborted();
        const { encounter, reactionTimeoutMs = 1_200_000 } = this.options;
        const world = encounter.world;
        const targetUnits = params.targetUnitIds
            .filter(id => this.spec.unitIds.includes(id))
            .map(id => findUnit(world, id))
            .filter(unit => (unit.resources.HP?.current ?? 0) > 0);
        if (!targetUnits.length) {
            throw new Error('该决策 AI 编组没有可回应的存活单位');
        }
        const targetUnitIds = targetUnits.map(unit => unit.id);
        const speeches: BattleSpeech[] = [];
        let recordedAttitude: string | undefined;
        const lifetime = new AbortController();
        const signal = AbortSignal.any([external, lifetime.signal]);
        const outcome: DecisionReactionOutcome = {
            agentId: this.spec.id,
            agentName: this.spec.name,
            unitIds: targetUnitIds,
            speeches,
            timedOut: false,
        };
        const timer = turnTimer(reactionTimeoutMs, signal, () => {
            outcome.timedOut = true;
            lifetime.abort();
            this.agent?.abort();
        });
        const maxSpeeches = Math.min(2, targetUnitIds.length);
        const tools = createDecisionReactionTools(world, this.spec, {
            signal,
            targetUnitIds,
            maxSpeeches,
            onSpeech: (speech, attitude) => {
                speeches.push(speech);
                if (attitude) recordedAttitude = attitude;
                this.options.onSpeech?.(speech);
            },
        });
        const isFirstContact = !this.agent;
        const agent = this.agent ?? this.initialize(tools);
        agent.state.tools = tools;
        const prompt = buildDecisionReactionPrompt({
            round: world.battleState.round,
            targetUnits,
            event: params.event,
            isFirstContact,
            ...this.readRecentHistory(params),
        });
        const previousCount = agent.state.messages?.length ?? 0;
        const previousFinish = agent.finishTurn;
        agent.finishTurn = (turn, turnSignal) => {
            if (signal.aborted || speeches.length >= maxSpeeches) return { action: 'end' };
            return previousFinish?.(turn, turnSignal);
        };
        try {
            external.throwIfAborted();
            timer.resumeTimeout();
            await agent.prompt(prompt);
            if (agent.state.errorMessage) outcome.error = agent.state.errorMessage;
        } catch (error) {
            outcome.error = error instanceof Error ? error.message : String(error);
        } finally {
            timer.pauseTimeout();
            lifetime.abort();
            agent.finishTurn = previousFinish;
            // 同步包含本次自己刚发出的台词，避免下回合误将其当成他人新增台词。
            if (speeches.length > 0) {
                this.lastSeenSpeechIndex = params.allSpeeches.length;
                this.lastSeenSpeechId = params.allSpeeches.at(-1)?.id ?? speeches.at(-1)?.id;
            }
        }
        external.throwIfAborted();
        if (recordedAttitude) {
            outcome.attitude = recordedAttitude;
        } else {
            const messages = agent.state.messages;
            const last = messages && messages.length > previousCount ? messages.at(-1) : undefined;
            const reply = last ? finalReplyText({ type: 'message_end', message: last as never }) : undefined;
            if (reply) outcome.attitude = reply.slice(0, 160);
        }
        return outcome;
    }

    private async runTurn(params: DecisionTurnParams, external: AbortSignal): Promise<DecisionTurnOutcome> {
        external.throwIfAborted();
        const { encounter, turnTimeoutMs = 1_200_000 } = this.options;
        const world = encounter.world;
        const flow = new BattleFlow(world);
        const unit = findUnit(world, params.unitId);
        const round = world.battleState.round;
        const stillActing = () => world.battleState.phase === 'acting' && flow.currentUnitId === unit.id && world.battleState.round === round;
        if (!stillActing() || !this.spec.unitIds.includes(unit.id) || (unit.resources.HP?.current ?? 0) <= 0) {
            throw new Error('不是该决策 AI 管辖单位的行动回合');
        }

        const lifetime = new AbortController();
        const signal = AbortSignal.any([external, lifetime.signal]);
        const outcome: DecisionTurnOutcome = { timedOut: false, fallbackEnded: false };
        const timer = turnTimer(turnTimeoutMs, signal, () => {
            outcome.timedOut = true;
            lifetime.abort();
            this.agent?.abort();
        });
        const hooks: DecisionToolHooks = {
            executeCommand: params.executeCommand, signal, ...timer, onSpeech: this.options.onSpeech,
            maxCommandsPerTurn: this.options.maxCommandsPerTurn ?? 4, commands: 0,
            maxSpeechesPerTurn: this.options.maxSpeechesPerTurn ?? 3,
            maxConsecutiveCommandErrors: this.options.maxConsecutiveCommandErrors ?? 2, consecutiveErrors: 0,
        };
        const tools = createDecisionAgentTools(world, this.spec, hooks);
        const isFirstTurn = !this.agent;
        const agent = this.agent ?? this.initialize(tools);
        agent.state.tools = tools;
        const prompt = buildDecisionTurnPrompt({ activeUnit: unit, round, isFirstTurn, ...this.readRecentHistory(params) });
        const previousFinish = agent.finishTurn;
        agent.finishTurn = (turn, turnSignal) => {
            if (!stillActing() || signal.aborted || hooks.commands >= hooks.maxCommandsPerTurn ||
                hooks.consecutiveErrors >= hooks.maxConsecutiveCommandErrors) return { action: 'end' };
            return previousFinish?.(turn, turnSignal);
        };
        try {
            external.throwIfAborted();
            timer.resumeTimeout();
            await agent.prompt(prompt);
            if (agent.state.errorMessage) outcome.error = agent.state.errorMessage;
        } catch (error) {
            outcome.error = error instanceof Error ? error.message : String(error);
        } finally {
            timer.pauseTimeout();
            lifetime.abort();
            agent.finishTurn = previousFinish;
        }
        external.throwIfAborted();
        if (stillActing()) {
            const result = await params.executeCommand(`${unit.name}（${unit.id}）结束回合。`, this.spec.unitIds, external);
            external.throwIfAborted();
            if (!result.ok || stillActing()) throw new Error(result.error ?? '裁判未能结束决策单位回合');
            outcome.fallbackEnded = true;
        }
        return outcome;
    }

    private readRecentHistory(params: Pick<DecisionTurnParams, 'allNarrations' | 'allSpeeches'>) {
        // 台词列表可按容量裁剪。长度相同也可能已经换了一批公开台词。
        let speechStart = this.lastSeenSpeechIndex;
        if (this.lastSeenSpeechId && params.allSpeeches[speechStart - 1]?.id !== this.lastSeenSpeechId) {
            speechStart = params.allSpeeches.findIndex(s => s.id === this.lastSeenSpeechId) + 1;
        }
        // 战报只有文本。对齐上次已读的末尾片段，以兼容 Web 层从列表头部淘汰旧战报。
        let narrationStart = Math.min(this.lastSeenNarrationIndex, params.allNarrations.length);
        while (narrationStart > 0) {
            const length = Math.min(narrationStart, this.lastNarrations.length);
            if (this.lastNarrations.slice(-length).every((text, i) =>
                text === params.allNarrations[narrationStart - length + i])) break;
            narrationStart--;
        }
        const recentNarrations = params.allNarrations.slice(narrationStart);
        const recentSpeeches = params.allSpeeches.slice(speechStart);
        this.lastNarrations = params.allNarrations.slice(-20);
        this.lastSeenNarrationIndex = params.allNarrations.length;
        this.lastSeenSpeechIndex = params.allSpeeches.length;
        this.lastSeenSpeechId = params.allSpeeches.at(-1)?.id;
        return { recentNarrations, recentSpeeches };
    }

    captureState(): DecisionAgentSnapshot {
        return { initialized: Boolean(this.agent), messages: this.agent?.state.messages?.slice() ?? [],
            lastNarrations: this.lastNarrations.slice(), lastSeenNarrationIndex: this.lastSeenNarrationIndex, lastSeenSpeechIndex: this.lastSeenSpeechIndex,
            lastSeenSpeechId: this.lastSeenSpeechId };
    }

    restoreState(snapshot: DecisionAgentSnapshot): void {
        if (this.pending) throw new Error('须先等待决策 AI 空闲再回档');
        this.agent?.clearAllQueues?.();
        if (snapshot.initialized) {
            const agent = this.agent ?? this.initialize([]);
            agent.state.messages = snapshot.messages.slice();
        } else {
            this.agent = undefined;
        }
        this.lastNarrations = snapshot.lastNarrations.slice();
        this.lastSeenNarrationIndex = snapshot.lastSeenNarrationIndex;
        this.lastSeenSpeechIndex = snapshot.lastSeenSpeechIndex;
        this.lastSeenSpeechId = snapshot.lastSeenSpeechId;
    }

    abort(): void {
        this.controller?.abort();
        this.agent?.abort();
    }

    async abortAndWaitIdle(): Promise<void> {
        this.abort();
        await Promise.all([this.pending?.catch(() => {}), this.agent?.waitForIdle?.()]);
    }

    dispose(): void {
        this.disposed = true;
        this.abort();
        this.agent?.clearAllQueues?.();
        this.agent = undefined;
    }
}
