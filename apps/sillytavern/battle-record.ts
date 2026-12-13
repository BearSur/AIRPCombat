import type { BattleRecordAppendixInput } from '../server/src/Battle/dynamicEntities/types.js';

export const RECORD_HEADER = '【AIRPCombat 战斗已结算】';

export interface BattleRecordParticipant {
    id: string;
    name: string;
    teamId: string;
}

export interface BattleRecordResource {
    current: number;
    max: number;
}

export interface BattleRecordBuff {
    name: string;
    remainingRounds?: number | null;
    category?: string;
}

export interface BattleRecordItem {
    name: string;
    count: number;
}

export interface BattleRecordUnit extends BattleRecordParticipant {
    resources: Readonly<Record<string, BattleRecordResource>>;
    buffs?: readonly BattleRecordBuff[];
    items?: readonly BattleRecordItem[];
}

export interface BattleLogEntry {
    round: number;
    text: string;
}

export interface BattleRecordInput {
    onFormatBattleRecord?: (record: BattleRecordAppendixInput) => void;
    title: string;
    playerUnitIds: readonly string[];
    openingUnits: readonly BattleRecordParticipant[];
    finalUnits: readonly BattleRecordUnit[];
    logs: readonly BattleLogEntry[];
    speeches?: readonly {
        round: number;
        unitId: string;
        unitName?: string;
        text: string;
        tone?: string;
    }[];
    endReason: string | null | undefined;
}

const TURN_RESOURCE_KEYS = new Set(['ACTION', 'BONUS_ACTION', 'REACTION', 'MOVE', 'MOVEMENT']);

const FRIENDLY_TEAM_LABELS: Readonly<Record<string, string>> = {
    player: '己方',
    players: '己方',
    ally: '己方',
    allies: '己方',
    party: '己方',
    enemy: '敌方',
    enemies: '敌方',
    foe: '敌方',
    foes: '敌方',
    neutral: '中立',
};

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceUnitReferences(rawText: string, unitNamesById: ReadonlyMap<string, string>): string {
    const normalized = rawText.replace(/\r\n?/g, '\n').trim();
    if (!normalized || unitNamesById.size === 0) return normalized;
    const sortedUnitIds = [...unitNamesById.keys()].sort((left, right) => right.length - left.length);
    const idPattern = sortedUnitIds.map(escapeRegExp).join('|');
    const referencePattern = new RegExp(`\\[\\[([^\\]]+)\\]\\]|(?<![A-Za-z0-9_])(${idPattern})(?![A-Za-z0-9_])`, 'g');
    const replaced = normalized.replace(referencePattern, (matched, bracketId: string | undefined, bareId: string | undefined) => {
        const unitId = bracketId ?? bareId;
        return unitId ? (unitNamesById.get(unitId) ?? matched) : matched;
    });
    return replaced.replace(/(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '');
}

function resolveTeamLabel(teamId: string, hasPlayerUnit: boolean): string {
    const trimmed = teamId.trim();
    if (!trimmed) return hasPlayerUnit ? '己方' : '其他';
    return FRIENDLY_TEAM_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

function formatParticipantsLine(
    openingUnits: readonly BattleRecordParticipant[],
    finalUnits: readonly BattleRecordUnit[],
    playerUnitIds: readonly string[],
): string | undefined {
    const seenIds = new Set<string>();
    const allUnits: BattleRecordParticipant[] = [];
    for (const unit of [...openingUnits, ...finalUnits]) {
        if (seenIds.has(unit.id)) continue;
        seenIds.add(unit.id);
        allUnits.push(unit);
    }
    if (allUnits.length === 0) return undefined;

    const playerSet = new Set(playerUnitIds);
    const teamGroups = new Map<string, { names: string[]; hasPlayerUnit: boolean }>();
    for (const unit of allUnits) {
        const key = unit.teamId.trim().toLowerCase() || (playerSet.has(unit.id) ? '__player__' : '__other__');
        const existing = teamGroups.get(key);
        if (existing) {
            existing.names.push(unit.name);
            if (playerSet.has(unit.id)) existing.hasPlayerUnit = true;
        } else {
            teamGroups.set(key, {
                names: [unit.name],
                hasPlayerUnit: playerSet.has(unit.id),
            });
        }
    }

    const orderedGroups = [...teamGroups.entries()].sort(([, left], [, right]) => Number(right.hasPlayerUnit) - Number(left.hasPlayerUnit));
    const segments = orderedGroups.map(([key, group]) => {
        const rawTeamId = key === '__player__' || key === '__other__'
            ? ''
            : (allUnits.find(unit => unit.teamId.trim().toLowerCase() === key)?.teamId ?? '');
        const label = resolveTeamLabel(rawTeamId, group.hasPlayerUnit);
        return `${label}（${group.names.join('、')}）`;
    });

    const separator = segments.length === 2 ? ' vs ' : ' / ';
    return `参战方：${segments.join(separator)}`;
}

function formatLogsSection(
    logs: readonly BattleLogEntry[],
    unitNamesById: ReadonlyMap<string, string>,
): string | undefined {
    const roundBuckets: Array<{ round: number; lines: string[] }> = [];
    for (const entry of logs) {
        const cleaned = replaceUnitReferences(entry.text, unitNamesById)
            .replace(/\s*\n+\s*/g, ' ')
            .trim();
        if (!cleaned) continue;
        const round = Number.isInteger(entry.round) && entry.round > 0 ? entry.round : 0;
        const previousBucket = roundBuckets.at(-1);
        if (previousBucket && previousBucket.round === round) {
            previousBucket.lines.push(cleaned);
        } else {
            roundBuckets.push({ round, lines: [cleaned] });
        }
    }
    if (roundBuckets.length === 0) return undefined;

    const outputLines = ['战斗经过：'];
    const hasNumberedRounds = roundBuckets.some(bucket => bucket.round > 0);
    for (const bucket of roundBuckets) {
        if (hasNumberedRounds) {
            outputLines.push(bucket.round > 0 ? `第 ${bucket.round} 回合：` : '开战：');
        }
        for (const line of bucket.lines) {
            outputLines.push(`- ${line}`);
        }
    }
    return outputLines.join('\n');
}

function formatSpeechesSection(
    speeches: BattleRecordInput['speeches'],
    unitNamesById: ReadonlyMap<string, string>,
): string | undefined {
    if (!speeches?.length) return undefined;
    const ordered = [...speeches].sort((a, b) => a.round - b.round);
    const formatSpeech = (speech: typeof ordered[number]) => {
        const speaker = speech.unitName ?? unitNamesById.get(speech.unitId) ?? speech.unitId;
        return `- 第 ${speech.round} 轮｜${speaker}：「${replaceUnitReferences(speech.text, unitNamesById)}」`;
    };
    const lines = ordered.length <= 12 ? ordered.map(formatSpeech) : [
        ...ordered.slice(0, 6).map(formatSpeech),
        `（省略 ${ordered.length - 12} 条发言）`,
        ...ordered.slice(-6).map(formatSpeech),
    ];
    return ['【战中关键发言】', ...lines].join('\n');
}

function injuryLabel(currentHp: number, maxHp: number): string {
    if (maxHp <= 0 || currentHp >= maxHp) return '完好';
    const ratio = currentHp / maxHp;
    if (ratio >= 0.7) return '轻伤';
    if (ratio >= 0.35) return '中伤';
    return '重伤';
}

function activeBuffLabels(buffs: readonly BattleRecordBuff[] | undefined): string[] {
    if (!buffs || buffs.length === 0) return [];
    const seen = new Set<string>();
    const labels: string[] = [];
    for (const buff of buffs) {
        const name = buff.name.trim();
        if (!name || buff.remainingRounds === 0 || buff.category === 'passive' || seen.has(name)) continue;
        seen.add(name);
        const rounds = typeof buff.remainingRounds === 'number' && buff.remainingRounds > 0
            ? `（剩余${buff.remainingRounds}轮）`
            : '';
        labels.push(`${name}${rounds}`);
    }
    return labels;
}

function collectUnitStatusDetails(unit: BattleRecordUnit, includeHp: boolean): string[] {
    const details: string[] = [];
    const hp = unit.resources.HP;
    if (includeHp && hp) {
        details.push(`HP ${hp.current}/${hp.max}`);
    }
    for (const [resourceKey, resource] of Object.entries(unit.resources)) {
        if (resourceKey === 'HP' || TURN_RESOURCE_KEYS.has(resourceKey.toUpperCase())) continue;
        if (resource.max <= 0 && resource.current === 0) continue;
        details.push(`${resourceKey} ${resource.current}/${resource.max}`);
    }

    const buffs = activeBuffLabels(unit.buffs);
    if (buffs.length > 0) {
        details.push(`状态：${buffs.join('、')}`);
    }

    const items = (unit.items ?? [])
        .map(item => ({ name: item.name.trim(), count: item.count }))
        .filter(item => item.name.length > 0);
    if (items.length > 0) {
        details.push(`物品：${items.map(item => `${item.name}×${item.count}`).join('、')}`);
    }

    return details;
}

function formatFinalStatusSection(finalUnits: readonly BattleRecordUnit[]): string | undefined {
    if (finalUnits.length === 0) return undefined;

    const statusLines: string[] = [];
    const fallenNames: string[] = [];

    for (const unit of finalUnits) {
        const hp = unit.resources.HP;
        if (hp && hp.current <= 0) {
            const fallenDetails = collectUnitStatusDetails(unit, false);
            if (fallenDetails.length > 0) {
                statusLines.push(`- ${unit.name}：已倒下（${fallenDetails.join('，')}）`);
            } else {
                fallenNames.push(unit.name);
            }
            continue;
        }

        const details = collectUnitStatusDetails(unit, true);
        const summary = hp ? injuryLabel(hp.current, hp.max) : '存活';
        const suffix = details.length > 0 ? `（${details.join('，')}）` : '';
        statusLines.push(`- ${unit.name}：${summary}${suffix}`);
    }

    if (fallenNames.length > 0) {
        statusLines.push(`- ${fallenNames.join('、')}：已倒下`);
    }

    return statusLines.length > 0 ? ['战后状态：', ...statusLines].join('\n') : undefined;
}

export function formatBattleRecord(input: BattleRecordInput): string {
    const unitNamesById = new Map<string, string>();
    for (const unit of input.openingUnits) {
        unitNamesById.set(unit.id, unit.name);
    }
    for (const unit of input.finalUnits) {
        unitNamesById.set(unit.id, unit.name);
    }

    const appendixLines: string[] = [];
    input.onFormatBattleRecord?.({ unitNames: unitNamesById, appendixLines });
    const title = input.title.trim();
    const header = title ? `${RECORD_HEADER}${title}` : RECORD_HEADER;
    const endReason = input.endReason?.trim()
        ? replaceUnitReferences(input.endReason, unitNamesById)
        : '战斗已结束';

    const sections = [
        header,
        '请沿用当前聊天的角色和文风，把下列战斗经过写成剧情并接回后续发展。以记录中的经过和最终状态为准。',
        formatParticipantsLine(input.openingUnits, input.finalUnits, input.playerUnitIds),
        formatLogsSection(input.logs, unitNamesById),
        formatSpeechesSection(input.speeches, unitNamesById),
        `战斗结果：${endReason}`,
        formatFinalStatusSection(input.finalUnits),
        replaceUnitReferences(appendixLines.join('\n'), unitNamesById),
    ].filter((section): section is string => Boolean(section));

    return sections.join('\n\n').replaceAll('{{', '｛｛');
}
