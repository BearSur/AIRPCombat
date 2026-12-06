import { appendFileSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { AiCallRecord, AiStats } from './aiMetrics.js';

export interface AiRequestInfo {
    provider: string;
    model: string;
    messageCount: number;
    // 历史消息 JSON 的 UTF-8 字节数，不是 token 估算。
    contextBytes: number;
    thinkingLevel?: string;
}

export type AiLogContext = Record<string, string | number | boolean | null>;

// 每场会话独立写入 JSONL，逐条落盘，不依赖正常退出才保存。
export class AiCallLog {
    readonly path: string;
    readonly sessionId = randomUUID();
    private readonly fd: number;
    private readonly context: () => AiLogContext;
    private sequence = 0;
    private closed = false;
    private writeFailed = false;
    private eventSequence = 0;
    private taskSequence = 0;
    // issue_command 内会嵌套一次裁判任务，结束后恢复外层工具的日志归属。
    private readonly tasks: { id: number; callId?: number }[] = [];
    private get taskId() { return this.tasks.at(-1)?.id ?? this.taskSequence; }
    private currentCallId?: number;
    private pendingInputId?: number;
    private readonly messages = new Map<string, number>();
    private transcript: string[] = [];
    private readonly secrets: string[];

    // 默认写入仓库根 logs；创建失败直接报错，避免在没有日志时开始付费调用。
    constructor(directory = fileURLToPath(new URL('../../../../../logs', import.meta.url)), context: () => AiLogContext = () => ({}), secrets: readonly string[] = []) {
        this.context = context;
        this.secrets = [...new Set([...secrets, ...Object.entries(process.env)
            .filter(([key]) => /(?:API_?KEY|TOKEN|SECRET|PASSWORD)$/i.test(key))
            .map(([, value]) => value ?? '')])].filter(value => value.length >= 8).sort((a, b) => b.length - a.length);
        mkdirSync(directory, { recursive: true });
        this.path = resolve(join(directory, `ai-${new Date().toISOString().replaceAll(':', '-')}-${this.sessionId}.jsonl`));
        this.fd = openSync(this.path, 'wx', 0o600);
        this.write('session_start', { schemaVersion: 2 });
        if (this.writeFailed) {
            this.closed = true;
            closeSync(this.fd);
            throw new Error('无法写入会话日志：' + this.path);
        }
    }

    // 同步追加一整行，写入时间不计入模型调用耗时；磁盘错误不改变游戏状态。
    private write(eventType: string, fields: Record<string, unknown>): number | undefined {
        if (this.closed || this.writeFailed) return;
        try {
            const eventId = ++this.eventSequence;
            appendFileSync(this.fd, this.serialize({ ...fields, type: eventType, eventId, sessionId: this.sessionId, timestamp: new Date().toISOString() }) + '\n', 'utf8');
            return eventId;
        } catch {
            this.writeFailed = true;
            console.error(`日志写入失败，后续记录无法保存：${this.path}`);
        }
    }

    // 保留正文，脱敏已知密钥、鉴权字段及 Bearer 凭据；不修改实际请求对象。
    private serialize(value: unknown): string {
        return JSON.stringify(value, (key, item: unknown) => {
            if (/^(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|secret)$/i.test(key)) return '[REDACTED]';
            if (typeof item !== 'string') return item;
            let text = item;
            for (const secret of this.secrets) text = text.replaceAll(secret, '[REDACTED]');
            return text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
        });
    }

    private saveMessage(message: Message): { hash: string; messageId: number } {
        const messageJson = this.serialize(message);
        const hash = createHash('sha256').update(messageJson).digest('hex');
        let messageId = this.messages.get(hash);
        if (messageId === undefined) {
            messageId = this.messages.size + 1;
            this.messages.set(hash, messageId);
            this.write('message', { messageId, message: JSON.parse(messageJson) });
        }
        return { hash, messageId };
    }

    // 保存实际模型输入的增量；历史被替换时显式记录截断位置以便重建。
    private syncTranscript(messages: readonly Message[]): void {
        const savedMessageRefs = messages.map(message => this.saveMessage(message));
        let commonPrefixLength = 0;
        while (commonPrefixLength < this.transcript.length && commonPrefixLength < savedMessageRefs.length && this.transcript[commonPrefixLength] === savedMessageRefs[commonPrefixLength]!.hash) commonPrefixLength += 1;
        if (commonPrefixLength < this.transcript.length) this.write('transcript_truncate', { callId: this.currentCallId, fromIndex: commonPrefixLength });
        for (let index = commonPrefixLength; index < savedMessageRefs.length; index += 1) {
            this.write('transcript_append', { callId: this.currentCallId, index, messageId: savedMessageRefs[index]!.messageId });
        }
        this.transcript = savedMessageRefs.map(messageRef => messageRef.hash);
    }

    // 保存玩家原始输入，包括不会调用模型的本地命令。
    recordPlayerInput(text: string): void {
        const inputEventId = this.write('player_input', { text, battle: this.context() });
        if (!text.startsWith('/') || text === '/continue') this.pendingInputId = inputEventId;
    }

    // 订阅真实执行事件，区分实际运行与校验失败或被前置检查拦截的工具。
    recordAgentEvent(event: AgentEvent): void {
        if (event.type === 'agent_start') {
            this.tasks.push({ id: ++this.taskSequence });
            this.currentCallId = undefined;
            this.write('task_start', { taskId: this.taskId, inputEventId: this.pendingInputId, battle: this.context() });
            this.pendingInputId = undefined;
        } else if (event.type === 'agent_end') {
            this.write('task_end', { taskId: this.taskId, battle: this.context() });
            this.tasks.pop();
            this.currentCallId = this.tasks.at(-1)?.callId;
        } else if (event.type === 'tool_execution_start') {
            this.write('tool_call', { taskId: this.taskId, callId: this.currentCallId, toolCallId: event.toolCallId, toolName: event.toolName, args: event.args, battle: this.context() });
        } else if (event.type === 'tool_execution_end') {
            this.write('tool_result', {
                taskId: this.taskId, callId: this.currentCallId, toolCallId: event.toolCallId, toolName: event.toolName,
                executed: event.durationMs !== undefined, isError: event.isError, durationMs: event.durationMs,
                result: event.result, battle: this.context(),
            });
        } else if (event.type === 'tool_execution_update') {
            this.write('tool_progress', { taskId: this.taskId, callId: this.currentCallId, toolCallId: event.toolCallId, partialResult: event.partialResult });
        }
    }

    startCall(info?: AiRequestInfo, messages?: readonly Message[]): number {
        const callId = ++this.sequence;
        this.currentCallId = callId;
        const task = this.tasks.at(-1);
        if (task) task.callId = callId;
        if (messages) this.syncTranscript(messages);
        this.write('model_call_start', { taskId: this.taskId, callId, ...info, transcriptLength: messages?.length, battle: this.context() });
        return callId;
    }

    finishCall(callId: number, record: AiCallRecord, message?: AssistantMessage, error?: unknown): void {
        if (message) this.write('model_response', { taskId: this.taskId, callId, messageId: this.saveMessage(message).messageId });
        this.write('model_call_end', {
            taskId: this.taskId, callId, ...record,
            outputTokensPerSecond: record.durationMs > 0 ? record.outputTokens / (record.durationMs / 1000) : 0,
            stopReason: message?.stopReason ?? 'exception',
            responseId: message?.responseId,
            toolNames: message?.content.flatMap(block => block.type === 'toolCall' ? [block.name] : []) ?? [],
            error: error instanceof Error ? { name: error.name, message: error.message } : error === undefined ? undefined : String(error),
        });
    }

    // 正常退出时补充累计汇总并关闭文件；重复调用不会重复写入。
    close(stats: AiStats): void {
        if (this.closed) return;
        this.write('session_end', { stats, battle: this.context() });
        this.closed = true;
        closeSync(this.fd);
    }
}
