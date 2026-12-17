import { basename, resolve } from 'node:path';
import { isObject, listLogSources, readLogEvents } from './battleLogReader.js';
import type { LogEvent, LogSource } from './battleLogReader.js';
import { buildBenchmarkWorld } from './worldBuilder.js';
import { restoreMap, restoreLegacySurfaces } from './snapshotTerrain.js';
import type { LoggedMap, LoggedTerrain } from './snapshotTerrain.js';
import { mapCatalogEntries } from '../Battle/World/mapCatalogData.js';
import type { MapPropSeed, SurfaceSeed } from '../Battle/World/mapCatalogSchema.js';
import type { BattleSceneSeed, BenchmarkUnitSeed, BenchmarkSkillSeed, BenchmarkItemSeed, BenchmarkBuffSeed } from './types.js';

interface RawWorldStatePayload extends LoggedTerrain {
    battleState?: {
        phase?: BattleSceneSeed['battleState']['phase'];
        turnDiagonalSteps?: Record<string, number>;
        round?: number;
        turnOrder?: string[];
        turnIndex?: number | null;
    };
    battleMap?: LoggedMap;
    units?: Array<Record<string, unknown>>;
    surfaceEffects?: Array<Record<string, unknown>>;
    props?: Array<Record<string, unknown>>;
}

export interface MinedLogSummary {
    source: LogSource;
    battleId?: string;
    setupMapId?: string;
    snapshotLines: number[];
    malformedLines: number[];
    missingStateLines: number[];
    eventCount: number;
    filePath: string;
    fileName: string;
    fileSizeBytes: number;
    worldStateCount: number;
    matchedMapId: string | null;
    mapSize: string | null;
    unitCount: number;
    surfaceCount: number;
    propCount: number;
    previewMovePathCalls: number;
    queryAreaTargetsCalls: number;
    issueCommandCalls: number;
    executeOperationsCalls: number;
}

/** 按宽高与物件/地表名称重合度，将日志中的 get_world_state 匹配回 maps.json 中的正式地图 ID。 */
export function matchCatalogMapId(payload: RawWorldStatePayload): string | null {
    const map = payload.battleMap;
    if (!map) return null;
    const propNames = new Set((payload.props ?? []).map(p => String(p.name ?? '')));
    const surfaceNames = new Set((payload.surfaceEffects ?? []).map(s => String(s.name ?? '')));

    let bestId: string | null = null;
    let bestScore = -1;
    for (const entry of mapCatalogEntries) {
        if (entry.width !== map.width || entry.height !== map.height) continue;
        let score = 0;
        for (const prop of entry.props ?? []) {
            if (propNames.has(prop.name)) score += 3;
        }
        for (const surface of entry.surfaces ?? []) {
            if (surfaceNames.has(surface.name)) score += 2;
        }
        if (score > bestScore) {
            bestScore = score;
            bestId = entry.id;
        } else if (score === bestScore) {
            bestId = null;
        }
    }
    return bestId;
}

function snapshotOf(event: LogEvent): RawWorldStatePayload | undefined {
    if (event.type !== 'tool_result' || event.tool !== 'get_world_state' || event.error || event.executed === false) return;
    if (!isObject(event.data)) return;
    const data = isObject(event.data.content) ? event.data.content : event.data;
    if (!isObject(data.battleMap) || !Array.isArray(data.units) || !data.units.every(isObject)) return;
    for (const field of [data.props, data.surfaceEffects]) {
        if (field != null && (!Array.isArray(field) || !field.every(isObject))) return;
    }
    return data as RawWorldStatePayload;
}

export function mineBattleLogs(
    logDir: string | string[],
    options: { minBytes?: number; limit?: number; onTimeline?: (source: LogSource, events: LogEvent[]) => void } = {},
): MinedLogSummary[] {
    const sources = listLogSources(typeof logDir === 'string' ? [logDir] : logDir, options.minBytes);
    return sources.slice(0, options.limit).map(source => {
        const filePath = source.paths[0]!;
        const events = [...readLogEvents(filePath, source.id)];
        const callKey = (e: LogEvent) => `${e.modelCall ?? ''}/${e.call}`;
        const finished = new Set(events.filter(e => e.type === 'tool_result' && e.call).map(callKey));
        const timeline = events.filter(e => e.type !== 'tool_progress' || !e.call || !finished.has(callKey(e)));
        const summary: MinedLogSummary = {
            source, filePath, fileName: basename(filePath), fileSizeBytes: source.size,
            snapshotLines: [], malformedLines: [], missingStateLines: [], eventCount: timeline.length,
            worldStateCount: 0, matchedMapId: null, mapSize: null, unitCount: 0, surfaceCount: 0, propCount: 0,
            previewMovePathCalls: 0, queryAreaTargetsCalls: 0, issueCommandCalls: 0, executeOperationsCalls: 0,
        };
        for (const event of timeline) {
            const { data, line, type, tool } = event;
            if (type === 'malformed') summary.malformedLines.push(line);
            if (type === 'battle_start' && isObject(data) && typeof data.battleId === 'string') summary.battleId = data.battleId;
            if (type === 'tool_call') {
                if (tool === 'submit_encounter' && isObject(data) && typeof data.mapId === 'string') summary.setupMapId = data.mapId;
                if (tool === 'preview_move_path') summary.previewMovePathCalls++;
                if (tool === 'query_area_targets') summary.queryAreaTargetsCalls++;
                if (tool === 'issue_command') summary.issueCommandCalls++;
                if (tool === 'execute_operations') summary.executeOperationsCalls++;
            }
            if (type !== 'tool_result' || tool !== 'get_world_state') continue;
            const payload = snapshotOf(event);
            if (!payload?.battleMap) {
                summary.missingStateLines.push(line);
                continue;
            }
            summary.snapshotLines.push(line);
            summary.worldStateCount++;
            if (summary.worldStateCount !== 1) continue;
            summary.matchedMapId = matchCatalogMapId(payload);
            summary.mapSize = `${payload.battleMap.width}x${payload.battleMap.height}`;
            summary.unitCount = payload.units?.length ?? 0;
            summary.surfaceCount = payload.surfaceEffects?.length ?? 0;
            summary.propCount = payload.props?.length ?? 0;
        }
        options.onTimeline?.(source, timeline);
        return summary;
    });
}

/** index 与索引 snapshotLines 一致。无完整状态的酒馆日志仍可用于实战改编。 */
export function exportSceneSeedFromLog(logFilePath: string, snapshotIndex = 0, fillMapId?: string): BattleSceneSeed {
    let count = 0;
    let payload: RawWorldStatePayload | undefined;
    for (const event of readLogEvents(resolve(logFilePath))) {
        const state = snapshotOf(event);
        if (!state) continue;
        if (count === snapshotIndex) {
            payload = state;
            break;
        }
        count++;
    }
    if (!payload?.battleMap) {
        throw new Error(`找不到快照 #${snapshotIndex}（共 ${count} 个）。缺少完整状态时请依据开局配置和操作记录改编。`);
    }
    for (const unit of payload.units ?? []) {
        if (!isObject(unit.stats) || !isObject(unit.resources)) {
            throw new Error(`快照 #${snapshotIndex} 中 ${unit.id} 缺失属性或资源，可能是旧版日志或阵营视图。请改用完整快照或改编。`);
        }
    }
    const map = restoreMap(payload.battleMap, fillMapId);

    const surfaces: SurfaceSeed[] = (payload.surfaceEffects ?? []).map(raw => ({
        name: String(raw.name ?? '地表'),
        description: String(raw.description ?? ''),
        visual: (raw.visual as SurfaceSeed['visual']) ?? { color: '#e08b3b', opacity: 0.45 },
        cells: (raw.cells as SurfaceSeed['cells']) ?? [],
        ...(raw.badge !== undefined ? { badge: String(raw.badge) } : {}),
        ...(typeof raw.passable === 'boolean' ? { passable: raw.passable } : {}),
        ...(typeof raw.blocksLineOfSight === 'boolean' ? { blocksLineOfSight: raw.blocksLineOfSight } : {}),
        ...(typeof raw.extraMoveCost === 'number' ? { extraMoveCost: raw.extraMoveCost } : {}),
        ...(typeof raw.hazardLabel === 'string' && raw.hazardLabel ? { hazardLabel: raw.hazardLabel } : {}),
        ...(typeof raw.remainingRounds === 'number' ? { remainingRounds: raw.remainingRounds } : {}),
        ...(typeof raw.teamId === 'string' ? { teamId: raw.teamId } : {}),
        ...(typeof raw.sourceId === 'string' ? { sourceId: raw.sourceId } : {}),
        ...(isObject(raw.hiddenRules) ? { hiddenRules: raw.hiddenRules as Record<string, string> } : {}),
        ...(raw.effect && typeof raw.effect === 'object' ? { effect: raw.effect as Record<string, string> } : {}),
        ...(raw.specialRules && typeof raw.specialRules === 'object' ? { specialRules: raw.specialRules as Record<string, string> } : {}),
    }));

    surfaces.push(...restoreLegacySurfaces(payload));

    const props: MapPropSeed[] = (payload.props ?? []).map(raw => ({
        name: String(raw.name ?? '物件'),
        description: String(raw.description ?? ''),
        gridPosition: raw.gridPosition as MapPropSeed['gridPosition'],
        ...(typeof raw.category === 'string' ? { category: raw.category } : {}),
        ...(typeof raw.blocksMovement === 'boolean' ? { blocksMovement: raw.blocksMovement } : {}),
        ...(typeof raw.blocksLineOfSight === 'boolean' ? { blocksLineOfSight: raw.blocksLineOfSight } : {}),
        ...(typeof raw.pushable === 'boolean' ? { pushable: raw.pushable } : {}),
        ...(typeof raw.hazardLabel === 'string' && raw.hazardLabel ? { hazardLabel: raw.hazardLabel } : {}),
        ...(raw.hp && typeof raw.hp === 'object' ? { hp: raw.hp as MapPropSeed['hp'] } : {}),
        ...(raw.visual && typeof raw.visual === 'object' ? { visual: raw.visual as MapPropSeed['visual'] } : {}),
        ...(typeof raw.remainingRounds === 'number' ? { remainingRounds: raw.remainingRounds } : {}),
        ...(typeof raw.teamId === 'string' ? { teamId: raw.teamId } : {}),
        ...(typeof raw.sourceId === 'string' ? { sourceId: raw.sourceId } : {}),
        ...(isObject(raw.hiddenRules) ? { hiddenRules: raw.hiddenRules as Record<string, string> } : {}),
        ...(raw.effect && typeof raw.effect === 'object' ? { effect: raw.effect as Record<string, string> } : {}),
        ...(raw.specialRules && typeof raw.specialRules === 'object' ? { specialRules: raw.specialRules as Record<string, string> } : {}),
    }));

    const units: BenchmarkUnitSeed[] = (payload.units ?? []).map(raw => {
        const rawSkills = Array.isArray(raw.skills) ? raw.skills as Array<Record<string, unknown>> : [];
        const rawItems = Array.isArray(raw.items) ? raw.items.filter(isObject) : [];
        const rawBuffs = Array.isArray(raw.buffInstance) ? raw.buffInstance as Array<Record<string, unknown>> : [];
        const rawEquip = Array.isArray(raw.equipments) ? raw.equipments as Array<Record<string, unknown>> : [];
        return {
            id: String(raw.id),
            name: String(raw.name),
            teamId: String(raw.teamId ?? 'neutral'),
            ...(raw.controller === 'player' || raw.controller === 'agent' ? { controller: raw.controller } : {}),
            ...(typeof raw.level === 'number' ? { level: raw.level } : {}),
            gridPosition: raw.gridPosition as BenchmarkUnitSeed['gridPosition'],
            stats: raw.stats as BenchmarkUnitSeed['stats'],
            resources: raw.resources as BenchmarkUnitSeed['resources'],
            skills: rawSkills.map(s => ({
                id: String(s.id),
                name: String(s.name),
                type: typeof s.type === 'string' ? s.type : 'active',
                description: String(s.description ?? ''),
                target: typeof s.target === 'string' ? s.target : '目标',
                range: String(s.range ?? '1格'),
                cost: typeof s.cost === 'string' ? s.cost : '1 ACTION',
                kind: s.kind as BenchmarkSkillSeed['kind'],
                targeting: s.targeting as BenchmarkSkillSeed['targeting'],
                costSpec: s.costSpec as BenchmarkSkillSeed['costSpec'],
                cooldownRounds: typeof s.cooldownRounds === 'number' ? s.cooldownRounds : undefined,
                remainingCooldown: typeof s.remainingCooldown === 'number' ? s.remainingCooldown : undefined,
                maxUses: typeof s.maxUses === 'number' ? s.maxUses : undefined,
                remainingUses: typeof s.remainingUses === 'number' ? s.remainingUses : undefined,
                ...(s.effect && typeof s.effect === 'object' ? { effect: s.effect as Record<string, string> } : {}),
                ...(s.specialRules && typeof s.specialRules === 'object' ? { specialRules: s.specialRules as Record<string, string> } : {}),
            })),
            items: rawItems.map(item => ({
                id: String(item.id),
                name: String(item.name),
                count: typeof item.count === 'number' ? item.count : 1,
                description: String(item.description ?? ''),
                targeting: item.targeting as BenchmarkItemSeed['targeting'],
                effect: item.effect as BenchmarkItemSeed['effect'],
                specialRules: item.specialRules as BenchmarkItemSeed['specialRules'],
            })),
            equipments: rawEquip.map(e => ({
                id: String(e.id),
                name: String(e.name),
                type: String(e.type ?? 'weapon'),
                slot: String(e.slot ?? 'mainHand'),
                description: String(e.description ?? ''),
                isEquipped: typeof e.isEquipped === 'boolean' ? e.isEquipped : true,
                ...(e.effect && typeof e.effect === 'object' ? { effect: e.effect as Record<string, string> } : {}),
                ...(e.specialRules && typeof e.specialRules === 'object' ? { specialRules: e.specialRules as Record<string, string> } : {}),
            })),
            buffs: rawBuffs.map(b => ({
                id: String(b.id),
                name: String(b.name),
                description: String(b.description ?? ''),
                effect: b.effect as BenchmarkBuffSeed['effect'],
                specialRules: b.specialRules as BenchmarkBuffSeed['specialRules'],
                sourceId: typeof b.sourceId === 'string' ? b.sourceId : undefined,
                stacks: typeof b.stacks === 'number' ? b.stacks : undefined,
                maxStacks: typeof b.maxStacks === 'number' ? b.maxStacks : undefined,
                category: b.category as BenchmarkBuffSeed['category'],
                sourceType: b.sourceType as BenchmarkBuffSeed['sourceType'],
                remainingRounds: typeof b.remainingRounds === 'number' || b.remainingRounds === null ? b.remainingRounds : null,
            })),
        };
    });

    const turnDiagonalSteps: Record<string, number> = { ...payload.battleState?.turnDiagonalSteps };
    for (const raw of payload.units ?? []) {
        if (typeof raw.turnDiagonalSteps === 'number' && raw.turnDiagonalSteps > 0) {
            turnDiagonalSteps[String(raw.id)] = raw.turnDiagonalSteps;
        }
    }

    const seed: BattleSceneSeed = {
        map,
        surfaces,
        props,
        units,
        battleState: {
            phase: payload.battleState?.phase,
            round: payload.battleState?.round ?? 1,
            turnOrder: payload.battleState?.turnOrder ?? units.map(u => u.id),
            turnIndex: payload.battleState?.turnIndex === undefined ? 0 : payload.battleState.turnIndex,
            ...(Object.keys(turnDiagonalSteps).length > 0 ? { turnDiagonalSteps } : {}),
        },
    };
    buildBenchmarkWorld(seed);
    return seed;
}
