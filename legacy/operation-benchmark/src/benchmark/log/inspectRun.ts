// 离线查看和重放已结束的 run，不需要密钥或在线服务。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScene } from '../fixtures/index.js';
import { runOperation } from '../executor/runOperation.js';
import { diffState, viewState } from '../stateView.js';
import type { Operation } from '../types.js';

// 找到运行目录。
export function findRun(root: string, runId: string): string {
    const direct = join(root, runId);
    if (existsSync(join(direct, 'manifest.json'))) return direct;
    const matches = readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name.includes(runId))
        .map(entry => entry.name);
    const found = matches[0];
    if (!found) throw new Error('找不到运行：' + runId);
    return join(root, found);
}

// 读取报告和失败事件，确认原始记录还在。
export function inspectRun(root: string, runId: string): { directory: string; report: Record<string, unknown>; failureEvent?: Record<string, unknown> } {
    const directory = findRun(root, runId);
    const report = JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8')) as Record<string, unknown>;
    const events = readFileSync(join(directory, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
        .map(line => JSON.parse(line) as Record<string, unknown>);
    const failure = report.failure as { eventId?: number } | undefined;
    const failureEvent = failure?.eventId === undefined ? undefined : events.find(event => event.eventId === failure.eventId);
    return { directory, report, failureEvent };
}

// 按日志里的已提交操作重放世界，并与当时的快照核对。
export function replayRun(root: string, runId: string): { committed: string[]; matched: boolean; diffs: ReturnType<typeof diffState> } {
    const directory = findRun(root, runId);
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')) as { sceneId: string };
    const scene = loadScene(manifest.sceneId);
    const world = scene.createWorld();
    const seen = new Set<string>();
    const events = readFileSync(join(directory, 'events.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
        .map(line => JSON.parse(line) as { type: string; id?: string; status?: string; state?: ReturnType<typeof viewState> });
    const committed: string[] = [];
    let diffs: ReturnType<typeof diffState> = [];
    for (const event of events) {
        if (event.type !== 'operation_committed' || !event.id) continue;
        const operation = scene.operations.find(item => item.id === event.id);
        if (!operation) throw new Error('日志中的操作不在场景里：' + event.id);
        const outcome = runOperation(world, operation as Operation, seen);
        if (outcome.status !== 'committed') throw new Error('重放未能提交：' + operation.id);
        committed.push(operation.id);
    }
    const snapshots = events.filter(event => event.type === 'state_snapshot' && event.state);
    const last = snapshots.at(-1);
    if (last?.state) diffs = diffState(viewState(world), last.state);
    return { committed, matched: diffs.length === 0, diffs };
}
