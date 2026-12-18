import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { mapCatalog } from '../Battle/World/mapCatalog.js';
import { getCellHeight } from '../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import { continuousScenarios, standaloneCases } from './cases/index.js';
import { buildBenchmarkSummary, loadRunResults } from './report.js';
import { defaultSpatialBenchmarkLogRoot } from './runner.js';
import { isDangerousProp, isDangerousSurface } from './spatialSolver.js';
import type {
    AnswerKind,
    BenchmarkRunSummary,
    DifficultyLevel,
    GradedCaseResult,
    GroundTruthSummary,
    ProblemCategory,
    SpatialAnswer,
    SpatialTaskSpec,
} from './types.js';
import { applyWorldDelta, buildBenchmarkWorld } from './worldBuilder.js';

export interface ViewerBoardSurface {
    name: string;
    description: string;
    color: string;
    opacity: number;
    passable: boolean;
    extraMoveCost: number;
    hazardLabel?: string;
    dangerous: boolean;
    cells: GridCoord2D[];
}

export interface ViewerBoardProp {
    name: string;
    description: string;
    category: string;
    gridPosition: GridCoord2D;
    blocksMovement: boolean;
    blocksLineOfSight: boolean;
    hazardLabel?: string;
    dangerous: boolean;
    hp?: { current: number; max: number };
}

export interface ViewerBoardUnit {
    id: string;
    name: string;
    teamId: string;
    gridPosition: GridCoord2D;
    groundHeight: number;
    hp: { current: number; max: number };
    move: { current: number; max: number };
    mp?: { current: number; max: number };
    skills: Array<{ id: string; name: string; range: string }>;
}

export interface ViewerBoardSnapshot {
    width: number;
    height: number;
    mapId: string | null;
    mapImage: string | null;
    heights: number[][];
    surfaces: ViewerBoardSurface[];
    props: ViewerBoardProp[];
    units: ViewerBoardUnit[];
}

export interface ViewerTaskEntry {
    taskKey: string;
    kind: 'standalone' | 'continuous_turn';
    caseId: string;
    scenarioId?: string;
    scenarioTitle?: string;
    turnIndex?: number;
    totalTurns?: number;
    deltaNarration?: string;
    title: string;
    category: ProblemCategory;
    subType: string;
    difficulty: DifficultyLevel;
    actorId?: string;
    answerKind: AnswerKind;
    expectSolvable: boolean;
    sourceLogRef?: string;
    question: string;
    board: ViewerBoardSnapshot;
    groundTruth: GroundTruthSummary;
}

export interface ViewerCatalogPayload {
    tasks: ViewerTaskEntry[];
    scenarios: Array<{
        id: string;
        title: string;
        description: string;
        turnKeys: string[];
    }>;
}

export interface ViewerAttemptIndexItem {
    runId: string;
    createdAt: string;
    mode: 'dry-run' | 'live';
    model: string;
    thinkingLevel: string;
    representationId: string;
    assistId: string;
    taskKey: string;
    caseId: string;
    scenarioId?: string;
    turnIndex?: number;
    parseOk: boolean;
    passed: boolean;
    hardValid: boolean;
    optimalHit: boolean;
    claimAccuracy: number | null;
    reasons: string[];
    parsedAnswer: SpatialAnswer;
    parsedSolvable: boolean | null;
    totalTokens: number;
    reasoningTokens: number;
    durationMs: number;
    thinkingCount: number;
    toolCallCount: number;
}

export interface ViewerRunsPayload {
    logRoot: string;
    runs: BenchmarkRunSummary[];
    attemptsByTaskKey: Record<string, ViewerAttemptIndexItem[]>;
}

export interface ViewerTraceToolCallRequest {
    id?: string;
    name: string;
    arguments: unknown;
}

export interface ViewerTraceMessage {
    role: string;
    text: string;
    thinking?: string[];
    toolCalls?: ViewerTraceToolCallRequest[];
    toolName?: string;
    isError?: boolean;
}

export type ViewerTraceStep =
    | {
        kind: 'llm_call';
        callId: number;
        timestamp?: string;
        model: string;
        thinkingLevel?: string;
        messageCount: number;
        contextBytes: number;
        durationMs: number;
        inputTokens: number;
        cacheReadTokens: number;
        outputTokens: number;
        reasoningTokens: number;
        totalTokens: number;
        stopReason?: string;
        failed: boolean;
        error?: string;
        thinking: string[];
        text: string;
        toolCalls: ViewerTraceToolCallRequest[];
    }
    | {
        kind: 'tool_call';
        callId?: number;
        toolCallId?: string;
        timestamp?: string;
        toolName: string;
        args: unknown;
        result?: unknown;
        durationMs?: number;
        isError: boolean;
        executed: boolean;
    };

export interface ViewerAttemptTrace {
    source: 'ai_call_log';
    taskId: number;
    logFile: string;
    systemPrompt: string | null;
    userPrompt: string | null;
    inputMessages: ViewerTraceMessage[];
    steps: ViewerTraceStep[];
}

export interface ViewerAttemptDetail extends GradedCaseResult {
    trace: ViewerAttemptTrace | null;
}

export function makeTaskKey(params: { caseId: string; scenarioId?: string; turnIndex?: number }): string {
    if (params.scenarioId && params.turnIndex !== undefined) {
        return `${params.scenarioId}#T${params.turnIndex}:${params.caseId}`;
    }
    return params.caseId;
}

function serializeBoardSnapshot(world: World, mapId: string | null): ViewerBoardSnapshot {
    const heights: number[][] = [];
    for (let y = 0; y < world.battleMap.height; y += 1) {
        const row: number[] = [];
        for (let x = 0; x < world.battleMap.width; x += 1) {
            row.push(getCellHeight(world.battleMap, x, y));
        }
        heights.push(row);
    }

    const catalogEntry = mapId && Object.hasOwn(mapCatalog, mapId) ? mapCatalog[mapId] : undefined;
    const mapImage = catalogEntry ? catalogEntry.image.replace(/^assets\//, '') : null;

    return {
        width: world.battleMap.width,
        height: world.battleMap.height,
        mapId,
        mapImage,
        heights,
        surfaces: world.terrain.surfaceEffects.map(s => ({
            name: s.name,
            description: s.description,
            color: s.visual.color ?? '#e08b3b',
            opacity: s.visual.opacity ?? 0.45,
            passable: s.passable !== false,
            extraMoveCost: s.extraMoveCost ?? 0,
            hazardLabel: s.hazardLabel,
            dangerous: isDangerousSurface(s),
            cells: s.cells.map(c => ({ x: c.x, y: c.y })),
        })),
        props: world.terrain.props.map(p => ({
            name: p.name,
            description: p.description,
            category: p.category,
            gridPosition: { x: p.gridPosition.x, y: p.gridPosition.y },
            blocksMovement: p.blocksMovement,
            blocksLineOfSight: p.blocksLineOfSight ?? false,
            hazardLabel: p.hazardLabel,
            dangerous: isDangerousProp(p),
            ...(p.hp ? { hp: { ...p.hp } } : {}),
        })),
        units: world.units.map(u => ({
            id: u.id,
            name: u.name,
            teamId: u.teamId,
            gridPosition: { x: u.gridPosition.x, y: u.gridPosition.y },
            groundHeight: getCellHeight(world.battleMap, u.gridPosition.x, u.gridPosition.y),
            hp: u.resources.HP ? { current: u.resources.HP.current, max: u.resources.HP.max } : { current: 0, max: 0 },
            move: u.resources.MOVE ? { current: u.resources.MOVE.current, max: u.resources.MOVE.max } : { current: 0, max: 0 },
            ...(u.resources.MP ? { mp: { current: u.resources.MP.current, max: u.resources.MP.max } } : {}),
            skills: u.skills.map(sk => ({ id: sk.id, name: sk.name, range: sk.range })),
        })),
    };
}

function buildViewerTask(params: {
    world: World;
    task: SpatialTaskSpec;
    kind: 'standalone' | 'continuous_turn';
    mapId: string | null;
    scenarioId?: string;
    scenarioTitle?: string;
    turnIndex?: number;
    totalTurns?: number;
    deltaNarration?: string;
}): ViewerTaskEntry {
    const groundTruth = params.task.evaluator.solve(params.world);
    const taskKey = makeTaskKey({
        caseId: params.task.id,
        scenarioId: params.scenarioId,
        turnIndex: params.turnIndex,
    });
    return {
        taskKey,
        kind: params.kind,
        caseId: params.task.id,
        scenarioId: params.scenarioId,
        scenarioTitle: params.scenarioTitle,
        turnIndex: params.turnIndex,
        totalTurns: params.totalTurns,
        deltaNarration: params.deltaNarration,
        title: params.task.title,
        category: params.task.category,
        subType: params.task.subType,
        difficulty: params.task.difficulty,
        actorId: params.task.actorId,
        answerKind: params.task.answerKind,
        expectSolvable: params.task.expectSolvable,
        sourceLogRef: params.task.sourceLogRef,
        question: params.task.question,
        board: serializeBoardSnapshot(params.world, params.mapId),
        groundTruth,
    };
}

/** 构造全部题库与连续剧本的棋盘及最优解数据，供本地查看器展示。 */
export function buildViewerCatalog(): ViewerCatalogPayload {
    const tasks: ViewerTaskEntry[] = [];
    const scenarios: ViewerCatalogPayload['scenarios'] = [];

    for (const c of standaloneCases) {
        const world = buildBenchmarkWorld(c.scene);
        const mapId = 'mapId' in c.scene.map ? c.scene.map.mapId : null;
        tasks.push(buildViewerTask({
            world,
            task: c,
            kind: 'standalone',
            mapId,
        }));
    }

    for (const scenario of continuousScenarios) {
        const world = buildBenchmarkWorld(scenario.initialScene);
        const mapId = 'mapId' in scenario.initialScene.map ? scenario.initialScene.map.mapId : null;
        const turnKeys: string[] = [];
        for (const turn of scenario.turns) {
            if (turn.deltaBeforeTurn) {
                applyWorldDelta(world, turn.deltaBeforeTurn);
            }
            const entry = buildViewerTask({
                world,
                task: turn.task,
                kind: 'continuous_turn',
                mapId,
                scenarioId: scenario.id,
                scenarioTitle: scenario.title,
                turnIndex: turn.turnIndex,
                totalTurns: scenario.turns.length,
                deltaNarration: turn.deltaBeforeTurn?.narration,
            });
            tasks.push(entry);
            turnKeys.push(entry.taskKey);
        }
        scenarios.push({
            id: scenario.id,
            title: scenario.title,
            description: scenario.description,
            turnKeys,
        });
    }

    return { tasks, scenarios };
}

/** 扫描 logs/spatial-benchmark/ 下所有历史跑测，返回汇总列表及按题聚合的回答索引（不含长思考链正文）。 */
export function listViewerRuns(logRoot = defaultSpatialBenchmarkLogRoot()): ViewerRunsPayload {
    const absRoot = resolve(logRoot);
    const runs: BenchmarkRunSummary[] = [];
    const attemptsByTaskKey: Record<string, ViewerAttemptIndexItem[]> = {};

    if (!existsSync(absRoot)) {
        return { logRoot: absRoot, runs, attemptsByTaskKey };
    }

    const dirs = readdirSync(absRoot)
        .map(name => ({ name, path: join(absRoot, name) }))
        .filter(item => {
            try {
                return statSync(item.path).isDirectory()
                    && existsSync(join(item.path, 'run-meta.json'))
                    && existsSync(join(item.path, 'results.jsonl'));
            } catch {
                return false;
            }
        });

    const parsedRuns: Array<{ summary: BenchmarkRunSummary; results: GradedCaseResult[] }> = [];
    for (const dir of dirs) {
        try {
            const { meta, results } = loadRunResults(dir.path);
            const summaryPath = join(dir.path, 'summary.json');
            const summary = existsSync(summaryPath)
                ? (JSON.parse(readFileSync(summaryPath, 'utf8')) as BenchmarkRunSummary)
                : buildBenchmarkSummary(meta, results);
            parsedRuns.push({ summary, results });
        } catch {
            // 跳过正在写入或损坏的半成品目录
        }
    }

    parsedRuns.sort((a, b) => b.summary.createdAt.localeCompare(a.summary.createdAt));

    for (const { summary, results } of parsedRuns) {
        runs.push(summary);
        for (const r of results) {
            const taskKey = makeTaskKey({ caseId: r.caseId, scenarioId: r.scenarioId, turnIndex: r.turnIndex });
            const bucket = (attemptsByTaskKey[taskKey] ??= []);
            bucket.push({
                runId: summary.runId,
                createdAt: summary.createdAt,
                mode: summary.mode,
                model: r.model,
                thinkingLevel: summary.thinkingLevel,
                representationId: r.representationId,
                assistId: r.assistId,
                taskKey,
                caseId: r.caseId,
                scenarioId: r.scenarioId,
                turnIndex: r.turnIndex,
                parseOk: r.parseOk,
                passed: r.passed,
                hardValid: r.hardValid,
                optimalHit: r.optimalHit,
                claimAccuracy: r.claimAccuracy,
                reasons: r.reasons,
                parsedAnswer: r.parsedResponse?.answer ?? null,
                parsedSolvable: r.parsedResponse?.solvable ?? null,
                totalTokens: r.usage.totalTokens,
                reasoningTokens: r.usage.reasoningTokens,
                durationMs: r.usage.durationMs,
                thinkingCount: Array.isArray(r.thinking) ? r.thinking.length : 0,
                toolCallCount: r.toolCalls?.length ?? 0,
            });
        }
    }

    return { logRoot: absRoot, runs, attemptsByTaskKey };
}

function extractMessageParts(raw: unknown): ViewerTraceMessage {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const role = typeof obj.role === 'string' ? obj.role : 'unknown';
    const content = obj.content;
    const textParts: string[] = [];
    const thinking: string[] = [];
    const toolCalls: ViewerTraceToolCallRequest[] = [];

    if (typeof content === 'string') {
        textParts.push(content);
    } else if (Array.isArray(content)) {
        for (const item of content) {
            if (!item || typeof item !== 'object') continue;
            const block = item as Record<string, unknown>;
            if (block.type === 'text' && typeof block.text === 'string') {
                textParts.push(block.text);
            } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim().length > 0) {
                thinking.push(block.thinking);
            } else if (block.type === 'toolCall' && typeof block.name === 'string') {
                toolCalls.push({
                    ...(typeof block.id === 'string' ? { id: block.id } : {}),
                    name: block.name,
                    arguments: block.arguments,
                });
            }
        }
    }

    return {
        role,
        text: textParts.join('\n'),
        ...(thinking.length > 0 ? { thinking } : {}),
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(typeof obj.toolName === 'string' ? { toolName: obj.toolName } : {}),
        ...(typeof obj.isError === 'boolean' ? { isError: obj.isError } : {}),
    };
}

interface ParsedCallLogTask {
    taskId: number;
    taskKey: string | null;
    initialTranscript: number[] | null;
    steps: ViewerTraceStep[];
}

function loadAttemptTraceFromCallLog(
    runDir: string,
    taskKey: string,
    taskOrdinal: number,
    callLogFile?: string,
): ViewerAttemptTrace | null {
    let aiLogFile: string | undefined;
    try {
        aiLogFile = readdirSync(runDir)
            .filter(name => name.startsWith('ai-') && name.endsWith('.jsonl') && (callLogFile === undefined || name === callLogFile))
            .sort()
            .at(-1);
    } catch {
        return null;
    }
    if (!aiLogFile) return null;

    const fullPath = join(runDir, aiLogFile);
    let rawContent = '';
    try {
        rawContent = readFileSync(fullPath, 'utf8');
    } catch {
        return null;
    }

    const messagesById = new Map<number, ViewerTraceMessage>();
    const transcript: number[] = [];
    const tasks: ParsedCallLogTask[] = [];
    const taskById = new Map<number, ParsedCallLogTask>();
    const llmStepByCallId = new Map<number, Extract<ViewerTraceStep, { kind: 'llm_call' }>>();
    const toolStepByToolCallId = new Map<string, Extract<ViewerTraceStep, { kind: 'tool_call' }>>();

    const ensureTask = (taskId: number, battleObj?: unknown): ParsedCallLogTask => {
        let task = taskById.get(taskId);
        if (!task) {
            const battle = (battleObj && typeof battleObj === 'object' ? battleObj : null) as Record<string, unknown> | null;
            const tk = typeof battle?.taskKey === 'string' && battle.taskKey.trim() ? battle.taskKey : null;
            task = { taskId, taskKey: tk, initialTranscript: null, steps: [] };
            taskById.set(taskId, task);
            tasks.push(task);
        }
        return task;
    };

    for (const line of rawContent.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let ev: Record<string, unknown>;
        try {
            ev = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
            continue;
        }
        const type = ev.type;
        if (type === 'message' && typeof ev.messageId === 'number') {
            messagesById.set(ev.messageId, extractMessageParts(ev.message));
        } else if (type === 'transcript_truncate' && typeof ev.fromIndex === 'number') {
            transcript.length = Math.max(0, ev.fromIndex);
        } else if (type === 'transcript_append' && typeof ev.index === 'number' && typeof ev.messageId === 'number') {
            transcript[ev.index] = ev.messageId;
        } else if (type === 'task_start' && typeof ev.taskId === 'number') {
            ensureTask(ev.taskId, ev.battle);
        } else if (type === 'model_call_start' && typeof ev.taskId === 'number' && typeof ev.callId === 'number') {
            const task = ensureTask(ev.taskId, ev.battle);
            if (task.initialTranscript === null) {
                task.initialTranscript = transcript.filter((id): id is number => typeof id === 'number');
            }
            const step: Extract<ViewerTraceStep, { kind: 'llm_call' }> = {
                kind: 'llm_call',
                callId: ev.callId,
                ...(typeof ev.timestamp === 'string' ? { timestamp: ev.timestamp } : {}),
                model: typeof ev.model === 'string' ? ev.model : 'unknown',
                ...(typeof ev.thinkingLevel === 'string' ? { thinkingLevel: ev.thinkingLevel } : {}),
                messageCount: typeof ev.messageCount === 'number' ? ev.messageCount : 0,
                contextBytes: typeof ev.contextBytes === 'number' ? ev.contextBytes : 0,
                durationMs: 0,
                inputTokens: 0,
                cacheReadTokens: 0,
                outputTokens: 0,
                reasoningTokens: 0,
                totalTokens: 0,
                failed: false,
                thinking: [],
                text: '',
                toolCalls: [],
            };
            task.steps.push(step);
            llmStepByCallId.set(ev.callId, step);
        } else if (type === 'model_response' && typeof ev.callId === 'number' && typeof ev.messageId === 'number') {
            const step = llmStepByCallId.get(ev.callId);
            const msg = messagesById.get(ev.messageId);
            if (step && msg) {
                step.thinking = msg.thinking ?? [];
                step.text = msg.text;
                step.toolCalls = msg.toolCalls ?? [];
            }
        } else if (type === 'model_call_end' && typeof ev.callId === 'number') {
            const step = llmStepByCallId.get(ev.callId);
            if (step) {
                step.durationMs = typeof ev.durationMs === 'number' ? ev.durationMs : 0;
                step.inputTokens = typeof ev.inputTokens === 'number' ? ev.inputTokens : 0;
                step.cacheReadTokens = typeof ev.cacheReadTokens === 'number' ? ev.cacheReadTokens : 0;
                step.outputTokens = typeof ev.outputTokens === 'number' ? ev.outputTokens : 0;
                step.reasoningTokens = typeof ev.reasoningTokens === 'number' ? ev.reasoningTokens : 0;
                step.totalTokens = typeof ev.totalTokens === 'number' ? ev.totalTokens : 0;
                step.failed = Boolean(ev.failed);
                if (typeof ev.stopReason === 'string') step.stopReason = ev.stopReason;
                if (ev.error !== undefined) {
                    step.error = typeof ev.error === 'string'
                        ? ev.error
                        : (typeof (ev.error as Record<string, unknown>)?.message === 'string'
                            ? String((ev.error as Record<string, unknown>).message)
                            : JSON.stringify(ev.error));
                }
            }
        } else if (type === 'tool_call' && typeof ev.taskId === 'number' && typeof ev.toolName === 'string') {
            const task = ensureTask(ev.taskId, ev.battle);
            const step: Extract<ViewerTraceStep, { kind: 'tool_call' }> = {
                kind: 'tool_call',
                ...(typeof ev.callId === 'number' ? { callId: ev.callId } : {}),
                ...(typeof ev.toolCallId === 'string' ? { toolCallId: ev.toolCallId } : {}),
                ...(typeof ev.timestamp === 'string' ? { timestamp: ev.timestamp } : {}),
                toolName: ev.toolName,
                args: ev.args,
                isError: false,
                executed: false,
            };
            task.steps.push(step);
            if (step.toolCallId) {
                toolStepByToolCallId.set(step.toolCallId, step);
            }
        } else if (type === 'tool_result' && typeof ev.taskId === 'number') {
            const task = taskById.get(ev.taskId);
            let step = typeof ev.toolCallId === 'string' ? toolStepByToolCallId.get(ev.toolCallId) : undefined;
            if (!step && task && typeof ev.toolName === 'string') {
                step = [...task.steps]
                    .reverse()
                    .find((s): s is Extract<ViewerTraceStep, { kind: 'tool_call' }> =>
                        s.kind === 'tool_call' && s.toolName === ev.toolName && !s.executed,
                    );
            }
            if (step) {
                step.executed = ev.executed !== false;
                step.isError = Boolean(ev.isError);
                if (typeof ev.durationMs === 'number') step.durationMs = ev.durationMs;
                step.result = ev.result;
            }
        }
    }

    const matchedTask = tasks.find(t => t.taskKey === taskKey)
        ?? (callLogFile === undefined && tasks[taskOrdinal]?.taskKey === null ? tasks[taskOrdinal] : undefined);
    if (!matchedTask) return null;

    const inputMessages = (matchedTask.initialTranscript ?? [])
        .map(id => messagesById.get(id))
        .filter((m): m is ViewerTraceMessage => Boolean(m));
    const systemPrompt = inputMessages.find(m => m.role === 'system')?.text ?? null;
    const userPrompt = [...inputMessages].reverse().find(m => m.role === 'user')?.text ?? null;

    return {
        source: 'ai_call_log',
        taskId: matchedTask.taskId,
        logFile: aiLogFile,
        systemPrompt,
        userPrompt,
        inputMessages,
        steps: matchedTask.steps,
    };
}

/** 按需加载某次跑测中某一道题/某一轮的完整详情（包含完整 thinking 思考链、rawReply、claims、工具调用与 Agent 调用追踪）。 */
export function loadViewerAttemptDetail(
    runId: string,
    taskKey: string,
    logRoot = defaultSpatialBenchmarkLogRoot(),
): ViewerAttemptDetail | null {
    if (!runId || runId.includes('/') || runId.includes('\\') || runId.includes('..')) {
        return null;
    }
    const runDir = join(resolve(logRoot), runId);
    if (!existsSync(join(runDir, 'results.jsonl'))) {
        return null;
    }
    const { results } = loadRunResults(runDir);
    const matchIndex = results.findIndex(
        r => makeTaskKey({ caseId: r.caseId, scenarioId: r.scenarioId, turnIndex: r.turnIndex }) === taskKey,
    );
    if (matchIndex === -1) return null;
    const match = results[matchIndex]!;
    const trace = loadAttemptTraceFromCallLog(runDir, taskKey, matchIndex, match.callLogFile);
    return { ...match, trace };
}
