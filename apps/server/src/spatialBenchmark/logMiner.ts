import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { mapCatalogEntries } from '../Battle/World/mapCatalogData.js';
import type { MapPropSeed, SurfaceSeed } from '../Battle/World/mapCatalogSchema.js';
import type { BattleSceneSeed, BenchmarkUnitSeed } from './types.js';

interface RawWorldStatePayload {
    battleState?: {
        phase?: string;
        round?: number;
        turnOrder?: string[];
        turnIndex?: number | null;
    };
    battleMap?: {
        width: number;
        height: number;
        coversFullMap?: boolean;
        heightRegions?: Array<{ minX: number; maxX: number; minY: number; maxY: number; grid: string }>;
    };
    units?: Array<Record<string, unknown>>;
    surfaceEffects?: Array<Record<string, unknown>>;
    props?: Array<Record<string, unknown>>;
}

export interface MinedSpatialMoment {
    lineNumber: number;
    toolName: string;
    summary: string;
}

export interface MinedLogSummary {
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
    sampleMoments: MinedSpatialMoment[];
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
        }
    }
    return bestId;
}

function parseHeightRegions(
    regions: Array<{ minX: number; maxX: number; minY: number; maxY: number; grid: string }> | undefined,
): Array<{ x: number; y: number; height: number }> {
    const elevations: Array<{ x: number; y: number; height: number }> = [];
    for (const region of regions ?? []) {
        const lines = region.grid.split('\n').map(l => l.trim()).filter(Boolean);
        for (let rowIdx = 1; rowIdx < lines.length; rowIdx += 1) {
            const line = lines[rowIdx]!;
            const colon = line.indexOf(':');
            if (colon < 0) continue;
            const y = Number.parseInt(line.slice(0, colon).trim(), 10);
            const cols = line.slice(colon + 1).trim().split(/\s+/);
            for (let i = 0; i < cols.length; i += 1) {
                const h = Number(cols[i]);
                if (Number.isFinite(h) && h !== 0) {
                    elevations.push({ x: region.minX + i, y, height: h });
                }
            }
        }
    }
    return elevations;
}

/** 扫描指定目录（支持仓库 logs/ 或外部目录如 ~/Downloads/AIRPCombatLog）并汇总可用于出题的真实战局日志。 */
export function mineBattleLogs(logDir: string, options: { minBytes?: number; limit?: number } = {}): MinedLogSummary[] {
    const dir = resolve(logDir);
    const minBytes = options.minBytes ?? 30_000;
    const files = readdirSync(dir)
        .filter(name => name.endsWith('.jsonl'))
        .map(name => {
            const filePath = join(dir, name);
            return { name, filePath, size: statSync(filePath).size };
        })
        .filter(item => item.size >= minBytes)
        .sort((a, b) => b.size - a.size);

    const summaries: MinedLogSummary[] = [];
    for (const file of files) {
        const text = readFileSync(file.filePath, 'utf8');
        const lines = text.split('\n');
        let worldStateCount = 0;
        let firstPayload: RawWorldStatePayload | undefined;
        let previewMovePathCalls = 0;
        let queryAreaTargetsCalls = 0;
        let issueCommandCalls = 0;
        let executeOperationsCalls = 0;
        const sampleMoments: MinedSpatialMoment[] = [];

        for (let idx = 0; idx < lines.length; idx += 1) {
            const line = lines[idx]?.trim();
            if (!line) continue;
            let event: Record<string, unknown>;
            try {
                event = JSON.parse(line) as Record<string, unknown>;
            } catch {
                continue;
            }
            const type = event.type;
            const toolName = typeof event.toolName === 'string' ? event.toolName : '';

            if (type === 'tool_result' && toolName === 'get_world_state') {
                const content = (event.result as { content?: Array<{ text?: string }> } | undefined)?.content;
                const rawJson = content?.[0]?.text;
                if (rawJson) {
                    try {
                        const parsed = JSON.parse(rawJson) as RawWorldStatePayload;
                        worldStateCount += 1;
                        if (!firstPayload) firstPayload = parsed;
                    } catch {
                        // ignore malformed snippet
                    }
                }
            } else if (type === 'tool_call') {
                const args = event.args as Record<string, unknown> | undefined;
                if (toolName === 'preview_move_path') {
                    previewMovePathCalls += 1;
                    if (sampleMoments.length < 8 && args) {
                        const dest = Array.isArray(args.targets)
                            ? JSON.stringify(args.targets)
                            : `(${String(args.x)}, ${String(args.y)})`;
                        sampleMoments.push({
                            lineNumber: idx + 1,
                            toolName,
                            summary: `${String(args.unitId)} -> ${dest}`,
                        });
                    }
                } else if (toolName === 'query_area_targets') {
                    queryAreaTargetsCalls += 1;
                    if (sampleMoments.length < 8 && args) {
                        sampleMoments.push({
                            lineNumber: idx + 1,
                            toolName,
                            summary: `actor=${String(args.actorId)} skill=${String(args.skillId ?? 'custom')} from=${JSON.stringify(args.from ?? 'cur')}`,
                        });
                    }
                } else if (toolName === 'issue_command') {
                    issueCommandCalls += 1;
                    if (sampleMoments.length < 8 && args && typeof args.instruction === 'string') {
                        sampleMoments.push({
                            lineNumber: idx + 1,
                            toolName,
                            summary: args.instruction.slice(0, 90),
                        });
                    }
                } else if (toolName === 'execute_operations') {
                    executeOperationsCalls += 1;
                }
            }
        }

        if (worldStateCount === 0) continue;
        const matchedMapId = firstPayload ? matchCatalogMapId(firstPayload) : null;
        summaries.push({
            filePath: file.filePath,
            fileName: basename(file.filePath),
            fileSizeBytes: file.size,
            worldStateCount,
            matchedMapId,
            mapSize: firstPayload?.battleMap ? `${firstPayload.battleMap.width}x${firstPayload.battleMap.height}` : null,
            unitCount: firstPayload?.units?.length ?? 0,
            surfaceCount: firstPayload?.surfaceEffects?.length ?? 0,
            propCount: firstPayload?.props?.length ?? 0,
            previewMovePathCalls,
            queryAreaTargetsCalls,
            issueCommandCalls,
            executeOperationsCalls,
            sampleMoments,
        });
    }

    // 优先排有空间工具调用和匹配正式地图的大战报
    summaries.sort((a, b) =>
        (b.queryAreaTargetsCalls * 3 + b.previewMovePathCalls * 2 + b.issueCommandCalls)
        - (a.queryAreaTargetsCalls * 3 + a.previewMovePathCalls * 2 + a.issueCommandCalls)
        || b.fileSizeBytes - a.fileSizeBytes,
    );

    return options.limit ? summaries.slice(0, options.limit) : summaries;
}

/** 从指定日志文件的第 index 个 get_world_state 导出可直接用于出题的 BattleSceneSeed。 */
export function exportSceneSeedFromLog(logFilePath: string, snapshotIndex = 0): BattleSceneSeed {
    const lines = readFileSync(resolve(logFilePath), 'utf8').split('\n');
    const payloads: RawWorldStatePayload[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let event: Record<string, unknown>;
        try {
            event = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
            continue;
        }
        if (event.type === 'tool_result' && event.toolName === 'get_world_state') {
            const rawJson = (event.result as { content?: Array<{ text?: string }> } | undefined)?.content?.[0]?.text;
            if (!rawJson) continue;
            payloads.push(JSON.parse(rawJson) as RawWorldStatePayload);
        }
    }

    const payload = payloads[snapshotIndex];
    if (!payload || !payload.battleMap) {
        throw new Error(`日志 ${logFilePath} 中找不到第 ${snapshotIndex} 个 get_world_state 快照（共有 ${payloads.length} 个）`);
    }

    const matchedMapId = matchCatalogMapId(payload);
    const map: BattleSceneSeed['map'] = matchedMapId
        ? { mapId: matchedMapId, includeCatalogTerrain: false }
        : {
            width: payload.battleMap.width,
            height: payload.battleMap.height,
            elevations: parseHeightRegions(payload.battleMap.heightRegions),
        };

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
        ...(raw.effect && typeof raw.effect === 'object' ? { effect: raw.effect as Record<string, string> } : {}),
        ...(raw.specialRules && typeof raw.specialRules === 'object' ? { specialRules: raw.specialRules as Record<string, string> } : {}),
    }));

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
        ...(raw.effect && typeof raw.effect === 'object' ? { effect: raw.effect as Record<string, string> } : {}),
        ...(raw.specialRules && typeof raw.specialRules === 'object' ? { specialRules: raw.specialRules as Record<string, string> } : {}),
    }));

    const units: BenchmarkUnitSeed[] = (payload.units ?? []).map(raw => {
        const rawSkills = Array.isArray(raw.skills) ? raw.skills as Array<Record<string, unknown>> : [];
        const customSkills = rawSkills.filter(s => typeof s.id === 'string' && !String(s.id).startsWith('basic_'));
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
            skills: customSkills.map(s => ({
                id: String(s.id),
                name: String(s.name),
                type: typeof s.type === 'string' ? s.type : 'active',
                description: String(s.description ?? ''),
                target: typeof s.target === 'string' ? s.target : '目标',
                range: String(s.range ?? '1格'),
                cost: typeof s.cost === 'string' ? s.cost : '1 ACTION',
                ...(s.targeting && typeof s.targeting === 'object' ? { targeting: s.targeting as BenchmarkUnitSeed['skills'] extends Array<infer T> ? T extends { targeting?: infer U } ? U : never : never } : {}),
                ...(s.effect && typeof s.effect === 'object' ? { effect: s.effect as Record<string, string> } : {}),
                ...(s.specialRules && typeof s.specialRules === 'object' ? { specialRules: s.specialRules as Record<string, string> } : {}),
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
                remainingRounds: typeof b.remainingRounds === 'number' || b.remainingRounds === null ? b.remainingRounds : null,
            })),
        };
    });

    const turnDiagonalSteps: Record<string, number> = {};
    for (const raw of payload.units ?? []) {
        if (typeof raw.turnDiagonalSteps === 'number' && raw.turnDiagonalSteps > 0) {
            turnDiagonalSteps[String(raw.id)] = raw.turnDiagonalSteps;
        }
    }

    return {
        map,
        surfaces,
        props,
        units,
        battleState: {
            round: payload.battleState?.round ?? 1,
            turnOrder: payload.battleState?.turnOrder ?? units.map(u => u.id),
            turnIndex: payload.battleState?.turnIndex ?? 0,
            ...(Object.keys(turnDiagonalSteps).length > 0 ? { turnDiagonalSteps } : {}),
        },
    };
}
