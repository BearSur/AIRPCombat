import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Agent } from '@earendil-works/pi-agent-core';
import type { AgentEvent, AgentTool, ThinkingLevel } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import {
    buildSpatialBenchmarkSystemPrompt,
    buildSpatialBenchmarkTurnPrompt,
} from '../Agent/prompts/spatialBenchmarkPrompt.js';
import { AiCallLog } from '../Agent/telemetry/aiCallLog.js';
import type { AiCallRecord } from '../Agent/telemetry/aiMetrics.js';
import { finalReplyText } from '../web/finalReplyText.js';
import type { World } from '../Battle/World/World.js';
import { getAssistProfile } from './assistProfiles.js';
import { buildInvalidMockResponse, buildOptimalMockResponse, parseModelSpatialResponse } from './grader.js';
import { buildBenchmarkSummary, writeBenchmarkRunReport } from './report.js';
import { getMapRepresentation } from './representations.js';
import type {
    AssistProfile,
    BenchmarkRunSummary,
    ContinuousScenario,
    GradedCaseResult,
    GroundTruthSummary,
    MapRepresentation,
    SpatialCase,
    SpatialTaskSpec,
    TokenUsageSummary,
} from './types.js';
import { applyWorldDelta, buildBenchmarkWorld } from './worldBuilder.js';

export type DryRunMockStrategy = 'optimal' | 'null' | 'invalid';

export type BenchmarkStreamEvent =
    | {
        type: 'run_start';
        runId: string;
        runDir: string;
        mode: 'dry-run' | 'live';
        model: string;
        thinkingLevel: ThinkingLevel;
        representationId: string;
        assistId: string;
        totalTasks: number;
    }
    | {
        type: 'task_start';
        runId: string;
        taskKey: string;
        caseId: string;
        scenarioId?: string;
        turnIndex?: number;
        title: string;
        index: number;
        totalTasks: number;
        systemPrompt?: string;
        userPrompt?: string;
    }
    | {
        type: 'thinking_delta';
        runId: string;
        taskKey: string;
        delta: string;
    }
    | {
        type: 'text_delta';
        runId: string;
        taskKey: string;
        delta: string;
    }
    | {
        type: 'tool_start';
        runId: string;
        taskKey: string;
        toolName: string;
        args: unknown;
    }
    | {
        type: 'tool_end';
        runId: string;
        taskKey: string;
        toolName: string;
        isError: boolean;
        result?: unknown;
        durationMs?: number;
    }
    | {
        type: 'task_done';
        runId: string;
        taskKey: string;
        index: number;
        totalTasks: number;
        result: GradedCaseResult;
    }
    | {
        type: 'run_done';
        runId: string;
        runDir: string;
        aborted: boolean;
        summary: BenchmarkRunSummary;
    };

export interface BenchmarkRunOptions {
    mode: 'dry-run' | 'live';
    mockStrategy?: DryRunMockStrategy;
    model?: string;
    thinkingLevel?: ThinkingLevel;
    representationId?: string;
    assistId?: string;
    standaloneCases?: readonly SpatialCase[];
    continuousScenarios?: readonly ContinuousScenario[];
    logRoot?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (result: GradedCaseResult) => void;
    onStreamEvent?: (event: BenchmarkStreamEvent) => void;
}

export interface BenchmarkRunOutput {
    runId: string;
    runDir: string;
    aborted: boolean;
    summary: BenchmarkRunSummary;
    results: GradedCaseResult[];
}

export function defaultSpatialBenchmarkLogRoot(): string {
    return fileURLToPath(new URL('../../../../logs/spatial-benchmark', import.meta.url));
}

function emptyUsage(): TokenUsageSummary {
    return {
        calls: 0,
        failedCalls: 0,
        inputTokens: 0,
        uncachedInputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        durationMs: 0,
    };
}

function summarizeRecords(records: readonly AiCallRecord[]): TokenUsageSummary {
    const usage = emptyUsage();
    for (const r of records) {
        usage.calls += 1;
        if (r.failed) usage.failedCalls += 1;
        usage.inputTokens += r.inputTokens;
        usage.uncachedInputTokens += r.uncachedInputTokens;
        usage.cacheReadTokens += r.cacheReadTokens;
        usage.cacheWriteTokens += r.cacheWriteTokens;
        usage.outputTokens += r.outputTokens;
        usage.reasoningTokens += r.reasoningTokens ?? 0;
        usage.totalTokens += r.totalTokens;
        usage.durationMs += r.durationMs;
    }
    return usage;
}

/** 从 AssistantMessage 中提取所有非空原生思考链（thinking）文本块。 */
export function extractThinkingBlocks(message: Pick<AssistantMessage, 'content'>): string[] {
    const blocks: string[] = [];
    for (const block of message.content) {
        if (block.type === 'thinking' && block.thinking.trim().length > 0) {
            blocks.push(block.thinking);
        }
    }
    return blocks;
}

type AgentStreamPayload =
    | { type: 'thinking_delta'; delta: string }
    | { type: 'text_delta'; delta: string }
    | { type: 'tool_start'; toolName: string; args: unknown }
    | { type: 'tool_end'; toolName: string; isError: boolean; result?: unknown; durationMs?: number };

interface InstrumentedAgent {
    agent: Agent;
    takeTurnRecords: () => AiCallRecord[];
    takeToolCalls: () => Array<{ toolName: string; args: unknown }>;
    takeThinking: () => string[];
    getLastContextBytes: () => number;
    setLog: (log: AiCallLog) => void;
    setStreamHandler: (handler?: (payload: AgentStreamPayload) => void) => void;
    dispose: () => void;
}

function createBenchmarkDeepSeekAgent(
    systemPrompt: string,
    tools: AgentTool[],
    modelName: string,
    thinkingLevel: ThinkingLevel,
): InstrumentedAgent {
    if (!process.env.DEEPSEEK_API_KEY) {
        throw new Error('缺少环境变量 DEEPSEEK_API_KEY，请在 apps/server/.env 或环境中配置');
    }
    const models = createModels();
    models.setProvider(deepseekProvider());
    const model = models.getModel('deepseek', modelName);
    if (!model) {
        throw new Error(`找不到 DeepSeek 模型：${modelName}`);
    }

    const turnRecords: AiCallRecord[] = [];
    const turnToolCalls: Array<{ toolName: string; args: unknown }> = [];
    const turnThinking: string[] = [];
    let lastContextBytes = 0;
    let activeLog: AiCallLog | undefined;
    let streamHandler: ((payload: AgentStreamPayload) => void) | undefined;

    const agent = new Agent({
        initialState: { model, thinkingLevel, systemPrompt, tools },
        streamFn: async (reqModel, context, options) => {
            const contextBytes = Buffer.byteLength(JSON.stringify(context.messages), 'utf8');
            lastContextBytes = contextBytes;
            const callId = activeLog?.startCall({
                provider: reqModel.provider,
                model: reqModel.id,
                messageCount: context.messages.length,
                contextBytes,
                thinkingLevel: options?.reasoning ?? 'off',
            }, context.messages);
            const startedAt = performance.now();
            try {
                const stream = await models.streamSimple(reqModel, context, options);
                void stream.result().then(
                    message => {
                        const usage = message?.usage;
                        const failed = !message || message.stopReason === 'error' || message.stopReason === 'aborted';
                        const record: AiCallRecord = {
                            durationMs: Math.max(0, performance.now() - startedAt),
                            uncachedInputTokens: usage?.input ?? 0,
                            cacheReadTokens: usage?.cacheRead ?? 0,
                            cacheWriteTokens: usage?.cacheWrite ?? 0,
                            inputTokens: (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0),
                            totalTokens: usage?.totalTokens ?? 0,
                            outputTokens: usage?.output ?? 0,
                            reasoningTokens: usage?.reasoning,
                            failed,
                            missingUsage: !usage || (failed && usage.totalTokens === 0),
                        };
                        turnRecords.push(record);
                        if (activeLog && callId !== undefined) {
                            activeLog.finishCall(callId, record, message);
                        }
                    },
                    error => {
                        const record: AiCallRecord = {
                            durationMs: Math.max(0, performance.now() - startedAt),
                            uncachedInputTokens: 0,
                            cacheReadTokens: 0,
                            cacheWriteTokens: 0,
                            inputTokens: 0,
                            totalTokens: 0,
                            outputTokens: 0,
                            failed: true,
                            missingUsage: true,
                        };
                        turnRecords.push(record);
                        if (activeLog && callId !== undefined) {
                            activeLog.finishCall(callId, record, undefined, error);
                        }
                    },
                );
                return stream;
            } catch (error) {
                const record: AiCallRecord = {
                    durationMs: Math.max(0, performance.now() - startedAt),
                    uncachedInputTokens: 0,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    inputTokens: 0,
                    totalTokens: 0,
                    outputTokens: 0,
                    failed: true,
                    missingUsage: true,
                };
                turnRecords.push(record);
                if (activeLog && callId !== undefined) {
                    activeLog.finishCall(callId, record, undefined, error);
                }
                throw error;
            }
        },
    });
    agent.toolExecution = 'sequential';

    const unsubscribe = agent.subscribe((event: AgentEvent) => {
        activeLog?.recordAgentEvent(event);
        if (event.type === 'message_update') {
            const assistantEvent = event.assistantMessageEvent;
            if (assistantEvent.type === 'thinking_delta' && assistantEvent.delta) {
                streamHandler?.({ type: 'thinking_delta', delta: assistantEvent.delta });
            } else if (assistantEvent.type === 'text_delta' && assistantEvent.delta) {
                streamHandler?.({ type: 'text_delta', delta: assistantEvent.delta });
            }
        } else if (event.type === 'tool_execution_start') {
            turnToolCalls.push({ toolName: event.toolName, args: event.args });
            streamHandler?.({ type: 'tool_start', toolName: event.toolName, args: event.args });
        } else if (event.type === 'tool_execution_end') {
            streamHandler?.({
                type: 'tool_end',
                toolName: event.toolName,
                isError: Boolean(event.isError),
                result: event.result,
                durationMs: event.durationMs,
            });
        } else if (event.type === 'message_end' && event.message.role === 'assistant') {
            turnThinking.push(...extractThinkingBlocks(event.message));
        }
    });

    return {
        agent,
        takeTurnRecords: () => turnRecords.splice(0, turnRecords.length),
        takeToolCalls: () => turnToolCalls.splice(0, turnToolCalls.length),
        takeThinking: () => turnThinking.splice(0, turnThinking.length),
        getLastContextBytes: () => lastContextBytes,
        setLog: (log: AiCallLog) => { activeLog = log; },
        setStreamHandler: (handler?: (payload: AgentStreamPayload) => void) => { streamHandler = handler; },
        dispose: () => { unsubscribe(); },
    };
}

async function promptAgentWithTimeout(
    agent: Agent,
    userPrompt: string,
    timeoutMs: number,
    signal?: AbortSignal,
): Promise<string> {
    if (signal?.aborted) {
        throw new Error('已中止当前跑测');
    }
    let reply = '';
    const unsubscribe = agent.subscribe(event => {
        const text = finalReplyText(event);
        if (text !== undefined) {
            reply = text;
        }
    });
    const onAbort = () => {
        agent.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
        agent.abort();
    }, timeoutMs);
    try {
        await agent.prompt(userPrompt);
        return reply;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        unsubscribe();
    }
}

function buildMockReply(
    task: SpatialTaskSpec,
    groundTruth: GroundTruthSummary,
    strategy: DryRunMockStrategy,
): string {
    if (strategy === 'optimal') {
        const resp = buildOptimalMockResponse(groundTruth);
        return '```json\n' + JSON.stringify(resp, null, 2) + '\n```';
    }
    if (strategy === 'null') {
        return '```json\n' + JSON.stringify({ solvable: false, answer: null, reasoning: '[mock-null]' }) + '\n```';
    }
    return '```json\n' + JSON.stringify(buildInvalidMockResponse(task.answerKind)) + '\n```';
}

function gradeReply(params: {
    kind: 'standalone' | 'continuous_turn';
    task: SpatialTaskSpec;
    world: World;
    groundTruth: GroundTruthSummary;
    thinking: string[];
    rawReply: string;
    representationId: string;
    assistId: string;
    model: string;
    worldStateBytes: number;
    contextBytes: number;
    usage: TokenUsageSummary;
    toolCalls: Array<{ toolName: string; args: unknown }>;
    callRecords?: AiCallRecord[];
    scenarioId?: string;
    turnIndex?: number;
}): GradedCaseResult {
    const parsed = parseModelSpatialResponse(params.rawReply, params.task.answerKind);
    if (!parsed.ok) {
        return {
            kind: params.kind,
            caseId: params.task.id,
            scenarioId: params.scenarioId,
            turnIndex: params.turnIndex,
            title: params.task.title,
            category: params.task.category,
            subType: params.task.subType,
            difficulty: params.task.difficulty,
            answerKind: params.task.answerKind,
            expectSolvable: params.task.expectSolvable,
            representationId: params.representationId,
            assistId: params.assistId,
            model: params.model,
            parseOk: false,
            parseError: parsed.error,
            passed: false,
            hardValid: false,
            optimalHit: false,
            reasons: [`输出解析失败：${parsed.error}`],
            claimChecks: [],
            claimAccuracy: null,
            groundTruthSummary: params.groundTruth.summaryText,
            thinking: params.thinking,
            rawReply: params.rawReply,
            worldStateBytes: params.worldStateBytes,
            contextBytes: params.contextBytes,
            usage: params.usage,
            toolCalls: params.toolCalls,
            callRecords: params.callRecords,
        };
    }

    const grade = params.task.evaluator.evaluate(params.world, parsed.response, params.groundTruth);
    return {
        kind: params.kind,
        caseId: params.task.id,
        scenarioId: params.scenarioId,
        turnIndex: params.turnIndex,
        title: params.task.title,
        category: params.task.category,
        subType: params.task.subType,
        difficulty: params.task.difficulty,
        answerKind: params.task.answerKind,
        expectSolvable: params.task.expectSolvable,
        representationId: params.representationId,
        assistId: params.assistId,
        model: params.model,
        parseOk: true,
        passed: grade.passed,
        hardValid: grade.hardValid,
        optimalHit: grade.optimalHit,
        reasons: grade.reasons,
        claimChecks: grade.claimChecks,
        claimAccuracy: grade.claimAccuracy,
        groundTruthSummary: params.groundTruth.summaryText,
        thinking: params.thinking,
        rawReply: params.rawReply,
        parsedResponse: parsed.response,
        worldStateBytes: params.worldStateBytes,
        contextBytes: params.contextBytes,
        usage: params.usage,
        toolCalls: params.toolCalls,
        callRecords: params.callRecords,
    };
}

/** 运行单题与连续剧本空间基准，实时落盘 JSONL 并在结束时生成 summary.json / summary.md。 */
export async function runSpatialBenchmark(options: BenchmarkRunOptions): Promise<BenchmarkRunOutput> {
    const representation: MapRepresentation = getMapRepresentation(options.representationId ?? 'compact_world_state');
    const assist: AssistProfile = getAssistProfile(options.assistId ?? 'none');
    const modelName = options.mode === 'dry-run'
        ? `mock:${options.mockStrategy ?? 'optimal'}`
        : (options.model ?? process.env.AGENT_MODEL ?? 'deepseek-chat');
    const thinkingLevel: ThinkingLevel = options.thinkingLevel ?? 'high';
    const timeoutMs = options.timeoutMs ?? 240_000;
    const mockStrategy: DryRunMockStrategy = options.mockStrategy ?? 'optimal';

    const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\.\d+Z$/, 'Z');
    const runId = `${stamp}-${options.mode}-${representation.id}-${assist.id}-${randomUUID().slice(0, 6)}`;
    const logRoot = resolve(options.logRoot ?? defaultSpatialBenchmarkLogRoot());
    const runDir = join(logRoot, runId);
    mkdirSync(runDir, { recursive: true });

    const resultsPath = join(runDir, 'results.jsonl');
    const meta = {
        runId,
        createdAt: new Date().toISOString(),
        mode: options.mode,
        model: modelName,
        thinkingLevel,
        representationId: representation.id,
        assistId: assist.id,
    };
    writeFileSync(join(runDir, 'run-meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

    let activeTaskKey: string | null = null;
    const callLog = options.mode === 'live'
        ? new AiCallLog(runDir, () => ({
            benchmark: 'spatial',
            runId,
            model: modelName,
            repr: representation.id,
            assist: assist.id,
            taskKey: activeTaskKey,
        }))
        : undefined;

    const systemPrompt = buildSpatialBenchmarkSystemPrompt({ hasTools: assist.hasTools });
    const results: GradedCaseResult[] = [];
    const selectedStandalone = options.standaloneCases ?? [];
    const selectedScenarios = options.continuousScenarios ?? [];
    const totalTasks = selectedStandalone.length + selectedScenarios.reduce((sum, s) => sum + s.turns.length, 0);
    let taskCounter = 0;
    let aborted = Boolean(options.signal?.aborted);

    const makeTaskKey = (caseId: string, scenarioId?: string, turnIndex?: number): string =>
        scenarioId && turnIndex !== undefined ? `${scenarioId}#T${turnIndex}:${caseId}` : caseId;

    const emitStream = (event: BenchmarkStreamEvent) => {
        options.onStreamEvent?.(event);
    };

    const forwardAgentPayload = (taskKey: string) => (payload: AgentStreamPayload) => {
        if (payload.type === 'thinking_delta') {
            emitStream({ type: 'thinking_delta', runId, taskKey, delta: payload.delta });
        } else if (payload.type === 'text_delta') {
            emitStream({ type: 'text_delta', runId, taskKey, delta: payload.delta });
        } else if (payload.type === 'tool_start') {
            emitStream({ type: 'tool_start', runId, taskKey, toolName: payload.toolName, args: payload.args });
        } else if (payload.type === 'tool_end') {
            emitStream({
                type: 'tool_end',
                runId,
                taskKey,
                toolName: payload.toolName,
                isError: payload.isError,
                result: payload.result,
                durationMs: payload.durationMs,
            });
        }
    };

    emitStream({
        type: 'run_start',
        runId,
        runDir,
        mode: options.mode,
        model: modelName,
        thinkingLevel,
        representationId: representation.id,
        assistId: assist.id,
        totalTasks,
    });

    const recordResult = (result: GradedCaseResult, taskKey: string, index: number) => {
        results.push(result);
        appendFileSync(resultsPath, JSON.stringify(result) + '\n', 'utf8');
        options.onProgress?.(result);
        emitStream({
            type: 'task_done',
            runId,
            taskKey,
            index,
            totalTasks,
            result,
        });
    };

    try {
        // 1) 单题独立测（每题干净上下文）
        for (const caseItem of selectedStandalone) {
            if (options.signal?.aborted) {
                aborted = true;
                break;
            }
            taskCounter += 1;
            const taskKey = makeTaskKey(caseItem.id);
            activeTaskKey = taskKey;

            const world = buildBenchmarkWorld(caseItem.scene);
            const groundTruth = caseItem.evaluator.solve(world);
            const renderedWorldState = representation.render(world, {
                viewerTeamId: caseItem.scene.viewerTeamId,
                padding: caseItem.scene.heightPadding,
            });
            const userPrompt = buildSpatialBenchmarkTurnPrompt({
                renderedWorldState,
                representationId: representation.id,
                question: caseItem.question,
                answerKind: caseItem.answerKind,
                requiredClaims: caseItem.requiredClaims,
            });

            emitStream({
                type: 'task_start',
                runId,
                taskKey,
                caseId: caseItem.id,
                title: caseItem.title,
                index: taskCounter,
                totalTasks,
                systemPrompt,
                userPrompt,
            });

            let rawReply = '';
            let thinking: string[] = [];
            let usage = emptyUsage();
            let toolCalls: Array<{ toolName: string; args: unknown }> = [];
            let callRecords: AiCallRecord[] | undefined;
            let contextBytes = Buffer.byteLength(systemPrompt + userPrompt, 'utf8');

            if (options.mode === 'dry-run') {
                const startMs = performance.now();
                const mockThought = `[dry-run:${mockStrategy}] 离线推演 ${caseItem.id}：${groundTruth.summaryText}`;
                emitStream({ type: 'thinking_delta', runId, taskKey, delta: mockThought });
                rawReply = buildMockReply(caseItem, groundTruth, mockStrategy);
                emitStream({ type: 'text_delta', runId, taskKey, delta: rawReply });
                usage = { ...emptyUsage(), calls: 1, durationMs: Math.max(0, performance.now() - startMs) };
            } else {
                const tools = assist.createTools(world, caseItem.scene.viewerTeamId);
                const instrumented = createBenchmarkDeepSeekAgent(systemPrompt, tools, modelName, thinkingLevel);
                if (callLog) instrumented.setLog(callLog);
                instrumented.setStreamHandler(forwardAgentPayload(taskKey));
                try {
                    rawReply = await promptAgentWithTimeout(instrumented.agent, userPrompt, timeoutMs, options.signal);
                    callRecords = instrumented.takeTurnRecords();
                    usage = summarizeRecords(callRecords);
                    toolCalls = instrumented.takeToolCalls();
                    thinking = instrumented.takeThinking();
                    contextBytes = instrumented.getLastContextBytes() || contextBytes;
                } catch (error) {
                    rawReply = `[ERROR] ${error instanceof Error ? error.message : String(error)}`;
                    callRecords = instrumented.takeTurnRecords();
                    usage = summarizeRecords(callRecords);
                    toolCalls = instrumented.takeToolCalls();
                    thinking = instrumented.takeThinking();
                } finally {
                    instrumented.setStreamHandler(undefined);
                    instrumented.dispose();
                }
            }

            if (options.signal?.aborted) {
                aborted = true;
                break;
            }

            const graded = gradeReply({
                kind: 'standalone',
                task: caseItem,
                world,
                groundTruth,
                thinking,
                rawReply,
                representationId: representation.id,
                assistId: assist.id,
                model: modelName,
                worldStateBytes: Buffer.byteLength(renderedWorldState, 'utf8'),
                contextBytes,
                usage,
                toolCalls,
                callRecords,
            });
            recordResult(graded, taskKey, taskCounter);
        }

        // 2) 连续多轮测（同一会话累计上下文 + 脚本锚定推进世界）
        for (const scenario of selectedScenarios) {
            if (options.signal?.aborted) {
                aborted = true;
                break;
            }
            const world = buildBenchmarkWorld(scenario.initialScene);
            let instrumented: InstrumentedAgent | undefined;
            let cumulativeMockContextBytes = Buffer.byteLength(systemPrompt, 'utf8');

            if (options.mode === 'live') {
                const initialTools = assist.createTools(world, scenario.initialScene.viewerTeamId);
                instrumented = createBenchmarkDeepSeekAgent(systemPrompt, initialTools, modelName, thinkingLevel);
                if (callLog) instrumented.setLog(callLog);
            }

            try {
                for (const turn of scenario.turns) {
                    if (options.signal?.aborted) {
                        aborted = true;
                        break;
                    }
                    taskCounter += 1;
                    const taskKey = makeTaskKey(turn.task.id, scenario.id, turn.turnIndex);
                    activeTaskKey = taskKey;

                    if (turn.deltaBeforeTurn) {
                        applyWorldDelta(world, turn.deltaBeforeTurn);
                    }

                    const groundTruth = turn.task.evaluator.solve(world);
                    const renderedWorldState = representation.render(world, {
                        viewerTeamId: scenario.initialScene.viewerTeamId,
                        padding: scenario.initialScene.heightPadding,
                    });
                    const userPrompt = buildSpatialBenchmarkTurnPrompt({
                        renderedWorldState,
                        representationId: representation.id,
                        question: turn.task.question,
                        answerKind: turn.task.answerKind,
                        requiredClaims: turn.task.requiredClaims,
                        turnHeader: `连续战局「${scenario.title}」第 ${turn.turnIndex} / ${scenario.turns.length} 轮`,
                        deltaNarration: turn.deltaBeforeTurn?.narration,
                    });

                    emitStream({
                        type: 'task_start',
                        runId,
                        taskKey,
                        caseId: turn.task.id,
                        scenarioId: scenario.id,
                        turnIndex: turn.turnIndex,
                        title: `${scenario.title} · T${turn.turnIndex} ${turn.task.title}`,
                        index: taskCounter,
                        totalTasks,
                        systemPrompt,
                        userPrompt,
                    });

                    let rawReply = '';
                    let thinking: string[] = [];
                    let usage = emptyUsage();
                    let toolCalls: Array<{ toolName: string; args: unknown }> = [];
                    let callRecords: AiCallRecord[] | undefined;
                    cumulativeMockContextBytes += Buffer.byteLength(userPrompt, 'utf8');
                    let contextBytes = cumulativeMockContextBytes;

                    if (options.mode === 'dry-run') {
                        const startMs = performance.now();
                        const mockThought = `[dry-run:${mockStrategy}] 离线推演 ${scenario.id}#T${turn.turnIndex}：${groundTruth.summaryText}`;
                        emitStream({ type: 'thinking_delta', runId, taskKey, delta: mockThought });
                        rawReply = buildMockReply(turn.task, groundTruth, mockStrategy);
                        emitStream({ type: 'text_delta', runId, taskKey, delta: rawReply });
                        cumulativeMockContextBytes += Buffer.byteLength(rawReply, 'utf8');
                        usage = { ...emptyUsage(), calls: 1, durationMs: Math.max(0, performance.now() - startMs) };
                    } else if (instrumented) {
                        instrumented.setStreamHandler(forwardAgentPayload(taskKey));
                        try {
                            rawReply = await promptAgentWithTimeout(instrumented.agent, userPrompt, timeoutMs, options.signal);
                            callRecords = instrumented.takeTurnRecords();
                            usage = summarizeRecords(callRecords);
                            toolCalls = instrumented.takeToolCalls();
                            thinking = instrumented.takeThinking();
                            contextBytes = instrumented.getLastContextBytes() || contextBytes;
                        } catch (error) {
                            rawReply = `[ERROR] ${error instanceof Error ? error.message : String(error)}`;
                            callRecords = instrumented.takeTurnRecords();
                            usage = summarizeRecords(callRecords);
                            toolCalls = instrumented.takeToolCalls();
                            thinking = instrumented.takeThinking();
                        } finally {
                            instrumented.setStreamHandler(undefined);
                        }
                    }

                    if (options.signal?.aborted) {
                        aborted = true;
                        break;
                    }

                    const graded = gradeReply({
                        kind: 'continuous_turn',
                        task: turn.task,
                        world,
                        groundTruth,
                        thinking,
                        rawReply,
                        representationId: representation.id,
                        assistId: assist.id,
                        model: modelName,
                        worldStateBytes: Buffer.byteLength(renderedWorldState, 'utf8'),
                        contextBytes,
                        usage,
                        toolCalls,
                        callRecords,
                        scenarioId: scenario.id,
                        turnIndex: turn.turnIndex,
                    });
                    recordResult(graded, taskKey, taskCounter);
                }
            } finally {
                instrumented?.dispose();
            }
        }
    } finally {
        if (callLog) {
            const totalCalls = results.reduce((s, r) => s + r.usage.calls, 0);
            const failedCalls = results.reduce((s, r) => s + r.usage.failedCalls, 0);
            const totalTokens = results.reduce((s, r) => s + r.usage.totalTokens, 0);
            const outputTokens = results.reduce((s, r) => s + r.usage.outputTokens, 0);
            const totalDurationMs = results.reduce((s, r) => s + r.usage.durationMs, 0);
            callLog.close({
                calls: totalCalls,
                failedCalls,
                missingUsageCalls: 0,
                totalTokens,
                outputTokens,
                totalDurationMs,
                averageDurationMs: totalCalls > 0 ? totalDurationMs / totalCalls : 0,
                outputTokensPerSecond: totalDurationMs > 0 ? outputTokens / (totalDurationMs / 1000) : 0,
            });
        }
    }

    const summary = buildBenchmarkSummary(meta, results);
    writeBenchmarkRunReport(runDir, summary, results);
    emitStream({
        type: 'run_done',
        runId,
        runDir,
        aborted,
        summary,
    });
    return { runId, runDir, aborted, summary, results };
}
