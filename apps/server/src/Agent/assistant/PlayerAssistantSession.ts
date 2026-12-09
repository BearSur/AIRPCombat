import { finalReplyText } from '../../web/finalReplyText.js';
import { assistantFallbackPrompt } from '../prompts/assistantFallbackPrompt.js';
import { createAssistantTools } from './tools.js';
import { buildAssistantTurnPrompt, narrationCursor, rollbackNotice } from './turnPrompt.js';
import type { AssistantAgentLike, AssistantBattleStatus, AssistantChatMessage, AssistantChatResult,
    AssistantHost, AssistantRollbackSummary, AssistantSessionOptions } from './types.js';

export class PlayerAssistantSession {
    private history: AssistantChatMessage[] = [];
    private agent?: AssistantAgentLike;
    private pending?: Promise<AssistantChatResult>;
    private controller?: AbortController;
    private resetting = 0;
    private cursor = narrationCursor([]);
    private lastSpeechId?: string;
    private pendingRollbackNotice?: string;

    constructor(private readonly host: AssistantHost, private readonly options: AssistantSessionOptions = {}) {}

    get messages(): AssistantChatMessage[] { return this.history.slice(); }
    get busy(): boolean { return !!this.pending || this.resetting > 0; }

    private append(role: AssistantChatMessage['role'], text: string, round: number, usedGodMode?: boolean) {
        this.history.push({ id: crypto.randomUUID(), createdAt: Date.now(), role, text, round, usedGodMode });
        this.host.onMessagesChange?.(this.messages);
    }

    async chat(text: string): Promise<AssistantChatResult> {
        if (!text.trim()) throw new Error('玩家消息不能为空');
        if (this.busy) throw new Error('助手正在处理请求');
        const controller = new AbortController();
        this.controller = controller;
        try {
            this.pending = Promise.resolve().then(() => this.run(text, controller));
            return await this.pending;
        } finally {
            controller.abort();
            this.controller = undefined;
            this.pending = undefined;
        }
    }

    private align(status: AssistantBattleStatus) {
        this.cursor = narrationCursor(status.narration);
        this.lastSpeechId = status.speeches.at(-1)?.id;
    }

    private async run(playerText: string, controller: AbortController): Promise<AssistantChatResult> {
        const { signal } = controller;
        signal.throwIfAborted();
        const status = this.host.getBattleStatus();
        this.append('user', playerText, status.round);
        signal.throwIfAborted();
        let remaining = this.options.timeoutMs ?? 1_200_000;
        let started = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const turn = {
            playerText, signal, usedGodMode: false,
            pauseTimeout() {
                if (timer === undefined) return;
                clearTimeout(timer);
                timer = undefined;
                remaining -= performance.now() - started;
            },
            resumeTimeout: () => {
                if (signal.aborted || timer !== undefined) return;
                started = performance.now();
                timer = setTimeout(() => {
                    controller.abort(new Error('助手请求超时'));
                    this.agent?.abort();
                }, Math.max(0, remaining));
            },
        };
        const tools = createAssistantTools(this.host, turn, this.options);
        const agent = this.agent ??= this.host.createAgent(this.options.systemPrompt ?? assistantFallbackPrompt, tools);
        agent.toolExecution = 'sequential';
        agent.state.tools = tools;
        const prompt = buildAssistantTurnPrompt(status, this.cursor, this.lastSpeechId, this.pendingRollbackNotice, playerText);
        const previousCount = agent.state.messages.length;
        signal.throwIfAborted();
        this.align(status);
        this.pendingRollbackNotice = undefined;
        turn.resumeTimeout();
        try {
            await agent.prompt(prompt);
            signal.throwIfAborted();
            if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
            const last = agent.state.messages.at(-1);
            const text = agent.state.messages.length > previousCount && last && finalReplyText({ type: 'message_end', message: last });
            if (!text) throw new Error('助手未返回最终回复');
            this.append('assistant', text, this.host.getBattleStatus().round, turn.usedGodMode);
            return { text, usedGodMode: turn.usedGodMode };
        } finally {
            turn.pauseTimeout();
        }
    }

    async abortAndWaitIdle(): Promise<void> {
        if (!this.pending) return;
        this.controller?.abort();
        this.agent?.abort();
        await Promise.all([this.pending.catch(() => {}), this.agent?.waitForIdle?.()]);
    }

    async clear(): Promise<void> {
        this.resetting++;
        try {
            await this.abortAndWaitIdle();
            this.agent?.clearAllQueues?.();
            this.agent = undefined;
            this.pendingRollbackNotice = undefined;
            this.align(this.host.getBattleStatus());
            this.history = [];
            this.host.onMessagesChange?.(this.messages);
        } finally {
            this.resetting--;
        }
    }

    async notifyRollback(summary: AssistantRollbackSummary): Promise<void> {
        this.resetting++;
        try {
            await this.abortAndWaitIdle();
            this.pendingRollbackNotice = rollbackNotice(summary);
            this.align(this.host.getBattleStatus());
            this.append('system_notice', this.pendingRollbackNotice, summary.round);
        } finally {
            this.resetting--;
        }
    }
}
