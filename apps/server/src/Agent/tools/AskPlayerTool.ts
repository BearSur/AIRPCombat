import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

export const MIN_ASK_OPTIONS = 2;
export const MAX_ASK_OPTIONS = 6;

export interface AskPlayerRequest {
    question: string;
    options: string[];
    multiSelect: boolean;
    minSelect: number;
    maxSelect: number;
    allowCustom: boolean;
}

export interface AskPlayerAnswer {
    selectedOptions: string[];
    customText?: string;
    answer: string;
}

export type AskPlayerHandler = (
    request: AskPlayerRequest,
    signal?: AbortSignal,
) => Promise<AskPlayerAnswer>;

const askPlayerKeys = ['question', 'options', 'multiSelect', 'minSelect', 'maxSelect', 'allowCustom'] as const;

function readOptionalBoolean(value: unknown, fieldName: string, defaultValue: boolean): boolean {
    if (value === undefined) return defaultValue;
    if (typeof value !== 'boolean') {
        throw new Error(`${fieldName} 必须是布尔值`);
    }
    return value;
}

function readOptionalPositiveInt(value: unknown, fieldName: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error(`${fieldName} 必须是大于等于 1 的整数`);
    }
    return value;
}

export function parseAskPlayerRequest(params: unknown): AskPlayerRequest {
    const input = readObject(params, askPlayerKeys);
    const question = readString(input.question, 'question');
    if (!Array.isArray(input.options) || input.options.length < MIN_ASK_OPTIONS || input.options.length > MAX_ASK_OPTIONS) {
        throw new Error(`options 必须包含 ${MIN_ASK_OPTIONS} 到 ${MAX_ASK_OPTIONS} 个非空选项`);
    }
    const options: string[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < input.options.length; index += 1) {
        const option = readString(input.options[index], `options[${index}]`);
        if (seen.has(option)) {
            throw new Error('options 中存在重复选项：' + option);
        }
        seen.add(option);
        options.push(option);
    }

    const multiSelect = readOptionalBoolean(input.multiSelect, 'multiSelect', false);
    const allowCustom = readOptionalBoolean(input.allowCustom, 'allowCustom', true);
    const rawMin = readOptionalPositiveInt(input.minSelect, 'minSelect');
    const rawMax = readOptionalPositiveInt(input.maxSelect, 'maxSelect');

    if (!multiSelect) {
        return {
            question,
            options,
            multiSelect: false,
            minSelect: 1,
            maxSelect: 1,
            allowCustom,
        };
    }

    const maxPossible = options.length + (allowCustom ? 1 : 0);
    const minSelect = rawMin ?? 1;
    const maxSelect = rawMax ?? options.length;
    if (minSelect > maxSelect) {
        throw new Error('minSelect 不能大于 maxSelect');
    }
    if (maxSelect > maxPossible) {
        throw new Error(`maxSelect 不能超过可选总数 ${maxPossible}`);
    }
    return {
        question,
        options,
        multiSelect: true,
        minSelect,
        maxSelect,
        allowCustom,
    };
}

export class AskPlayerTool implements AgentTool {
    public name = 'ask_player';
    public label = '询问玩家';
    public description = '仅在对战结算中途确需玩家表态时调用（例如触发了设为「每次询问」的反应、技能多分支/资源追加或场景交互二次抉择）。必须放在 execute_operations 之外调用：先提交前序已确定的 operation，再调用本工具暂停等待玩家选择，收到回复后继续结算。禁止用本工具代替玩家正常行动回合，禁止对已开启 AI 托管的角色提问。';
    public parameters: object = {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'options'],
        properties: {
            question: { ...stringParameter, description: '向玩家展示的纯文本问题与简明情境说明' },
            options: {
                type: 'array',
                minItems: MIN_ASK_OPTIONS,
                maxItems: MAX_ASK_OPTIONS,
                items: stringParameter,
                description: '提供给玩家的 2 至 6 个纯文本选项',
            },
            multiSelect: {
                type: 'boolean',
                description: '是否允许多选；默认 false（单选，玩家点击选项即刻提交）',
            },
            minSelect: {
                type: 'integer',
                minimum: 1,
                description: '多选时最少选择项数（默认 1）',
            },
            maxSelect: {
                type: 'integer',
                minimum: 1,
                description: '多选时最多选择项数（默认等于 options 数量）',
            },
            allowCustom: {
                type: 'boolean',
                description: '是否在选项末尾附加淡灰「其他想法…」自由输入槽位（默认 true）',
            },
        },
    };
    public executionMode: 'sequential' = 'sequential';

    constructor(private readonly handler: AskPlayerHandler) {}

    async execute(_toolCallId: string, params: unknown, signal?: AbortSignal): Promise<AgentToolResult> {
        signal?.throwIfAborted();
        const request = parseAskPlayerRequest(params);
        const result = await this.handler(request, signal);
        return jsonResult({
            answer: result.answer,
            selectedOptions: result.selectedOptions,
            ...(result.customText ? { customText: result.customText } : {}),
        });
    }
}
