import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';

export const MAX_REACTION_TARGET_UNITS = 4;

export interface DecisionAiReactionRequest {
    unitIds: string[];
    event: string;
}

export interface DecisionAiReactionSpeech {
    unitId: string;
    unitName: string;
    text: string;
    tone: string;
    targetUnitId?: string;
}

export interface DecisionAiReactionUnitResult {
    agentId: string;
    agentName: string;
    unitIds: string[];
    speeches: DecisionAiReactionSpeech[];
    attitude?: string;
    timedOut?: boolean;
    error?: string;
}

export interface DecisionAiReactionResponse {
    reactions: DecisionAiReactionUnitResult[];
    skipped?: { unitId: string; reason: string }[];
}

export type DecisionAiReactionHandler = (
    request: DecisionAiReactionRequest,
    signal?: AbortSignal,
) => Promise<DecisionAiReactionResponse>;

const reactionKeys = ['unitIds', 'event'] as const;

export function parseDecisionAiReactionRequest(params: unknown): DecisionAiReactionRequest {
    const input = readObject(params, reactionKeys);
    const rawIds = readStrings(input.unitIds, 'unitIds');
    if (rawIds.length === 0 || rawIds.length > MAX_REACTION_TARGET_UNITS) {
        throw new Error(`unitIds 必须包含 1 到 ${MAX_REACTION_TARGET_UNITS} 个单位 ID`);
    }
    const unitIds = [...new Set(rawIds)];
    const event = readString(input.event, 'event').trim();
    return { unitIds, event };
}

export class TriggerDecisionAiReactionTool implements AgentTool {
    public name = 'trigger_decision_ai_reaction';
    public label = '唤醒决策 AI 回话';
    public description = '主动唤醒一个或多个由独立决策 AI 管辖的存活单位进行回合外即时回话/表态（如回应玩家公开喊话、劝降、挑衅或头目倒下等重大转折）。严禁放进 execute_operations 内。被唤醒的决策 AI 只会公开发言（气泡）并返回简短态度，不会抢跑行动。不要在普通攻击掉血时频繁唤醒。';
    public executionMode: 'sequential' = 'sequential';
    public parameters: object = {
        type: 'object',
        additionalProperties: false,
        required: ['unitIds', 'event'],
        properties: {
            unitIds: {
                type: 'array',
                minItems: 1,
                maxItems: MAX_REACTION_TARGET_UNITS,
                items: stringParameter,
                description: '要唤醒回话的独立决策 AI 存活单位 ID 列表（最多 4 个；同编组自动合并，多编组并行回话）',
            },
            event: {
                ...stringParameter,
                description: '触发本次回话的简明现场事件或喊话内容（如“琳公开喊话劝和：交出赃物便不再追究”）',
            },
        },
    };

    constructor(private readonly handler: DecisionAiReactionHandler) {}

    public async execute(_toolCallId: string, params: unknown, signal?: AbortSignal): Promise<AgentToolResult> {
        signal?.throwIfAborted();
        const request = parseDecisionAiReactionRequest(params);
        const response = await this.handler(request, signal);
        return jsonResult(response);
    }
}
