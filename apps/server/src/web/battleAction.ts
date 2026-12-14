import { isReactionPolicy, type ReactionPolicy } from '../Agent/reactionPolicies.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';

export class WebBattleError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

export type ActionTarget =
    | { kind: 'prop'; propId: string }
    | { kind: 'unit'; unitId: string }
    | { kind: 'cell'; x: number; y: number }
    | { kind: 'units'; unitIds: string[] }
    | { kind: 'cells'; cells: GridCoord2D[] }
    | { kind: 'self' };

// 只有这些操作会作为玩家指令交给裁判。
export type PlayerAction =
    | { kind: 'move'; x: number; y: number }
    | { kind: 'skill'; skillId: string; target: ActionTarget }
    | { kind: 'item'; itemId: string; target: ActionTarget }
    | { kind: 'equipment'; equipmentId: string; isEquipped: boolean }
    | { kind: 'endTurn' }
    | { kind: 'delayTurn' }
    | { kind: 'continue' };

export type BattleAction =
    | { kind: 'assistantChat'; text: string }
    | { kind: 'assistantClear' }
    | { kind: 'assistantAbort' }
    | { kind: 'rollback'; checkpointId: string }
    | { kind: 'toggleCheckpointPin'; checkpointId: string }
    | PlayerAction
    | { kind: 'setDecisionAiControl'; unitId: string; enabled: boolean }
    | { kind: 'setAllDecisionAiControl'; enabled: boolean }
    | { kind: 'setAutoControl'; unitId: string; enabled: boolean }
    | { kind: 'setReactionPolicy'; unitId: string; reactionId: string; policy: ReactionPolicy }
    | { kind: 'answerQuestion'; questionId: string; selectedOptions?: string[]; customText?: string }
    | { kind: 'settle'; reason?: string };

function isActionRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyId(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function isSafeInt(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value);
}

function isActionCell(value: unknown): value is GridCoord2D {
    return isActionRecord(value) && isSafeInt(value.x) && isSafeInt(value.y);
}

function parseActionTarget(rawTarget: unknown): ActionTarget {
    if (!isActionRecord(rawTarget)) {
        throw new WebBattleError(400, '缺少有效的目标参数 target');
    }
    switch (rawTarget.kind) {
        case 'prop':
            if (isNonEmptyId(rawTarget.propId)) return { kind: 'prop', propId: rawTarget.propId };
            break;
        case 'unit':
            if (isNonEmptyId(rawTarget.unitId)) return { kind: 'unit', unitId: rawTarget.unitId };
            break;
        case 'cell':
            if (isActionCell(rawTarget)) return { kind: 'cell', x: rawTarget.x, y: rawTarget.y };
            break;
        case 'units': {
            if (!Array.isArray(rawTarget.unitIds)) break;
            const unitIds: unknown[] = [...rawTarget.unitIds];
            if (unitIds.length && unitIds.every(isNonEmptyId)) return { kind: 'units', unitIds };
            break;
        }
        case 'cells': {
            if (!Array.isArray(rawTarget.cells)) break;
            const cells: unknown[] = [...rawTarget.cells];
            if (cells.length && cells.every(isActionCell)) {
                return { kind: 'cells', cells: cells.map(({ x, y }) => ({ x, y })) };
            }
            break;
        }
        case 'self':
            return { kind: 'self' };
    }
    throw new WebBattleError(400, '目标参数 target 类型或字段无效');
}

export function parseBattleAction(rawAction: unknown): BattleAction {
    if (!isActionRecord(rawAction)) {
        throw new WebBattleError(400, '无法识别战斗操作');
    }
    switch (rawAction.kind) {
        case 'assistantChat':
            if (isNonEmptyId(rawAction.text)) return { kind: rawAction.kind, text: rawAction.text };
            break;
        case 'assistantClear':
        case 'assistantAbort':
            return { kind: rawAction.kind };
        case 'rollback':
        case 'toggleCheckpointPin':
            if (isNonEmptyId(rawAction.checkpointId)) return { kind: rawAction.kind, checkpointId: rawAction.checkpointId };
            break;
        case 'move':
            if (isSafeInt(rawAction.x) && isSafeInt(rawAction.y)) {
                return { kind: 'move', x: rawAction.x, y: rawAction.y };
            }
            break;
        case 'skill':
            if (isNonEmptyId(rawAction.skillId)) {
                return { kind: 'skill', skillId: rawAction.skillId, target: parseActionTarget(rawAction.target) };
            }
            break;
        case 'item':
            if (isNonEmptyId(rawAction.itemId)) {
                return { kind: 'item', itemId: rawAction.itemId, target: parseActionTarget(rawAction.target) };
            }
            break;
        case 'equipment':
            if (isNonEmptyId(rawAction.equipmentId) && typeof rawAction.isEquipped === 'boolean') {
                return { kind: 'equipment', equipmentId: rawAction.equipmentId, isEquipped: rawAction.isEquipped };
            }
            break;
        case 'setAllDecisionAiControl':
            if (typeof rawAction.enabled === 'boolean') return { kind: rawAction.kind, enabled: rawAction.enabled };
            break;
        case 'setDecisionAiControl':
        case 'setAutoControl':
            if (isNonEmptyId(rawAction.unitId) && typeof rawAction.enabled === 'boolean') {
                return { kind: rawAction.kind, unitId: rawAction.unitId, enabled: rawAction.enabled };
            }
            break;
        case 'setReactionPolicy':
            if (isNonEmptyId(rawAction.unitId) && isNonEmptyId(rawAction.reactionId) && isReactionPolicy(rawAction.policy)) {
                return {
                    kind: 'setReactionPolicy',
                    unitId: rawAction.unitId,
                    reactionId: rawAction.reactionId,
                    policy: rawAction.policy,
                };
            }
            break;
        case 'answerQuestion': {
            if (!isNonEmptyId(rawAction.questionId)) break;
            let selectedOptions: string[] | undefined;
            if (rawAction.selectedOptions !== undefined) {
                if (!Array.isArray(rawAction.selectedOptions)) break;
                const rawList: unknown[] = [...rawAction.selectedOptions];
                if (!rawList.every(isNonEmptyId)) break;
                selectedOptions = rawList.map(item => item.trim());
            }
            let customText: string | undefined;
            if (rawAction.customText !== undefined) {
                if (typeof rawAction.customText !== 'string') break;
                const trimmed = rawAction.customText.trim().slice(0, 500);
                if (trimmed) customText = trimmed;
            }
            if ((!selectedOptions || selectedOptions.length === 0) && !customText) {
                throw new WebBattleError(400, '请选择至少一个选项或填写自定义回复');
            }
            return {
                kind: 'answerQuestion',
                questionId: rawAction.questionId.trim(),
                ...(selectedOptions && selectedOptions.length > 0 ? { selectedOptions } : {}),
                ...(customText ? { customText } : {}),
            };
        }
        case 'endTurn':
        case 'delayTurn':
        case 'continue':
            return { kind: rawAction.kind };
        case 'settle': {
            if (rawAction.reason !== undefined && typeof rawAction.reason !== 'string') {
                throw new WebBattleError(400, '结算原因必须是字符串');
            }
            const trimmedReason = rawAction.reason?.trim().slice(0, 120);
            return trimmedReason ? { kind: 'settle', reason: trimmedReason } : { kind: 'settle' };
        }
    }
    throw new WebBattleError(400, '战斗操作类型或参数无效');
}
