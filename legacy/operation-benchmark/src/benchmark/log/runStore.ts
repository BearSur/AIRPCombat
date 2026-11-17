// 在付费调用前创建可逐条追加的运行目录。
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// 一次运行的落盘目录。
export class RunStore {
    // 运行编号。
    readonly runId: string;
    // 目录。
    readonly directory: string;
    // 已写事件数。
    private events = 0;
    // 需要遮住的密钥。
    private readonly secrets: string[];

    // 创建目录并写入 manifest。失败时调用方不得发起模型请求。
    constructor(root: string, manifest: Record<string, unknown>, secrets: readonly string[] = []) {
        this.runId = typeof manifest.runId === 'string' ? manifest.runId : randomUUID();
        this.directory = join(root, this.runId);
        this.secrets = secrets.filter(secret => secret.length >= 8).sort((a, b) => b.length - a.length);
        mkdirSync(this.directory, { recursive: true });
        this.writeJson('manifest.json', { ...manifest, runId: this.runId });
    }

    // 追加一条事件，并返回事件序号。
    append(type: string, fields: Record<string, unknown>): number {
        const eventId = ++this.events;
        const line = this.redact(JSON.stringify({ eventId, type, at: new Date().toISOString(), ...fields }));
        appendFileSync(join(this.directory, 'events.jsonl'), line + '\n', 'utf8');
        return eventId;
    }

    // 覆盖写入一个 JSON 文件。
    writeJson(name: string, value: unknown): void {
        writeFileSync(join(this.directory, name), this.redact(JSON.stringify(value, null, 2)) + '\n', 'utf8');
    }

    // 写入可读文本。
    writeText(name: string, value: string): void {
        writeFileSync(join(this.directory, name), this.redact(value), 'utf8');
    }

    // 读取 JSONL 事件。
    readEvents(): Record<string, unknown>[] {
        const text = readFileSync(join(this.directory, 'events.jsonl'), 'utf8').trim();
        if (!text) return [];
        return text.split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
    }

    // 替换密钥和明显的鉴权头。
    private redact(value: string): string {
        let output = value;
        for (const secret of this.secrets) output = output.split(secret).join('[REDACTED]');
        return output.replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]');
    }
}

// 从环境变量收集可能的密钥，不把键名对应的值打印出来。
export function secretValues(): string[] {
    return Object.entries(process.env)
        .filter(([key, value]) => value && /(?:API_?KEY|TOKEN|SECRET|PASSWORD|AUTHORIZATION)$/i.test(key))
        .map(([, value]) => value ?? '');
}
