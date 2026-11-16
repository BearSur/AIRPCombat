import { appendFileSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AiCallRecord, AiStats } from './aiMetrics.js';

// 请求规模与模型身份，不保存请求正文或鉴权信息。
export interface AiRequestInfo {
    // 模型提供商标识。
    provider: string;
    // 请求的模型标识。
    model: string;
    // 请求携带的历史消息数量。
    messageCount: number;
    // 历史消息 JSON 的 UTF-8 字节数，不是 token 估算。
    contextBytes: number;
}

// 场景信息只允许简单数值或标识，便于定位调用所在阶段。
export type AiLogContext = Record<string, string | number | boolean | null>;

// 每场会话独立写入 JSONL，逐条落盘，不依赖正常退出才保存。
export class AiCallLog {
    // 本场日志的绝对路径。
    readonly path: string;
    // 本场唯一标识。
    readonly sessionId = randomUUID();
    // 保持打开的追加文件描述符。
    private readonly fd: number;
    // 提供当前回合与阶段等元信息。
    private readonly context: () => AiLogContext;
    // 本场模型调用序号。
    private sequence = 0;
    // 关闭后不再写入。
    private closed = false;
    // 首次写入失败后停止追加并只警告一次。
    private writeFailed = false;

    // 默认写入仓库根 logs；创建失败直接报错，避免在没有日志时开始付费调用。
    constructor(directory = fileURLToPath(new URL('../../../../logs', import.meta.url)), context: () => AiLogContext = () => ({})) {
        this.context = context;
        mkdirSync(directory, { recursive: true });
        this.path = resolve(join(directory, `ai-${new Date().toISOString().replaceAll(':', '-')}-${this.sessionId}.jsonl`));
        this.fd = openSync(this.path, 'wx', 0o600);
        this.write('session_start', { schemaVersion: 1 });
        if (this.writeFailed) {
            this.closed = true;
            closeSync(this.fd);
            throw new Error('无法写入会话日志：' + this.path);
        }
    }

    // 同步追加一整行，写入时间不计入模型调用耗时；磁盘错误不改变游戏状态。
    private write(type: string, fields: Record<string, unknown>): void {
        if (this.closed || this.writeFailed) return;
        try {
            appendFileSync(this.fd, JSON.stringify({ ...fields, type, sessionId: this.sessionId, timestamp: new Date().toISOString() }) + '\n', 'utf8');
        } catch {
            this.writeFailed = true;
            console.error(`日志写入失败，后续记录无法保存：${this.path}`);
        }
    }

    // 在请求开始前写下序号和请求规模，异常退出时也能看到未完成的调用。
    startCall(info?: AiRequestInfo): number {
        const callId = ++this.sequence;
        this.write('model_call_start', { callId, ...info, battle: this.context() });
        return callId;
    }

    // 请求结束后记录用量、耗时、停止原因和请求的工具名称，不写入回复正文。
    finishCall(callId: number, record: AiCallRecord, message?: AssistantMessage): void {
        this.write('model_call_end', {
            callId, ...record,
            outputTokensPerSecond: record.durationMs > 0 ? record.outputTokens / (record.durationMs / 1000) : 0,
            stopReason: message?.stopReason ?? 'exception',
            responseId: message?.responseId,
            toolNames: message?.content.flatMap(block => block.type === 'toolCall' ? [block.name] : []) ?? [],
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
