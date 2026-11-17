// 一次场景运行：先集中投骰，再按固定指令各请求一次。
import { execSync } from 'node:child_process';
import type { Message, ToolResultMessage } from '@earendil-works/pi-ai';
import { encodeDice, encodeOperations } from '../protocols/encode.js';
import { FixedDice } from '../dice/fixedDice.js';
import { hashJson, oracleEnvelope, publicScript, type LoadedScene } from '../fixtures/index.js';
import { RunStore, secretValues } from '../log/runStore.js';
import { executeResponse, type ExecutionMemory } from '../protocols/executeResponse.js';
import { protocolText, toolsFor } from '../protocols/tools.js';
import type { FailureCategory, ProtocolId } from '../types.js';
import { diffState, viewState, type StateDiff } from '../stateView.js';
import { createDeepSeekClient, type ModelClient, type ModelTurn } from './modelClient.js';

// 运行限额。
export interface RunLimits {
    // 真实模型请求上限。
    maxRequests: number;
    // 单次输出 token 上限。
    maxOutputTokens: number;
    // 单次请求超时。
    timeoutMs: number;
}

// 运行选项。
export interface RunOptions {
    // 场景。
    scene: LoadedScene;
    // 协议。
    protocol: ProtocolId;
    // 重复编号。
    repeat: number;
    // 日志根目录。
    logRoot: string;
    // 是否请求真实模型。
    live: boolean;
    // 限额。
    limits: RunLimits;
    // 可注入客户端；真实运行不传。
    client?: ModelClient;
    // 预先指定运行编号。
    runId?: string;
}

// 运行报告。
export interface BenchmarkReport {
    // 运行编号。
    runId: string;
    // 目录。
    directory: string;
    // 是否请求了真实模型。
    live: boolean;
    // 人工轨迹或脚本客户端不能当作模型成绩。
    countsAsModelScore: boolean;
    // 完成状态。
    status: 'success' | 'failed' | 'infrastructure_failure';
    // 场景。
    sceneId: string;
    // 协议。
    protocol: ProtocolId;
    // 真实模型请求数。脚本回放不计入。
    requests: number;
    // 离线脚本回合数，不是 API 请求。
    scriptedTurns: number;
    // 第一处失败。
    failure?: { category: FailureCategory; message: string; operationId?: string; instructionId?: string; eventId?: number; diffs?: StateDiff[] };
    // 用量是否完整。
    usageAvailable: boolean;
    // 费用是否只是估算。
    costEstimated: boolean;
    // 估算金额。
    estimatedCostUsd?: number;
    // 耗时。
    durationMs: number;
}

// 执行一场。日志目录在第一次模型请求前创建。
export async function runBenchmark(options: RunOptions): Promise<BenchmarkReport> {
    const started = performance.now();
    const script = publicScript(options.scene);
    const oracle = oracleEnvelope(options.scene);
    const client = options.client ?? (options.live ? createDeepSeekClient(options.limits) : undefined);
    if (options.live && !client) throw new Error('真实运行缺少模型客户端');
    const store = new RunStore(options.logRoot, {
        runId: options.runId, sceneId: options.scene.sceneId, sceneVersion: options.scene.sceneVersion,
        protocol: options.protocol, repeat: options.repeat, live: options.live,
        publicHash: hashJson(script), oracleHash: hashJson(oracle),
        instructionIds: script.instructions.map(item => item.id),
        model: client?.config ?? { provider: 'none', model: 'human-or-scripted', live: false },
        limits: options.limits, workspace: workspaceFingerprint(), startedAt: new Date().toISOString(),
    }, secretValues());
    store.writeJson('public.json', script);
    store.writeJson('oracle.json', oracle);
    const report: BenchmarkReport = {
        runId: store.runId, directory: store.directory, live: options.live, countsAsModelScore: options.live,
        status: 'failed', sceneId: options.scene.sceneId, protocol: options.protocol, requests: 0, scriptedTurns: 0,
        usageAvailable: false, costEstimated: false, durationMs: 0,
    };
    const lines = [`# ${options.scene.sceneId} / ${options.protocol}`, ''];
    try {
        const world = options.scene.createWorld();
        const dice = new FixedDice(options.scene.dice);
        const memory: ExecutionMemory = { locked: false, seen: new Set() };
        const messages: Message[] = [];
        const systemPrompt = [
            '你是确定战斗任务的结算 Agent。遵循本次场景规则，不引入其他游戏规则，不自行选择战术。',
            '你收到的都是游戏事实、规则、已确认工具结果与当前指令，不包含标准答案。',
            '若为 prepare：正常调用 roll_dice，集中投出清单中全部事件。eventId 只说明游戏用途；不要编造点数，不修改世界，不重复投骰。',
            '若为 execute：必须在一次模型往返、同一条助手响应内完成当前指令的全部内容。用准备阶段已返回的对应骰子结果推演，完整输出实现当前指令所需的全部工具调用和结算。',
            'execute 阶段的工具在整条响应结束后才按序执行。请先推演前序操作后的状态，在同一响应内继续输出后续操作，不等待中间工具返回。执行器遇到错误会停止后续操作。',
            '完成条件是当前指令要求的全部行动及其必要结算均已完整输出。完成一个 Operation 或调用 commit_operation 只结束该操作；当前指令还有内容时，必须在同一响应中继续，直到整条指令完成。不能等待下一次模型请求补写，也不能只在分析中提到后续行动。',
            '同一响应允许多个 Operation。费用、伤害、状态和即时被动放在所属操作内，移动与移动消耗放在同一操作内。',
            '不得执行下一条指令或更改目标、路径、行动顺序。不输出分析、计算过程或完成后的额外总结。操作失败后停止。',
            '本场公共规则：', script.rules,
            '初始单位：', JSON.stringify(script.units),
            '本次协议：', protocolText(options.protocol),
        ].join('\n');
        const prepareUser = [
            '当前阶段：prepare',
            '只调用 roll_dice，投出下面每一个事件恰好一次。不要修改世界，不要提前执行后续指令。',
            '投骰清单：', JSON.stringify(script.dice),
            '后续指令尚未授权，只用于核对事件用途：',
            script.instructions.map(item => item.id + ' ' + item.operationIds.join(',')).join('\n'),
        ].join('\n');
        const prepareTurn = await request(client, options, report, store, systemPrompt, messages, prepareUser, 'prepare');
        messages.push({ role: 'user', content: prepareUser, timestamp: Date.now() });
        if (prepareTurn?.message) messages.push(prepareTurn.message);
        const prepareExec = executeResponse({
            protocol: options.protocol, phase: 'prepare', world, dice, calls: prepareTurn?.toolCalls ?? [],
            allowedOperationIds: [], memory, stopReason: prepareTurn?.stopReason,
        });
        recordExecution(store, prepareExec);
        appendToolResults(messages, collapseCalls(prepareExec.calls));
        if (prepareExec.failure) return finish(store, report, lines, started, prepareExec.failure);
        const missing = dice.missing();
        if (missing.length) return finish(store, report, lines, started, { category: 'dice', message: '漏投：' + missing.join(',') });
        const confirmedDice = prepareExec.calls.filter(call => call.name === 'roll_dice' && !call.isError).map(call => call.result);
        for (const instruction of script.instructions) {
            if (memory.locked) break;
            const user = [
                '当前阶段：execute',
                '当前已确认状态：', JSON.stringify(viewState(world)),
                '已确认投骰：', JSON.stringify(confirmedDice),
                '当前指令及允许的 Operation ID：' + instruction.operationIds.join(','),
                instruction.text,
                '请在本次模型往返的同一条响应内完成以上指令的全部内容，输出所有必要的工具调用和结算。每完成一个 Operation 后继续处理当前指令剩余内容，直到整条指令完成；不要等待中间工具返回或下一次请求。',
            ].join('\n');
            store.append('instruction_start', { instructionId: instruction.id, operationIds: instruction.operationIds });
            const turn = await request(client, options, report, store, systemPrompt, messages, user, 'execute', instruction.id);
            messages.push({ role: 'user', content: user, timestamp: Date.now() });
            if (turn?.message) messages.push(turn.message);
            const executed = executeResponse({
                protocol: options.protocol, phase: 'execute', world, dice, calls: turn?.toolCalls ?? [],
                allowedOperationIds: instruction.operationIds, memory,
                expect: id => options.scene.expectations[id], stopReason: turn?.stopReason,
            });
            recordExecution(store, executed);
            appendToolResults(messages, collapseCalls(executed.calls));
            for (const outcome of executed.outcomes) {
                if (outcome.status === 'committed') lines.push('- ' + outcome.id + ' 已提交：' + (options.scene.operations.find(item => item.id === outcome.id)?.summary ?? outcome.id));
            }
            store.append('state_snapshot', { instructionId: instruction.id, state: viewState(world) });
            if (executed.failure) return finish(store, report, lines, started, { ...executed.failure, instructionId: instruction.id });
            if (executed.committedIds.join(',') !== instruction.operationIds.join(',')) {
                return finish(store, report, lines, started, { category: 'incomplete', message: '指令未完整提交：' + instruction.id, instructionId: instruction.id });
            }
        }
        const finalDiffs = diffState(viewState(world), options.scene.expectations[options.scene.operations.at(-1)!.id]!);
        if (finalDiffs.length) return finish(store, report, lines, started, { category: 'rule_inference', message: '最终状态不一致', diffs: finalDiffs });
        report.status = 'success';
        return finish(store, report, lines, started);
    } catch (error) {
        report.status = 'infrastructure_failure';
        return finish(store, report, lines, started, { category: 'infrastructure', message: error instanceof Error ? error.message : String(error) });
    }
}

// 发起一次模型请求；没有客户端时使用场景里的人工调用。
async function request(client: ModelClient | undefined, options: RunOptions, report: BenchmarkReport, store: RunStore, systemPrompt: string, messages: Message[], user: string, phase: 'prepare' | 'execute', instructionId?: string): Promise<ModelTurn | undefined> {
    if (report.requests >= options.limits.maxRequests) throw new Error('达到请求上限');
    const tools = toolsFor(options.protocol, phase);
    store.append('model_request', { phase, instructionId, systemPrompt, messages, tools, user, requestIndex: report.requests + 1 });
    if (!client) {
        report.scriptedTurns += 1;
        const toolCalls = phase === 'prepare'
            ? encodeDice(publicScript(options.scene).dice)
            : encodeOperations(options.protocol, options.scene.operations.filter(operation => options.scene.instructions.find(item => item.id === instructionId)?.operationIds.includes(operation.id)));
        store.append('model_response', { phase, instructionId, stopReason: 'stop', toolCalls, scripted: true, countsAsModelScore: false });
        return { stopReason: 'stop', text: '', toolCalls };
    }
    const turn = await client.complete({ phase, instructionId, systemPrompt, messages, tools, user });
    report.requests += 1;
    report.usageAvailable = (report.requests === 1 || report.usageAvailable) && Boolean(turn.usage);
    if (options.live) process.stderr.write(`request ${report.requests} ${phase}${instructionId ? ' ' + instructionId : ''}\n`);
    if (turn.estimatedCostUsd !== undefined) {
        report.estimatedCostUsd = (report.estimatedCostUsd ?? 0) + turn.estimatedCostUsd;
        report.costEstimated = true;
    }
    store.append('model_response', {
        phase, instructionId, stopReason: turn.stopReason, text: turn.text, thinking: turn.thinking ?? null,
        toolCalls: turn.toolCalls, usage: turn.usage ?? null, estimatedCostUsd: turn.estimatedCostUsd ?? null,
        providerBilled: turn.providerBilled === true, errorMessage: turn.errorMessage ?? null,
    });
    if (turn.stopReason === 'error' || turn.stopReason === 'aborted') throw new Error(turn.errorMessage || '模型请求失败：' + turn.stopReason);
    return turn;
}

// 同一个模型工具调用只回传一条结果。
function collapseCalls(calls: { toolCallId: string; name: string; isError: boolean; result: unknown }[]): { toolCallId: string; name: string; isError: boolean; result: unknown }[] {
    const grouped = new Map<string, { toolCallId: string; name: string; isError: boolean; result: unknown[] }>();
    for (const call of calls) {
        const existing = grouped.get(call.toolCallId);
        if (!existing) grouped.set(call.toolCallId, { toolCallId: call.toolCallId, name: call.name, isError: call.isError, result: [call.result] });
        else { existing.result.push(call.result); existing.isError = existing.isError || call.isError; }
    }
    return [...grouped.values()];
}

// 把工具结果接回对话，供下一条指令阅读。
function appendToolResults(messages: Message[], calls: { toolCallId: string; name: string; isError: boolean; result: unknown }[]): void {
    for (const call of calls) {
        const result: ToolResultMessage = {
            role: 'toolResult', toolCallId: call.toolCallId, toolName: call.name, isError: call.isError,
            content: [{ type: 'text', text: JSON.stringify(call.result) }], timestamp: Date.now(),
        };
        messages.push(result);
    }
}

// 记录执行细节。
function recordExecution(store: RunStore, result: ReturnType<typeof executeResponse>): void {
    for (const call of result.calls) store.append('tool_result', { ...call });
    for (const outcome of result.outcomes) store.append('operation_' + outcome.status, { ...outcome });
}

// 写完报告并返回。
function finish(store: RunStore, report: BenchmarkReport, lines: string[], started: number, failure?: BenchmarkReport['failure']): BenchmarkReport {
    report.durationMs = Math.max(0, performance.now() - started);
    if (failure) {
        report.failure = failure;
        report.status = failure.category === 'infrastructure' ? 'infrastructure_failure' : 'failed';
        const eventId = store.append('failure', { ...failure });
        report.failure.eventId = eventId;
    }
    if (!report.live) report.countsAsModelScore = false;
    if (report.live && !report.usageAvailable) report.estimatedCostUsd = undefined;
    lines.push('', report.status === 'success' ? '整场提交完成。' : '停止：' + (failure?.message ?? report.status));
    lines.push('真实请求数：' + report.requests + '；离线脚本回合：' + report.scriptedTurns);
    lines.push('用量' + (report.usageAvailable ? '已由接口提供。' : '未完整提供，不能按零成本计算。'));
    lines.push(report.costEstimated ? '费用是目录估算，不是账单实付。' : '没有可用的费用估算。');
    lines.push('单次样本只验证环境，不能据此比较协议或模型。');
    store.writeJson('report.json', report);
    store.writeText('report.md', lines.join('\n') + '\n');
    store.writeText('battle.md', lines.join('\n') + '\n');
    store.append('run_end', { status: report.status, requests: report.requests });
    return report;
}

// 记录代码版本和工作区差异指纹，不读取密钥文件。
function workspaceFingerprint(): Record<string, string> {
    const read = (command: string) => {
        try { return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return 'unavailable'; }
    };
    return { commit: read('git rev-parse HEAD'), status: read('git status --short'), diffHash: read('git diff HEAD | git hash-object --stdin') };
}
