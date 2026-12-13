import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { formatForgeBlueprintsLabel } from '../Battle/dynamicEntities/forgeRunner.js';
import type { MovementRecord } from '../Agent/tools/MoveUnitTool.js';
import type { BattleSpeech } from '../Agent/decisionAi/types.js';
export type { BattleSpeech, SpeechTone } from '../Agent/decisionAi/types.js';

export type NarrationTone = 'normal' | 'dmg' | 'heal' | 'react' | 'death' | 'miss';

export interface BattleNarration {
    text: string;
    actorId?: string;
    tone: NarrationTone;
    round?: number;
}

export interface ResourceDeltaRecord {
    unitId: string;
    resource: string;
    delta: number;
    before: number;
    current: number;
    max: number;
}

export interface BuffChangeRecord {
    unitId: string;
    kind: 'add' | 'remove';
    name: string;
}

export type ActivityScope = 'setup' | 'battle' | 'decision_ai' | 'assistant';

type ActivityMeta = { agentId?: string; agentName?: string };

export interface PendingPlayerQuestion {
    questionId: string;
    question: string;
    options: string[];
    multiSelect: boolean;
    minSelect: number;
    maxSelect: number;
    allowCustom: boolean;
}

type ScopedActivity =
    | { type: 'activity_start'; scope: ActivityScope; battleId?: string; actorId?: string | null; label?: string }
    | { type: 'activity_end'; scope: ActivityScope; battleId?: string; error?: string }
    | { type: 'thinking_delta'; scope: ActivityScope; battleId?: string; delta: string }
    | { type: 'text_delta'; scope: ActivityScope; battleId?: string; delta: string }
    | { type: 'tool_plan'; scope: ActivityScope; battleId?: string; toolCallId: string; toolName: string; label: string }
    | { type: 'tool_start'; scope: ActivityScope; battleId?: string; toolCallId: string; toolName: string; label: string }
    | {
        type: 'tool_end';
        scope: ActivityScope;
        battleId?: string;
        toolCallId: string;
        toolName: string;
        label: string;
        isError: boolean;
        summary?: string;
        durationMs?: number;
    };

export type BattleStreamEvent<TSnapshot = unknown> =
    | (ScopedActivity & ActivityMeta)
    | { type: 'unit_spoke'; battleId: string; speech: BattleSpeech }
    | {
        type: 'operation_committed';
        battleId: string;
        toolCallId: string;
        name: string;
        actorId: string | null;
        movements: MovementRecord[];
        resourceDeltas: ResourceDeltaRecord[];
        buffChanges: BuffChangeRecord[];
        narration?: BattleNarration;
        snapshot: TSnapshot;
    }
    | { type: 'question_asked'; battleId: string; question: PendingPlayerQuestion }
    | { type: 'question_answered'; battleId: string; questionId: string; answer: string }
    | { type: 'battle_sync'; battle: TSnapshot };

export type ActivityListener<TSnapshot = unknown> = (event: BattleStreamEvent<TSnapshot>) => void;

// 从尚未结束的 JSON 字符串中提取指定深度对象的首个已闭合字符串字段；只有当值的闭合引号出现后才返回解码结果，避免逐字闪烁。
export function extractClosedJsonStringField(partialJson: string, fieldName: string, targetDepth = 1): string | undefined {
    const keyToken = `"${fieldName}"`;
    let cursor = 0;
    let depth = 0;
    let inString = false;
    let escaped = false;

    while (cursor < partialJson.length) {
        const char = partialJson[cursor]!;
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            cursor += 1;
            continue;
        }
        if (char === '{') {
            depth += 1;
            cursor += 1;
            continue;
        }
        if (char === '}') {
            depth -= 1;
            cursor += 1;
            continue;
        }
        if (char === '"') {
            // 仅在目标对象深度匹配属性键，避免误匹配更深层 calls 数组内部的同名字段。
            if (depth === targetDepth && partialJson.startsWith(keyToken, cursor)) {
                let valueStart = cursor + keyToken.length;
                while (valueStart < partialJson.length && /\s/.test(partialJson[valueStart]!)) valueStart += 1;
                if (partialJson[valueStart] === ':') {
                    valueStart += 1;
                    while (valueStart < partialJson.length && /\s/.test(partialJson[valueStart]!)) valueStart += 1;
                    if (partialJson[valueStart] === '"') {
                        return readClosedJsonString(partialJson, valueStart);
                    }
                    return undefined;
                }
            }
            inString = true;
            cursor += 1;
            continue;
        }
        cursor += 1;
    }
    return undefined;
}

function readClosedJsonString(source: string, openQuoteIndex: number): string | undefined {
    let cursor = openQuoteIndex + 1;
    let escaped = false;
    while (cursor < source.length) {
        const char = source[cursor]!;
        if (escaped) {
            escaped = false;
        } else if (char === '\\') {
            escaped = true;
        } else if (char === '"') {
            const literal = source.slice(openQuoteIndex, cursor + 1);
            try {
                const parsed: unknown = JSON.parse(literal);
                return typeof parsed === 'string' && parsed.trim().length > 0 ? parsed : undefined;
            } catch {
                return undefined;
            }
        }
        cursor += 1;
    }
    return undefined;
}

export function formatToolLabel(toolName: string, args?: unknown): string {
    if (toolName === 'execute_operations') {
        const record = readRecord(args);
        if (Array.isArray(record?.operations) && record.operations.length > 0) {
            const firstName = readOptionalString(record.operations[0], 'name');
            if (record.operations.length === 1) return firstName ?? '执行战斗操作';
            return firstName ? `${firstName} 等 ${record.operations.length} 项操作` : `执行 ${record.operations.length} 项操作`;
        }
        const name = readOptionalString(args, 'name');
        return name ?? '执行战斗操作';
    }
    switch (toolName) {
        case 'preview_move_path': return '预查移动路径';
        case 'forge_blueprints': return formatForgeBlueprintsLabel(args);
        case 'set_surface_effect': return '设置地表';
        case 'remove_surface_effect': return '擦除地表';
        case 'spawn_prop': return '生成物件';
        case 'update_prop': return '更新物件';
        case 'remove_prop': return '移除物件';
        case 'spawn_unit': return '召唤单位';
        case 'remove_unit': return '单位退场';
        case 'transform_unit': return '切换形态';
        case 'grant_from_blueprint': return '赋予技能或物件';
        case 'remove_unit_entity': return '移除技能或物件';
        case 'speak': return '角色发言';
        case 'issue_command': return '下达战术指令';
        case 'trigger_decision_ai_reaction': return '唤醒决策 AI 回话';
        case 'roll_dice': return '掷骰判定';
        case 'get_world_state': return '读取战场状态';
        case 'get_map_region': return '查询地图地形';
        case 'issue_player_command': return '下达玩家指令';
        case 'issue_god_command': return '执行上帝指令';
        case 'set_unit_control': return '调整单位托管';
        case 'set_reaction_policy': return '调整反应策略';
        case 'query_area_targets': return '查询范围目标';
        case 'get_units': return '查询单位信息';
        case 'get_battle_state': return '查询回合状态';
        case 'declare_player_actions': return '登记玩家行动计划';
        case 'ask_player': return '询问玩家';
        case 'submit_encounter': {
            const title = readOptionalString(args, 'title');
            return title ? `生成战场：${title}` : '生成开战配置';
        }
        default: return toolName;
    }
}

export function summarizeToolResult(toolName: string, result: unknown, isError: boolean): string | undefined {
    const details = readRecord(readRecord(result)?.details);
    if (toolName === 'issue_command' && details?.ok === false) return '裁判拒绝：' + (details.error ?? '原因未知');
    if (isError) {
        if (typeof details?.error === 'string' && details.error.trim()) return details.error;
        const content = readRecord(result)?.content;
        if (Array.isArray(content)) {
            const text = content
                .filter((block): block is { type: 'text'; text: string } => readRecord(block)?.type === 'text' && typeof readRecord(block)?.text === 'string')
                .map(block => block.text)
                .join('\n')
                .trim();
            if (text) return text.slice(0, 140);
        }
        return '执行失败';
    }
    if (toolName === 'issue_command' && details?.ok === true) return '指令已执行';
    if (toolName === 'speak') {
        const text = readOptionalString(details?.speech, 'text');
        return text && Array.from(text).slice(0, 60).join('');
    }
    if (toolName === 'preview_move_path' && details) {
        return details.reachable ? `可达，消耗 ${details.moveCost} MOVE` : `不可达：${details.blockedReason ?? '路径受阻'}`;
    }
    if (toolName === 'roll_dice' && details) {
        if (Array.isArray(details.groups)) {
            return details.groups
                .map(group => {
                    const item = readRecord(group);
                    if (!item || typeof item.id !== 'string' || typeof item.total !== 'number') return null;
                    return `${item.id}=${item.total}`;
                })
                .filter((entry): entry is string => entry !== null)
                .join(' · ');
        }
        if (typeof details.total === 'number') {
            return `结果 ${details.total}`;
        }
    }
    if (toolName === 'execute_operations' && details) {
        if (details.status === 'committed' && Array.isArray(details.operations)) {
            const narrations = details.operations
                .map(entry => readOptionalString(entry, 'narration'))
                .filter((text): text is string => Boolean(text));
            if (narrations.length > 0) return narrations.join(' ');
            return details.operations.length > 1 ? `已提交 ${details.operations.length} 项操作` : '已提交';
        }
        if ((details.status === 'rolled_back' || details.status === 'partial') && typeof details.error === 'string') {
            return '已回滚：' + details.error;
        }
    }
    if (toolName === 'ask_player' && details && typeof details.answer === 'string' && details.answer.trim()) {
        return `玩家回复：${details.answer.trim().slice(0, 80)}`;
    }
    if (toolName === 'submit_encounter') {
        return '开战配置已就绪';
    }
    return undefined;
}

export function deriveNarrationTone(
    resourceDeltas: readonly ResourceDeltaRecord[],
    buffChanges: readonly BuffChangeRecord[],
    movements: readonly MovementRecord[],
): NarrationTone {
    const hasDeath = resourceDeltas.some(entry => entry.resource === 'HP' && entry.before > 0 && entry.current <= 0);
    if (hasDeath) return 'death';
    const hasReaction = resourceDeltas.some(entry => entry.resource === 'REACTION' && entry.delta < 0);
    if (hasReaction) return 'react';
    const hasDamage = resourceDeltas.some(entry => entry.resource === 'HP' && entry.delta < 0);
    if (hasDamage) return 'dmg';
    const hasHeal = resourceDeltas.some(entry => entry.resource === 'HP' && entry.delta > 0);
    if (hasHeal) return 'heal';
    if (resourceDeltas.some(entry => entry.resource === 'SHIELD' && entry.delta !== 0)) return 'normal';
    const spentAction = resourceDeltas.some(entry => (entry.resource === 'ACTION' || entry.resource === 'BONUS_ACTION') && entry.delta < 0);
    if (spentAction && buffChanges.length === 0 && movements.length === 0) return 'miss';
    return 'normal';
}

export function deriveOperationActorId(
    fallbackUnitId: string | null,
    resourceDeltas: readonly ResourceDeltaRecord[],
    movements: readonly MovementRecord[],
): string | null {
    const reactionSpender = resourceDeltas.find(entry => entry.resource === 'REACTION' && entry.delta < 0);
    if (reactionSpender) return reactionSpender.unitId;
    const actionSpenders = new Set(
        resourceDeltas
            .filter(entry => (entry.resource === 'ACTION' || entry.resource === 'BONUS_ACTION' || entry.resource === 'MOVE') && entry.delta < 0)
            .map(entry => entry.unitId),
    );
    if (actionSpenders.size === 1) return [...actionSpenders][0]!;
    if (fallbackUnitId) return fallbackUnitId;
    if (movements.length === 1) return movements[0]!.unitId;
    return null;
}

interface PendingStreamToolCall {
    toolCallId: string;
    toolName: string;
    argumentsBuffer: string;
    keyTokenSeen: boolean;
    emittedLabel: string | undefined;
}

// 将底层 AgentEvent 转换为面向 UI 的精简实时活动流（不含内部大块世界数据）。
export function createAgentActivityForwarder<TSnapshot = unknown>(
    scope: ActivityScope,
    emit: ActivityListener<TSnapshot>,
    battleId?: string,
    meta?: ActivityMeta,
): (event: AgentEvent) => void {
    const context = { scope, battleId, ...(scope === 'decision_ai' && meta) };
    const labelFor = (name: string, args?: unknown) => formatToolLabel(name, args);
    const streamingCalls = new Map<number, PendingStreamToolCall>();
    const knownLabels = new Map<string, string>();

    const emitPlan = (call: PendingStreamToolCall, label: string) => {
        if (call.emittedLabel === label) return;
        call.emittedLabel = label;
        knownLabels.set(call.toolCallId, label);
        emit({ type: 'tool_plan', ...context, toolCallId: call.toolCallId, toolName: call.toolName, label });
    };

    return event => {
        if (event.type === 'message_start') {
            streamingCalls.clear();
            return;
        }
        if (event.type === 'message_update') {
            const assistantEvent = event.assistantMessageEvent;
            if (assistantEvent.type === 'thinking_delta' && assistantEvent.delta) {
                emit({ type: 'thinking_delta', ...context, delta: assistantEvent.delta });
                return;
            }
            if (assistantEvent.type === 'text_delta' && assistantEvent.delta) {
                emit({ type: 'text_delta', ...context, delta: assistantEvent.delta });
                return;
            }
            if (assistantEvent.type === 'toolcall_start') {
                const block = assistantEvent.partial.content[assistantEvent.contentIndex];
                if (block?.type !== 'toolCall') return;
                const pending: PendingStreamToolCall = {
                    toolCallId: block.id || `${scope}-call-${assistantEvent.contentIndex}`,
                    toolName: block.name,
                    argumentsBuffer: '',
                    keyTokenSeen: false,
                    emittedLabel: undefined,
                };
                streamingCalls.set(assistantEvent.contentIndex, pending);
                if (pending.toolName && pending.toolName !== 'execute_operations' && pending.toolName !== 'submit_encounter') {
                    emitPlan(pending, labelFor(pending.toolName));
                }
                return;
            }
            if (assistantEvent.type === 'toolcall_delta') {
                let pending = streamingCalls.get(assistantEvent.contentIndex);
                const block = assistantEvent.partial.content[assistantEvent.contentIndex];
                if (!pending && block?.type === 'toolCall') {
                    pending = {
                        toolCallId: block.id || `${scope}-call-${assistantEvent.contentIndex}`,
                        toolName: block.name,
                        argumentsBuffer: '',
                        keyTokenSeen: false,
                        emittedLabel: undefined,
                    };
                    streamingCalls.set(assistantEvent.contentIndex, pending);
                }
                if (!pending) return;
                if (block?.type === 'toolCall') {
                    if (block.id) pending.toolCallId = block.id;
                    if (block.name) pending.toolName = block.name;
                }
                if (pending.emittedLabel) return;
                const prevLength = pending.argumentsBuffer.length;
                pending.argumentsBuffer += assistantEvent.delta;
                if (pending.toolName === 'execute_operations' || pending.toolName === 'submit_encounter') {
                    const keyToken = pending.toolName === 'execute_operations' ? '"name"' : '"title"';
                    if (!pending.keyTokenSeen) {
                        const searchStart = Math.max(0, prevLength - keyToken.length);
                        if (pending.argumentsBuffer.indexOf(keyToken, searchStart) !== -1) {
                            pending.keyTokenSeen = true;
                        }
                    }
                    if (!pending.keyTokenSeen || !assistantEvent.delta.includes('"')) return;
                    if (pending.toolName === 'execute_operations') {
                        const extractedName = extractClosedJsonStringField(pending.argumentsBuffer, 'name', 2);
                        if (extractedName) {
                            pending.argumentsBuffer = '';
                            emitPlan(pending, extractedName);
                        }
                    } else {
                        const extractedTitle = extractClosedJsonStringField(pending.argumentsBuffer, 'title');
                        if (extractedTitle) {
                            pending.argumentsBuffer = '';
                            emitPlan(pending, `生成战场：${extractedTitle}`);
                        }
                    }
                } else if (pending.toolName) {
                    pending.argumentsBuffer = '';
                    emitPlan(pending, labelFor(pending.toolName));
                }
                return;
            }
            if (assistantEvent.type === 'toolcall_end') {
                const toolCall = assistantEvent.toolCall;
                const pending = streamingCalls.get(assistantEvent.contentIndex) ?? {
                    toolCallId: toolCall.id,
                    toolName: toolCall.name,
                    argumentsBuffer: '',
                    keyTokenSeen: false,
                    emittedLabel: undefined,
                };
                pending.toolCallId = toolCall.id;
                pending.toolName = toolCall.name;
                emitPlan(pending, labelFor(toolCall.name, toolCall.arguments));
                streamingCalls.delete(assistantEvent.contentIndex);
                return;
            }
            return;
        }
        if (event.type === 'tool_execution_start') {
            const label = labelFor(event.toolName, event.args);
            knownLabels.set(event.toolCallId, label);
            emit({ type: 'tool_start', ...context, toolCallId: event.toolCallId, toolName: event.toolName, label });
            return;
        }
        if (event.type === 'tool_execution_end') {
            const label = knownLabels.get(event.toolCallId) ?? labelFor(event.toolName);
            knownLabels.delete(event.toolCallId);
            emit({
                type: 'tool_end',
                ...context,
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                label,
                isError: event.isError,
                summary: summarizeToolResult(event.toolName, event.result, event.isError),
                durationMs: event.durationMs,
            });
        }
    };
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : undefined;
}

function readOptionalString(value: unknown, key: string): string | undefined {
    const record = readRecord(value);
    const field = record?.[key];
    return typeof field === 'string' && field.trim().length > 0 ? field.trim() : undefined;
}
