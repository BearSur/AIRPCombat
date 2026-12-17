import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LogEvent, LogSource } from './battleLogReader.js';
import { mineBattleLogs } from './logMiner.js';

function writeTimeline(root: string, source: LogSource, events: LogEvent[]): void {
    const id = source.id;
    const rows = events.map(event => {
        const row = JSON.stringify(event);
        if (row.length <= 4096) return row;
        const { data, ...header } = event;
        const detail = `details/${id}-L${event.line}.json`;
        writeFileSync(join(root, detail), JSON.stringify(data, null, 2) + '\n');
        return JSON.stringify({ ...header, detail });
    });
    writeFileSync(join(root, 'timelines', id + '.jsonl'), rows.length ? rows.join('\n') + '\n' : '');
}

function reviewStatus(path: string) {
    if (!existsSync(path)) return '待筛';
    const text = readFileSync(path, 'utf8').trim();
    return /^已完成\r?\n\s*\S/.test(text) ? '已完成' : '进行中';
}

/** 只刷新派生文件。笔记由出题 Agent 维护，源文件改变后旧笔记仍然保留。 */
export function prepareAuthoring(directories: string[], root: string) {
    for (const sub of ['timelines', 'details', 'reviews']) mkdirSync(join(root, sub), { recursive: true });
    const logs = mineBattleLogs(directories, { onTimeline: (source, events) => writeTimeline(root, source, events) });
    const index = logs.map(log => ({
        ...log,
        status: reviewStatus(join(root, 'reviews', log.source.id + '.md')),
    }));
    writeFileSync(join(root, 'index.json'), JSON.stringify(index, null, 2) + '\n');
    const queue = ['进度\t内容ID\t时间线行数\t快照原行号\t开局提议或推测地图\t战斗ID\t原文件'];
    for (const log of index) {
        queue.push([log.status, log.source.id, log.eventCount, log.snapshotLines.join(',') || '-',
            log.setupMapId ?? log.matchedMapId ?? '-', log.battleId ?? '-', JSON.stringify(log.fileName)].join('\t'));
    }
    writeFileSync(join(root, 'queue.tsv'), queue.join('\n') + '\n');
    return index;
}
