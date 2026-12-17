import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

type LogObject = Record<string, unknown>;

export function isObject(value: unknown): value is LogObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export interface LogSource {
    id: string;
    paths: string[];
    size: number;
}

/** 同一战斗的多次导出可能含不同进度，只折叠内容完全相同的文件。 */
export function listLogSources(directories: string[], minBytes = 0): LogSource[] {
    const sources = new Map<string, LogSource>();
    for (const dir of new Set(directories.map(d => resolve(d)))) {
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
            const path = join(dir, entry.name);
            const bytes = readFileSync(path);
            if (bytes.length < minBytes) continue;
            const id = logDigest(bytes);
            const previous = sources.get(id);
            if (previous) previous.paths.push(path);
            else sources.set(id, { id, paths: [path], size: bytes.length });
        }
    }
    return [...sources.values()];
}

function logDigest(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function parseText(value: string): unknown {
    try { return JSON.parse(value); } catch { return value; }
}

/** 服务端记录 AgentToolResult，酒馆导出的是 details。 */
function toolResult(raw: unknown): unknown {
    if (!isObject(raw) || !Array.isArray(raw.content)) return raw;
    const first = raw.content[0];
    if (raw.content.length === 1 && isObject(first) && typeof first.text === 'string') {
        const parsed = parseText(first.text);
        if (raw.details === undefined || (isObject(raw.details) && !Object.keys(raw.details).length)
            || JSON.stringify(parsed) === JSON.stringify(raw.details)) return parsed;
        return { content: parsed, details: raw.details };
    }
    return raw;
}

export interface LogEvent {
    line: number;
    type: string;
    role?: string;
    agentId?: string;
    modelCall?: number;
    round?: number;
    phase?: string;
    actor?: string;
    tool?: string;
    call?: string;
    error?: boolean;
    executed?: boolean;
    data: unknown;
}

function textBlocks(content: unknown): string[] {
    if (typeof content === 'string') return [content];
    if (!Array.isArray(content)) return [];
    return content.flatMap(block => isObject(block) && block.type === 'text' && typeof block.text === 'string'
        ? [block.text] : []);
}

/** 保留原始行号。未知事件与损坏行也进入索引，便于追查旧格式和中断的战斗。 */
export function* readLogEvents(path: string, expectedId?: string): Generator<LogEvent> {
    const bytes = readFileSync(path);
    if (expectedId && logDigest(bytes) !== expectedId) throw new Error(`扫描期间日志有更新，请重试：${path}`);
    const lines = bytes.toString('utf8').split('\n');
    for (const [index, raw] of lines.entries()) {
        if (!raw.trim()) continue;
        const e = parseText(raw.trim());
        const line = index + 1;
        if (!isObject(e) || typeof e.type !== 'string') {
            yield { line, type: 'malformed', data: raw };
            continue;
        }
        const battle = isObject(e.battle) ? e.battle : e;
        const event: LogEvent = {
            line, type: e.type,
            role: typeof e.agentRole === 'string' ? e.agentRole : undefined,
            agentId: typeof e.agentId === 'string' ? e.agentId : undefined,
            modelCall: typeof e.modelCallId === 'number' ? e.modelCallId : typeof e.callId === 'number' ? e.callId : undefined,
            round: typeof battle.round === 'number' ? battle.round : undefined,
            phase: typeof battle.phase === 'string' ? battle.phase : undefined,
            actor: typeof battle.currentUnitId === 'string' ? battle.currentUnitId : undefined,
            tool: typeof e.toolName === 'string' ? e.toolName : undefined,
            call: typeof e.toolCallId === 'string' ? e.toolCallId : undefined,
            data: e,
        };
        switch (e.type) {
            case 'task_start': case 'task_end': case 'model_call_start': case 'model_response':
            case 'transcript_append':
                continue;
            case 'message': case 'model_call_end': {
                const message = isObject(e.message) ? e.message : e;
                if (e.type === 'message' && message.role !== 'assistant' && message.role !== 'user') continue;
                const blocks = textBlocks(message.content);
                if (!blocks.length && !e.failed && !message.errorMessage) continue;
                event.type = message.role === 'user' ? 'user_message' : 'assistant';
                event.data = { text: blocks, error: message.errorMessage, failed: e.failed };
                break;
            }
            case 'player_input': event.data = e.text; break;
            case 'tool_call': event.data = e.args; break;
            case 'tool_result':
                event.data = toolResult(e.result);
                event.error = e.isError === true;
                event.executed = typeof e.executed === 'boolean' ? e.executed : undefined;
                break;
        }
        yield event;
    }
}
