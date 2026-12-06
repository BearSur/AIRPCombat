import type { AssistantBattleStatus, AssistantRollbackSummary } from './types.js';

export function rollbackNotice(summary: AssistantRollbackSummary): string {
    return `【时溯回档】玩家已回档至第 ${summary.round} 轮（${summary.title}）。回档前关于后续走势的结论已失效，请按当前真实战局重新核对。`;
}

// 战报没有稳定 ID。保留最近一段已读文本，在宿主淘汰表头后重新对齐。
export function narrationCursor(lines: readonly string[]) {
    return { length: lines.length, tail: lines.slice(-20) };
}

export function newNarrations(lines: readonly string[], cursor: ReturnType<typeof narrationCursor>) {
    let end = Math.min(lines.length, cursor.length);
    while (end > 0) {
        const count = Math.min(end, cursor.tail.length);
        if (cursor.tail.slice(-count).every((line, i) => line === lines[end - count + i])) break;
        end--;
    }
    return lines.slice(Math.max(end, lines.length - 20));
}

function clipped(line: string) {
    return line.length > 600 ? line.slice(0, 599) + '…' : line;
}

export function buildAssistantTurnPrompt(status: AssistantBattleStatus, cursor: ReturnType<typeof narrationCursor>,
    lastSpeechId: string | undefined, notice: string | undefined, text: string): string {
    const speechStart = lastSpeechId === undefined ? 0 : status.speeches.findIndex(s => s.id === lastSpeechId) + 1;
    return [
        notice,
        `round=${status.round} phase=${status.phase} currentUnitId=${status.currentUnitId} needsPlayerInput=${status.needsPlayerInput} battleBusy=${status.busy}`,
        status.busy && '战局仍在结算中，以下为当前瞬间状态，仅可只读分析不可下达写指令。',
        '新增战报', ...newNarrations(status.narration, cursor).map(clipped),
        '公开台词', ...status.speeches.slice(Math.max(speechStart, status.speeches.length - 12))
            .map(s => clipped(`第${s.round}轮 ${s.unitName}（${s.unitId}）：${s.text}`)),
        '玩家消息', text,
    ].filter(Boolean).join('\n');
}
