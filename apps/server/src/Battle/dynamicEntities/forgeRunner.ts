import type { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import { arr, compile, obj, oneOf, opt, type Static } from '@earendil-works/pi-schema';
import { text } from '../encounters/entitySchemas.js';
import { jsonResult } from '../../Agent/tools/toolHelpers.js';
import { buildForgeAgentPrompt } from '../../Agent/prompts/forgeAgentPrompt.js';
import type { BalanceScale, World } from '../World/World.js';
import { forgeFallbackPrompt, forgeRetryPrompt } from '../../Agent/prompts/forgeFallbackPrompt.js';
import { resolveMissingPortrait } from './portraitResolver.js';
import type { PortraitResolver } from './types.js';
import { registerBlueprint, validateBlueprints } from './state.js';
import { blueprintPoolSchema, type DynamicEntitiesState, type BlueprintPoolInput } from './types.js';
import { unitSummary, skillSummary, itemSummary, equipmentSummary } from './summaries.js';

type ForgeAgent = Pick<Agent, 'prompt' | 'abort' | 'finishTurn' | 'toolExecution'>;
export interface ForgeOptions {
    portraitResolver?: PortraitResolver;
    forgeAgentFactory?: (systemPrompt: string, tools: AgentTool[]) => ForgeAgent;
    forgeSystemPrompt?: string;
    timeoutMs?: number;
}
const requestsSchema = obj({ requests: arr(obj({
    kind: oneOf(['unit', 'skill', 'equipment', 'item']), brief: text, powerHint: opt(text), suggestedKey: opt(text),
}), { minItems: 1, maxItems: 4 }) });
const validator = compile(requestsSchema);

function storeBatch(state: DynamicEntitiesState, batch: BlueprintPoolInput) {
    const pool = state.blueprints;
    const results = [];
    for (const unit of batch.units ?? []) results.push({ ...unitSummary(unit), kind: 'unit', blueprintKey: registerBlueprint(pool.units, unit) });
    for (const skill of batch.skills ?? []) results.push({ ...skillSummary(skill), kind: 'skill', blueprintKey: registerBlueprint(pool.skills, skill) });
    for (const item of batch.items ?? []) results.push({ ...itemSummary(item), kind: 'item', blueprintKey: registerBlueprint(pool.items, item) });
    for (const eq of batch.equipments ?? []) results.push({ ...equipmentSummary(eq), kind: 'equipment', blueprintKey: registerBlueprint(pool.equipments, eq) });
    return results.map(({ key, ...summary }) => summary);
}

type ForgeRequest = Static<typeof requestsSchema>['requests'][number];

function createSubmission(requests: ForgeRequest[]) {
    let batch: BlueprintPoolInput | undefined;
    let active = true;
    let feedback = '';
    const tool: AgentTool<typeof blueprintPoolSchema> = {
        name: 'submit_blueprints', label: '提交蓝图', description: '一次提交全部所需蓝图', parameters: blueprintPoolSchema,
        async execute(_, input) {
            if (!active || batch) throw new Error('本次提交已关闭');
            try {
                validateBlueprints(input);
                for (const kind of ['unit', 'skill', 'item', 'equipment'] as const) {
                    const expected = requests.filter(request => request.kind === kind).length;
                    if ((input[`${kind}s`]?.length ?? 0) !== expected) throw new Error(kind + ' 蓝图数量与请求不符');
                }
                batch = structuredClone(input);
                return jsonResult({ accepted: true });
            } catch (error) {
                feedback = String(error);
                throw error;
            }
        },
    };
    return { tool, get batch() { return batch; }, get feedback() { return feedback; }, close() { active = false; } };
}

async function runForge(requests: ForgeRequest[], options: ForgeOptions, parent?: AbortSignal, balanceScale?: BalanceScale) {
    if (!options.forgeAgentFactory) throw new Error('缺少 Forge Agent 工厂');
    const submission = createSubmission(requests);
    const agent = options.forgeAgentFactory(options.forgeSystemPrompt ?? forgeFallbackPrompt, [submission.tool]);
    agent.toolExecution = 'sequential';
    agent.finishTurn = () => ({ action: 'end' });

    const clock = new AbortController();
    const timer = setTimeout(() => clock.abort(new Error('Forge Agent 锻造超时')), options.timeoutMs ?? 1_200_000);
    const stop = parent ? AbortSignal.any([parent, clock.signal]) : clock.signal;
    let rejectRun!: (reason: unknown) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectRun = reject; });
    const abort = () => {
        submission.close();
        rejectRun(stop.reason);
        agent.abort();
    };
    stop.addEventListener('abort', abort, { once: true });
    try {
        let prompt = balanceScale ? JSON.stringify({ balanceScale, requests }) : JSON.stringify(requests);
        for (let turn = 0; turn < 3; turn++) {
            stop.throwIfAborted();
            await Promise.race([agent.prompt(prompt), cancelled]);
            stop.throwIfAborted();
            if (submission.batch) return submission.batch;
            prompt = submission.feedback || forgeRetryPrompt;
        }
        throw new Error(submission.feedback || 'Forge Agent 三轮内未提交有效蓝图');
    } finally {
        submission.close();
        clearTimeout(timer);
        stop.removeEventListener('abort', abort);
    }
}

export function createForgeBlueprintsTool(world: World, options: ForgeOptions = {}): AgentTool {
    const state = world.dynamicEntities;
    const resolvedOptions: ForgeOptions = {
        ...options,
        forgeSystemPrompt: options.forgeSystemPrompt ?? buildForgeAgentPrompt(),
    };
    const tool: AgentTool<typeof requestsSchema> = {
        name: 'forge_blueprints', label: '锻造蓝图', description: '批量锻造本场可用的实体蓝图', parameters: requestsSchema,
        async execute(_, args, signal) {
            signal?.throwIfAborted();
            if (!validator.check(args)) throw new Error('蓝图请求必须包含 1～4 项有效描述');
            if (!resolvedOptions.forgeAgentFactory) throw new Error('缺少 Forge Agent 工厂');
            if (state.forgeCallCount >= 12) throw new Error('本局锻造已达 12 次上限');
            state.forgeCallCount++;
            const batch = await runForge(args.requests, resolvedOptions, signal, world.balanceScale);
            signal?.throwIfAborted();
            const unitRequests = args.requests.filter(request => request.kind === 'unit');
            const forgedUnits = batch.units ?? [];
            for (let index = 0; index < forgedUnits.length; index++) {
                const unit = forgedUnits[index]!;
                await resolveMissingPortrait(unit, {
                    name: unit.name,
                    kind: 'unit',
                    description: unitRequests[index]?.brief,
                    portraitTags: unit.portraitTags,
                }, resolvedOptions.portraitResolver, signal);
            }
            signal?.throwIfAborted();
            return jsonResult({ blueprints: storeBatch(state, batch) });
        },
    };
    return tool;
}

export function formatForgeBlueprintsLabel(args: unknown): string {
    return validator.check(args)
        ? '锻造蓝图：' + args.requests.map(request => request.brief.slice(0, 24)).join('、')
        : '锻造蓝图';
}
