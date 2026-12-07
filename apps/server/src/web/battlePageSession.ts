import { PlayerAssistantSession, type AssistantAgentLike, type AssistantHost } from '../Agent/assistant/index.js';
import { buildAssistantSystemPrompt } from '../Agent/prompts/assistantSystemPrompt.js';
import { collectAreaTerrainFacts } from '../Battle/plugins/terrainProps/areaQuery.js';
import { availableSkills } from '../Battle/encounters/basicSkills.js';
import { isEvacuationPoint } from '../Battle/plugins/terrainProps/types.js';
import { describeProp, terrainState } from '../Battle/plugins/terrainProps/index.js';
import { findFastestPath } from '../Battle/World/pathfinding.js';
import type { PluginHost, PluginPlayerAction } from '../Battle/plugins/index.js';
import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { contentCatalog } from '../Battle/content/catalog.js';
import { DecisionAgentManager, type BattleSpeech, type DecisionAgentManagerSnapshot, type DecisionAgentFactory, type DecisionPlayerAgent, type DecisionAiCommandResult } from '../Agent/decisionAi/index.js';
import type { DecisionAgentSpec, Encounter } from '../Battle/encounters/Encounter.js';
import type { BuffCategory } from '../Battle/Unit/BuffInstance.js';
import { getMaxTargets, isDirectionalTargeting, resolveActionTargeting } from '../Battle/Unit/targeting.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { evaluateJumpInWorld, findUnitsInArea, getAreaCoveredCells, getCellHeight, gridDistance3D121 } from '../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import { BATTLE_INPUT_BOUNDARY_REASON, BattleSession } from '../Agent/BattleSession.js';
import type { BattleAgent } from '../Agent/BattleSession.js';
import {
    collectUnitReactions,
    isReactionPolicy,
} from '../Agent/reactionPolicies.js';
import type { ReactionPolicy } from '../Agent/reactionPolicies.js';
import type { AskPlayerAnswer, AskPlayerRequest } from '../Agent/tools/AskPlayerTool.js';
import type { DecisionAiReactionRequest, DecisionAiReactionResponse } from '../Agent/tools/TriggerDecisionAiReactionTool.js';
import type { MovementRecord } from '../Agent/tools/MoveUnitTool.js';
import {
    createAgentActivityForwarder,
    deriveNarrationTone,
    deriveOperationActorId,
} from './battleActivity.js';
import type {
    ActivityListener,
    BattleNarration,
    BattleStreamEvent,
    BuffChangeRecord,
    PendingPlayerQuestion,
    ResourceDeltaRecord,
} from './battleActivity.js';
import { WorldSnapshot } from '../Battle/World/WorldSnapshot.js';
import { BattleCheckpointStore, type CheckpointSummary } from './battleCheckpoints.js';
import { finalReplyText } from './finalReplyText.js';

const actionCostLabels = {
    ACTION: '动作',
    BONUS_ACTION: '附赠动作',
    REACTION: '反应',
};

export type ActionTarget =
    | { kind: 'prop'; propId: string }
    | { kind: 'unit'; unitId: string }
    | { kind: 'cell'; x: number; y: number }
    | { kind: 'units'; unitIds: string[] }
    | { kind: 'cells'; cells: GridCoord2D[] }
    | { kind: 'self' };

export type BattleAction =
    | { kind: 'assistantChat'; text: string }
    | { kind: 'assistantClear' }
    | { kind: 'assistantAbort' }
    | { kind: 'rollback'; checkpointId: string }
    | { kind: 'toggleCheckpointPin'; checkpointId: string }
    | PluginPlayerAction
    | { kind: 'move'; x: number; y: number }
    | { kind: 'skill'; skillId: string; target: ActionTarget }
    | { kind: 'item'; itemId: string; target: ActionTarget }
    | { kind: 'equipment'; equipmentId: string; isEquipped: boolean }
    | { kind: 'endTurn' }
    | { kind: 'delayTurn' }
    | { kind: 'continue' }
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

export function parseBattleAction(rawAction: unknown, host?: PluginHost): BattleAction {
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
        case 'pluginAction': {
            const { pluginId, action, payload } = rawAction;
            if (!isNonEmptyId(pluginId) || !isNonEmptyId(action)) break;
            if (payload !== undefined && !isActionRecord(payload)) break;
            return { kind: 'pluginAction', pluginId, action, ...(payload && { payload }) };
        }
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
        default: {
            const pluginAction = host?.parsePlayerAction(rawAction);
            if (pluginAction) return pluginAction;
        }
    }
    throw new WebBattleError(400, '战斗操作类型或参数无效');
}

export interface WebBattleAgent extends BattleAgent {
    subscribe?(listener: (event: AgentEvent) => void): () => void;
}

export interface WebBattleDecisionAiRuntime {
    agentFactory: DecisionAgentFactory;
    buildSystemPrompt?: (encounter: Encounter, spec: DecisionAgentSpec) => string;
    defaultMode?: 'off' | 'auto' | 'all_npcs';
    onAgentCreated?: (agent: DecisionPlayerAgent, spec: DecisionAgentSpec) => void;
    recordSpeech?(speech: BattleSpeech): void;
}

type WebAssistantAgent = AssistantAgentLike & Pick<WebBattleAgent, 'subscribe'>;

export interface WebAssistantRuntime {
    agentFactory(systemPrompt: string, tools: Parameters<AssistantHost['createAgent']>[1]): WebAssistantAgent;
    buildSystemPrompt?(encounter: Encounter): string;
    trackAgent?(agent: WebAssistantAgent): (() => void) | undefined;
}

export interface WebBattleRuntime {
    assistant?: WebAssistantRuntime;
    assistantEnabled?: boolean;
    decisionAi?: WebBattleDecisionAiRuntime;
    agent: WebBattleAgent;
    captureLogCursor?(): number;
    restoreLogCursor?(cursor: number): void;
    recordPlayerInput?(text: string): void;
    close?(): Promise<void>;
}

export class WebBattleError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

function assetFor<T>(definitions: Readonly<Record<string, T>>, definitionId: string | undefined): T | undefined {
    return definitionId && Object.hasOwn(definitions, definitionId) ? definitions[definitionId] : undefined;
}

const buffIconKeys: Record<BuffCategory, string> = {
    buff: 'shield',
    debuff: 'bolt',
    special: 'spark',
    passive: 'sun',
};

function legacySkillIcon(encounter: Encounter, skill: Unit['skills'][number]) {
    return encounter.skillIcons?.get(skill.id) ?? assetFor(contentCatalog.skills, skill.definitionId)?.iconKey;
}

function unitView(
    unit: Unit,
    encounter: Encounter,
    getReactionPolicy?: (unitId: string, reactionId: string) => ReactionPolicy,
) {
    const hasFormPortrait = unit.transformed && (unit.portraitKey || unit.portraitUrl);
    const legacyPortrait = encounter.portraits?.get(unit.id) ?? assetFor(contentCatalog.units, unit.definitionId)?.portraitKey;
    const reactions = collectUnitReactions(
        unit,
        encounter.world,
        reactionId => getReactionPolicy?.(unit.id, reactionId) ?? 'auto',
        skill => skill.iconKey ?? legacySkillIcon(encounter, skill),
    );
    return {
        id: unit.id,
        definitionId: unit.definitionId,
        name: unit.name,
        level: unit.level,
        teamId: unit.teamId,
        controller: unit.controller ?? (encounter.playerUnitIds.includes(unit.id) ? 'player' : 'agent'),
        ...(unit.transformed && { transformed: true }),
        portraitKey: hasFormPortrait || Object.hasOwn(unit, 'portraitKey') ? unit.portraitKey : legacyPortrait,
        portraitUrl: hasFormPortrait || Object.hasOwn(unit, 'portraitUrl') ? unit.portraitUrl : encounter.portraitUrls?.get(unit.id),
        position: { x: unit.gridPosition.x, y: unit.gridPosition.y },
        stats: unit.stats,
        resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, { ...resource }])),
        reactions,
        skills: availableSkills(unit, encounter.world).map(skill => ({
            id: skill.id,
            definitionId: skill.definitionId,
            kind: skill.kind,
            name: skill.name,
            description: skill.description,
            type: skill.type,
            range: skill.range,
            target: skill.target,
            cost: skill.cost,
            ...(skill.costSpec === undefined ? {} : { costSpec: skill.costSpec }),
            targeting: skill.targeting,
            cooldownRounds: skill.cooldownRounds,
            remainingCooldown: skill.remainingCooldown,
            maxUses: skill.maxUses,
            remainingUses: skill.remainingUses,
            effect: Object.fromEntries(skill.effect),
            specialRules: Object.fromEntries(skill.specialRules),
            iconKey: skill.iconKey ?? legacySkillIcon(encounter, skill),
        })),
        items: unit.items.map(item => ({
            id: item.id,
            definitionId: item.definitionId,
            name: item.name,
            description: item.description,
            count: item.count,
            targeting: item.targeting,
            effect: Object.fromEntries(item.effect),
            specialRules: Object.fromEntries(item.specialRules),
            iconKey: item.iconKey ?? assetFor(contentCatalog.items, item.definitionId)?.iconKey,
        })),
        equipments: unit.equipments.map(equipment => ({
            id: equipment.id,
            definitionId: equipment.definitionId,
            name: equipment.name,
            description: equipment.description,
            type: equipment.type,
            slot: equipment.slot,
            isEquipped: equipment.isEquipped,
            effect: Object.fromEntries(equipment.effect),
            specialRules: Object.fromEntries(equipment.specialRules),
            iconKey: equipment.iconKey ?? assetFor(contentCatalog.equipments, equipment.definitionId)?.iconKey,
        })),
        buffs: unit.buffInstance.map(buff => ({
            id: buff.id,
            name: buff.name,
            description: buff.description,
            remainingRounds: buff.remainingRounds,
            stacks: buff.stacks,
            maxStacks: buff.maxStacks,
            category: buff.category,
            sourceType: buff.sourceType,
            effect: Object.fromEntries(buff.effect),
            specialRules: Object.fromEntries(buff.specialRules),
            iconKey: buff.iconKey ?? (buff.category === undefined ? undefined : buffIconKeys[buff.category]),
        })),
    };
}

interface UnitOperationBaseline {
    resources: Record<string, { current: number; max: number }>;
    buffs: Map<string, string>;
}

interface OperationBaseline {
    operationStartUnitId: string | null;
    units: Map<string, UnitOperationBaseline>;
}

function captureOperationBaseline(units: readonly Unit[], currentUnitId: string | null): OperationBaseline {
    const unitBaselines = new Map<string, UnitOperationBaseline>();
    for (const unit of units) {
        const resources = Object.fromEntries(Object.entries(unit.resources).map(([key, { current, max }]) =>
            [key, { current, max }]));
        const buffs = new Map<string, string>();
        for (const buff of unit.buffInstance) {
            buffs.set(buff.id, buff.name);
        }
        unitBaselines.set(unit.id, { resources, buffs });
    }
    return { operationStartUnitId: currentUnitId, units: unitBaselines };
}

function diffOperationWorld(
    baseline: OperationBaseline | undefined,
    units: readonly Unit[],
): { resourceDeltas: ResourceDeltaRecord[]; buffChanges: BuffChangeRecord[] } {
    const resourceDeltas: ResourceDeltaRecord[] = [];
    const buffChanges: BuffChangeRecord[] = [];
    if (!baseline) return { resourceDeltas, buffChanges };

    for (const unit of units) {
        const previous = baseline.units.get(unit.id);
        if (!previous) continue;
        for (const [resourceKey, resource] of Object.entries(unit.resources)) {
            const before = Object.hasOwn(previous.resources, resourceKey) ? previous.resources[resourceKey]!.current : 0;
            const delta = resource.current - before;
            if (delta !== 0) {
                resourceDeltas.push({
                    unitId: unit.id,
                    resource: resourceKey,
                    delta,
                    before,
                    current: resource.current,
                    max: resource.max,
                });
            }
        }
        const currentBuffIds = new Set<string>();
        for (const buff of unit.buffInstance) {
            currentBuffIds.add(buff.id);
            if (!previous.buffs.has(buff.id)) {
                buffChanges.push({ unitId: unit.id, kind: 'add', name: buff.name });
            }
        }
        for (const [buffId, buffName] of previous.buffs.entries()) {
            if (!currentBuffIds.has(buffId)) {
                buffChanges.push({ unitId: unit.id, kind: 'remove', name: buffName });
            }
        }
    }
    return { resourceDeltas, buffChanges };
}

function formatAreaCoverage(
    world: World,
    actorPos: GridCoord2D,
    targetPos: GridCoord2D,
    targeting: Extract<ActionTargeting, { mode: 'area' | 'self' }>,
): string {
    const coveredCells = getAreaCoveredCells(world.battleMap, actorPos, targetPos, targeting);
    const coveredUnits = findUnitsInArea(world, actorPos, targetPos, targeting, { coveredCells });
    const { coveredProps, coveredSurfaces } = collectAreaTerrainFacts(world, coveredCells);
    const unitSummary = coveredUnits.length > 0
        ? coveredUnits
            .map(({ unit, distance, height }) =>
                `${unit.name}（${unit.id}，位置 (${unit.gridPosition.x}, ${unit.gridPosition.y})，高度 ${height}，3D 距离 ${distance}）`)
            .join('、')
        : '无';
    const sections = [`范围内的存活单位：${unitSummary}`];
    if (coveredProps.length) {
        const props = coveredProps.map(({ name, id, position, hp, category, blocksMovement, blocksLineOfSight, rules }) => {
            const details = [id, `位置 (${position.x}, ${position.y})`, category, hp && `HP ${hp.current}/${hp.max}`,
                blocksMovement && '阻挡移动', blocksLineOfSight && '阻挡视线', rules];
            return `${name}（${details.filter(Boolean).join('，')}）`;
        });
        sections.push('范围内场景物件：' + props.join('、'));
    }
    if (coveredSurfaces.length) sections.push('范围内地表：' + coveredSurfaces.map(
        s => `${s.name}（${[s.id, `覆盖 ${s.overlapCount} 格`, s.blocksLineOfSight && '阻挡视线', s.rules].filter(Boolean).join('，')}）`).join('、'));
    const { radius, shape = 'circle' } = targeting;
    if (targeting.mode === 'area' && isDirectionalTargeting(targeting)) {
        const start = targeting.origin === 'target' ? targetPos : actorPos;
        const startSource = targeting.origin === 'target' ? '目标点延伸' : '自身出发';
        const startHeight = getCellHeight(world.battleMap, start.x, start.y);
        let shapeDescription: string;
        if (shape === 'line') {
            shapeDescription = `长度 ${radius} 格、宽度 ${targeting.width ?? 1} 格的直线`;
        } else {
            const name = shape === 'cone' ? '锥形' : '扇形';
            const angle = targeting.angleDegrees ?? (shape === 'cone' ? 60 : 90);
            shapeDescription = `半径 ${radius} 格、角度 ${angle}° 的${name}`;
        }
        return `起点为${startSource}：位置 (${start.x}, ${start.y})（高度 ${startHeight}），3D 1-2-1 ${shapeDescription}${sections.join('；')}。`;
    }
    const center = targeting.mode === 'self' ? actorPos : targetPos;
    const centerHeight = getCellHeight(world.battleMap, center.x, center.y);
    const shapeDescription = shape === 'ring'
        ? `内半径 ${targeting.innerRadius ?? 1} 格、外半径 ${radius} 格的环形`
        : `半径 ${radius} 格`;
    return `中心位置 (${center.x}, ${center.y})（高度 ${centerHeight}），3D 1-2-1 ${shapeDescription}${sections.join('；')}。`;
}

// 按首次选中顺序列出目标，重复选靶时为每个目标保留选中次数。
function formatDiscreteTargets<T>(
    targets: readonly T[],
    targeting: Extract<ActionTargeting, { mode: 'unit' | 'cell' }>,
    keyOf: (target: T) => string,
    describe: (target: T) => string,
): string {
    const maxTargets = getMaxTargets(targeting);
    if (targets.length < 1 || targets.length > maxTargets) {
        throw new WebBattleError(400, `该技能或物品必须选择 1 至 ${maxTargets} 个目标`);
    }
    const counts = new Map<string, { target: T; count: number }>();
    for (const target of targets) {
        const key = keyOf(target);
        const existing = counts.get(key);
        if (existing) {
            if (!targeting.allowDuplicate) throw new WebBattleError(400, '该技能不能重复选择同一目标');
            existing.count++;
        } else {
            counts.set(key, { target, count: 1 });
        }
    }
    const hasDuplicates = counts.size < targets.length;
    return Array.from(counts.values(), ({ target, count }) =>
        describe(target) + (hasDuplicates ? `×${count}` : ''),
    ).join('、');
}

function resolveActionTargetDescription(
    world: World,
    currentUnit: Unit,
    rawTargeting: ActionTargeting | undefined,
    target: ActionTarget,
): { targetPhrase: string; radiusClause: string } {
    const targeting = resolveActionTargeting(rawTargeting);
    const actorPos = currentUnit.gridPosition;

    const assertCellInBounds = (x: number, y: number) => {
        if (!isSafeInt(x) || !isSafeInt(y) || x < 0 || y < 0 || x >= world.battleMap.width || y >= world.battleMap.height) {
            throw new WebBattleError(400, '目标坐标超出地图范围');
        }
    };
    const assertLivingUnit = (unitId: string): Unit => {
        const targetUnit = world.units.find(unit => unit.id === unitId);
        if (!targetUnit || (targetUnit.resources.HP?.current ?? 0) <= 0) {
            throw new WebBattleError(400, '目标单位不存在或已倒下');
        }
        return targetUnit;
    };

    if (targeting.mode === 'self') {
        if (target.kind !== 'self' && !(target.kind === 'unit' && target.unitId === currentUnit.id)) {
            throw new WebBattleError(400, '该技能或物品只能对自身使用');
        }
        const radiusClause = targeting.radius === undefined
            ? ''
            : formatAreaCoverage(world, actorPos, actorPos, targeting);
        return { targetPhrase: '对自身', radiusClause };
    }

    if (target.kind === 'prop') {
        const prop = terrainState(world)?.props.find(entry => entry.id === target.propId);
        if (!prop) throw new WebBattleError(400, '目标物件不存在');
        if (targeting.mode === 'cell') throw new WebBattleError(400, '该技能或物品必须指定一个空地格子');
        const pos = prop.gridPosition;
        if (isDirectionalTargeting(targeting) && pos.x === actorPos.x && pos.y === actorPos.y) {
            throw new WebBattleError(400, '方向型范围技能必须指定目标方向格');
        }
        const radiusClause = targeting.mode === 'area' ? formatAreaCoverage(world, actorPos, pos, targeting) : '';
        return { targetPhrase: '对场景物件' + describeProp(prop), radiusClause };
    }

    if (targeting.mode === 'unit') {
        const describeUnit = (id: string) => {
            const unit = assertLivingUnit(id);
            return `${unit.name}（${unit.id}）`;
        };
        if (target.kind === 'units') {
            const targets = formatDiscreteTargets(target.unitIds, targeting, id => id, describeUnit);
            return { targetPhrase: `对 ${targets}`, radiusClause: '' };
        }
        if (target.kind === 'unit' || target.kind === 'self') {
            const unitId = target.kind === 'unit' ? target.unitId : currentUnit.id;
            return { targetPhrase: `对${describeUnit(unitId)}`, radiusClause: '' };
        }
        throw new WebBattleError(400, '该技能或物品必须指定一名存活角色');
    }

    if (targeting.mode === 'cell') {
        const describeCell = ({ x, y }: GridCoord2D) => {
            assertCellInBounds(x, y);
            if (world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y
                && (unit.resources.HP?.current ?? 0) > 0)) {
                throw new WebBattleError(400, '目标格已有存活单位');
            }
            return `(${x}, ${y})（高度 ${getCellHeight(world.battleMap, x, y)}）`;
        };
        if (target.kind === 'cells') {
            const targets = formatDiscreteTargets(target.cells, targeting, ({ x, y }) => `${x},${y}`, describeCell);
            return { targetPhrase: `向空地位置 ${targets}`, radiusClause: '' };
        }
        if (target.kind === 'cell') return { targetPhrase: `向空地位置 ${describeCell(target)}`, radiusClause: '' };
        throw new WebBattleError(400, '该技能或物品必须指定一个空地格子');
    }

    if (target.kind === 'units' || target.kind === 'cells') {
        throw new WebBattleError(400, '该技能或物品不支持离散多目标');
    }

    if (targeting.mode === 'area') {
        let targetPos: GridCoord2D;
        if (target.kind === 'cell') {
            assertCellInBounds(target.x, target.y);
            targetPos = target;
        } else if (target.kind === 'unit') {
            targetPos = assertLivingUnit(target.unitId).gridPosition;
        } else {
            targetPos = actorPos;
        }
        const directional = isDirectionalTargeting(targeting);
        if (directional && targetPos.x === actorPos.x && targetPos.y === actorPos.y) {
            throw new WebBattleError(400, '方向型范围技能不能选择自身所在格，请指定目标方向格');
        }
        return {
            targetPhrase: directional
                ? `以位置 (${targetPos.x}, ${targetPos.y}) 为方向格`
                : `以位置 (${targetPos.x}, ${targetPos.y}) 为中心`,
            radiusClause: formatAreaCoverage(world, actorPos, targetPos, targeting),
        };
    }

    // mode === 'any'
    if (target.kind === 'self') {
        return { targetPhrase: '对自身', radiusClause: '' };
    }
    if (target.kind === 'unit') {
        const targetUnit = assertLivingUnit(target.unitId);
        return {
            targetPhrase: `对${targetUnit.name}（${targetUnit.id}，位置 (${targetUnit.gridPosition.x}, ${targetUnit.gridPosition.y})）`,
            radiusClause: '',
        };
    }
    assertCellInBounds(target.x, target.y);
    const cellHeight = getCellHeight(world.battleMap, target.x, target.y);
    return {
        targetPhrase: `向位置 (${target.x}, ${target.y})（高度 ${cellHeight}）`,
        radiusClause: '',
    };
}

interface ActivePlayerQuestion {
    view: PendingPlayerQuestion;
    resolve: (answer: AskPlayerAnswer) => void;
    reject: (error: Error) => void;
    cleanup: () => void;
}

export type BattleViewSnapshot = ReturnType<BattlePageSession['snapshot']>;

export interface BattleCheckpointHooks {
    captureExtras?(): Record<string, unknown>;
    restoreExtras?(extras: Record<string, unknown> | undefined): void;
    abortAndWaitIdle?(): Promise<void>;
    onRollback?(target: CheckpointSummary): void;
}

export class BattlePageSession {
    private readonly checkpoints = new BattleCheckpointStore<{
        hooks?: Record<string, unknown>;
        decisionManager?: DecisionAgentManagerSnapshot;
        speeches: BattleSpeech[];
    }>();
    private readonly speeches: BattleSpeech[] = [];
    private readonly decisionManager?: DecisionAgentManager;
    private readonly decisionSubscriptions = new Map<string, () => void>();
    private assistantSession?: PlayerAssistantSession;
    private assistantRun?: Promise<void>;
    private unsubscribeAssistant?: () => void;
    private detachAssistantCommand?: () => void;
    private decisionTurn?: AbortController;
    private reactionTurn?: AbortController;
    private commandNarrations?: string[];
    private rollbackSeq = 0;
    private runGeneration = 0;
    private interrupting = false;
    readonly id = randomUUID();
    private readonly session: BattleSession;
    private readonly flow: BattleFlow;
    private readonly narrations: BattleNarration[] = [];
    private readonly listeners = new Set<ActivityListener<BattleViewSnapshot>>();
    private readonly unsubscribe: (() => void) | undefined;
    private revision = 0;
    private error: string | undefined;
    private pendingView: BattleViewSnapshot | undefined;
    private activeQuestion: ActivePlayerQuestion | undefined;
    private activeRunPromise: Promise<void> | undefined;
    private stepCommittedNarrationCount = 0;
    private stepCommittedOperationCount = 0;
    private finalReply: string | undefined;
    private operationFailure: string | undefined;
    private operationBaseline: OperationBaseline | undefined;
    private operationStartRound: number | undefined;
    private closePromise: Promise<void> | undefined;

    constructor(private readonly encounter: Encounter, private readonly runtime: WebBattleRuntime,
        private readonly hooks: BattleCheckpointHooks = {}) {
        this.session = new BattleSession(encounter, runtime.agent, {
            onAskPlayer: (request, signal) => this.askPlayer(request, signal),
            ...(runtime.decisionAi && {
                onDecisionAiReaction: (request, signal) => this.triggerDecisionAiReaction(request, signal),
            }),
        });
        this.flow = new BattleFlow(encounter.world);
        const decisionAi = runtime.decisionAi;
        if (decisionAi) {
            this.decisionManager = new DecisionAgentManager({
                ...decisionAi, encounter,
                onSpeech: speech => {
                    this.speeches.push(speech);
                    if (this.speeches.length > 100) this.speeches.shift();
                    if (this.pendingView) this.pendingView = { ...this.pendingView, speeches: this.speeches.map(s => ({ ...s })) };
                    decisionAi.recordSpeech?.(speech);
                    this.emit({ type: 'unit_spoke', battleId: this.id, speech });
                },
                onAgentCreated: (agent, spec) => {
                    const forward = createAgentActivityForwarder<BattleViewSnapshot>('decision_ai', event => {
                        if (!this.interrupting) this.emit(event);
                    }, this.id, undefined, { agentId: spec.id, agentName: spec.name });
                    const unsubscribe = agent.subscribe?.(forward);
                    if (unsubscribe) this.decisionSubscriptions.set(spec.id, unsubscribe);
                    decisionAi.onAgentCreated?.(agent, spec);
                },
            });
            if (decisionAi.defaultMode === 'auto' || decisionAi.defaultMode === 'all_npcs') {
                const ids = decisionAi.defaultMode === 'all_npcs' ? this.nonPlayerIds() : this.decisionManager.getManagedUnitIds();
                for (const id of ids) this.decisionManager.ensureUnitSpec(id);
                this.session.setAllDecisionAiControl(ids, true);
            }
        }
        const forwardActivity = createAgentActivityForwarder<BattleViewSnapshot>(
            'battle', event => this.emit(event), this.id,
            (name, args) => encounter.world.pluginHost.findToolActivityLabel(encounter.world, name, args),
        );
        this.unsubscribe = runtime.agent.subscribe?.(event => {
            if (this.interrupting) return;
            if (event.type === 'tool_execution_update' && event.toolName === 'execute_operations') {
                const details = event.partialResult?.details;
                if (details?.operationEvent === 'operation_start') {
                    this.operationBaseline = captureOperationBaseline(encounter.world.units, this.flow.currentUnitId);
                    this.operationStartRound = encounter.world.battleState.round;
                } else if (details?.operationEvent === 'operation_committed') {
                    const baseline = this.operationBaseline;
                    this.operationBaseline = undefined;
                    // 后续修正重试成功提交后，清除早先那次回滚的临时报错，避免阻塞结算。
                    this.operationFailure = undefined;
                    const { resourceDeltas, buffChanges } = diffOperationWorld(baseline, encounter.world.units);
                    const movements: MovementRecord[] = Array.isArray(details.movements) ? details.movements : [];
                    const actorId = deriveOperationActorId(baseline?.operationStartUnitId ?? this.flow.currentUnitId, resourceDeltas, movements);
                    const tone = deriveNarrationTone(resourceDeltas, buffChanges, movements);
                    const rawNarration = typeof details.narration === 'string' && details.narration.trim()
                        ? details.narration.trim()
                        : undefined;
                    const narration: BattleNarration | undefined = rawNarration
                        ? {
                            text: rawNarration,
                            actorId: actorId ?? undefined,
                            tone,
                            round: this.operationStartRound ?? encounter.world.battleState.round,
                        }
                        : undefined;
                    this.operationStartRound = undefined;
                    this.stepCommittedOperationCount += 1;
                    if (narration) {
                        this.pushNarration(narration);
                        this.stepCommittedNarrationCount += 1;
                    }
                    const operationName = typeof details.name === 'string' && details.name.trim()
                        ? details.name.trim()
                        : '执行战斗操作';
                    const operationIndex = typeof details.operationIndex === 'number' ? details.operationIndex : 1;
                    const snapshot = this.snapshot(true);
                    if (this.pendingView) this.pendingView = snapshot;
                    this.emit({
                        type: 'operation_committed',
                        battleId: this.id,
                        toolCallId: `${event.toolCallId}#${operationIndex}`,
                        name: operationName,
                        actorId,
                        movements,
                        resourceDeltas,
                        buffChanges,
                        narration,
                        snapshot,
                    });
                }
            }
            forwardActivity(event);
            if (event.type === 'tool_execution_end' && event.toolName === 'execute_operations') {
                this.operationBaseline = undefined;
                this.operationStartRound = undefined;
                const details = event.result.details;
                const failedError = typeof details?.failedOperation?.error === 'string'
                    ? details.failedOperation.error
                    : typeof details?.error === 'string'
                        ? details.error
                        : undefined;
                if (event.isError && failedError && failedError !== BATTLE_INPUT_BOUNDARY_REASON) {
                    this.operationFailure = '本次结算有操作失败，已提交的操作保留：' + failedError;
                }
            }
            this.finalReply = finalReplyText(event) ?? this.finalReply;
        });
    }

    private get assistantEnabled() {
        return !!this.runtime.assistant && this.runtime.assistantEnabled !== false;
    }

    private assistantView() {
        return {
            assistantEnabled: this.assistantEnabled,
            assistantBusy: this.assistantSession?.busy ?? false,
            assistantMessages: this.assistantSession?.messages ?? [],
        };
    }

    private syncAssistant() {
        if (this.interrupting) return;
        if (this.pendingView) this.pendingView = { ...this.pendingView, ...this.assistantView() };
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private createAssistant(runtime: WebAssistantRuntime) {
        return new PlayerAssistantSession({
            encounter: this.encounter,
            getBattleStatus: () => ({
                ...this.encounter.world.battleState, currentUnitId: this.flow.currentUnitId,
                needsPlayerInput: this.session.needsPlayerInput, busy: this.busy || this.interrupting,
                narration: this.narrations.map(entry => entry.text), speeches: this.speeches,
            }),
            createAgent: (prompt, tools) => {
                const agent = runtime.agentFactory(prompt, tools);
                const stopLog = runtime.trackAgent?.(agent);
                const stopEvents = agent.subscribe?.(createAgentActivityForwarder<BattleViewSnapshot>('assistant', e => this.emit(e), this.id));
                this.unsubscribeAssistant = () => { stopEvents?.(); stopLog?.(); };
                return agent;
            },
            runPlayerCommand: (text, endTurn, signal) => this.runAssistantCommand(
                endTurn ? text + '，随后结束本回合。' : text, false, signal),
            runGodCommand: (text, signal) => this.runAssistantCommand(text, true, signal),
            setUnitControl: (ids, enabled) => {
                this.setAutoControl(ids, enabled);
                return { ok: true, summary: '托管设置已更新' };
            },
            setReactionPolicy: async (unitId, reactionId, policy) => {
                await this.startAction(this.revision, { kind: 'setReactionPolicy', unitId, reactionId, policy });
                return { ok: true, summary: '反应策略已更新' };
            },
            onMessagesChange: () => this.syncAssistant(),
        }, { systemPrompt: (runtime.buildSystemPrompt ?? buildAssistantSystemPrompt)(this.encounter) });
    }

    private async runAssistantCommand(text: string, god: boolean, signal: AbortSignal) {
        signal.throwIfAborted();
        if (this.busy || this.interrupting) throw new WebBattleError(409, '战斗正在结算');
        if (!god) this.recordCheckpoint(text, this.encounter.world.units.find(u => u.id === this.flow.currentUnitId));
        this.runtime.recordPlayerInput?.(text);
        let stopping: Promise<void> | undefined;
        const abort = () => { stopping = this.stopRun('助手指令已中止'); };
        signal.addEventListener('abort', abort, { once: true });
        const detach = () => {
            signal.removeEventListener('abort', abort);
            this.detachAssistantCommand = undefined;
        };
        this.detachAssistantCommand = detach;
        try {
            await this.launchRun(text, god);
            await stopping;
            signal.throwIfAborted();
            return { ok: !this.error, summary: this.error ?? this.finalReply ?? '指令已结算' };
        } finally {
            if (this.detachAssistantCommand === detach) detach();
            if (stopping && !this.interrupting && this.busy) this.finishRun();
        }
    }

    subscribe(listener: ActivityListener<BattleViewSnapshot>): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private emit(event: BattleStreamEvent<BattleViewSnapshot>): void {
        for (const listener of this.listeners) {
            try {
                listener(event);
            } catch (error) {
                console.error('分发战斗实时事件失败', error);
            }
        }
    }

    private pushNarration(entry: BattleNarration): void {
        this.commandNarrations?.push(entry.text);
        this.narrations.push(entry);
        this.narrations.splice(0, Math.max(0, this.narrations.length - 100));
    }

    get busy(): boolean {
        return this.pendingView !== undefined;
    }

    get view() {
        return this.pendingView ?? this.snapshot(false);
    }

    async start(): Promise<void> {
        if (this.closePromise || this.busy || !this.checkpoints.empty) return;
        // prepareEncounter 已进入战斗态。先留锚点，首个自动回合阻塞或团灭也能回档。
        if (this.encounter.world.battleState.phase !== 'preparing') this.recordCheckpoint('战斗开始', undefined, true);
        this.launchRun();
        await this.activeRunPromise;
    }

    async act(revision: number, action: BattleAction): Promise<void> {
        const { accepted } = await this.startAction(revision, action);
        if (action.kind === 'assistantChat') await this.assistantRun;
        else if (accepted && this.activeRunPromise) {
            await this.activeRunPromise;
        }
    }

    // 校验后立即受理并后台启动结算（方案 3：异步触发，进度/提问/结果统一走事件流）。
    async startAction(revision: number | undefined, action: BattleAction): Promise<{ accepted: boolean }> {
        if (this.closePromise || this.interrupting) throw new WebBattleError(409, '战斗会话已关闭或正在中止结算');
        if (action.kind === 'assistantChat' || action.kind === 'assistantAbort' || action.kind === 'assistantClear') {
            if (!this.assistantEnabled) throw new WebBattleError(409, '当前战斗未启用玩家助手');
            if (action.kind === 'assistantChat') {
                if (!action.text.trim()) throw new WebBattleError(400, '玩家消息不能为空');
                const session = this.assistantSession ??= this.createAssistant(this.runtime.assistant!);
                if (session.busy) throw new WebBattleError(409, '助手正在处理请求');
                const chat = session.chat(action.text);
                const end = (error?: string) => {
                    this.emit({ type: 'activity_end', scope: 'assistant', battleId: this.id, error });
                    this.syncAssistant();
                };
                this.assistantRun = chat.then(() => end(), error => end(error instanceof Error ? error.message : String(error)));
                this.emit({ type: 'activity_start', scope: 'assistant', battleId: this.id });
                this.syncAssistant();
                return { accepted: true };
            }
            if (action.kind === 'assistantClear') {
                const unsubscribe = this.unsubscribeAssistant;
                this.unsubscribeAssistant = undefined;
                const clearing = this.assistantSession?.clear();
                this.syncAssistant();
                await clearing;
                unsubscribe?.();
            } else {
                await this.assistantSession?.abortAndWaitIdle();
            }
            this.syncAssistant();
            return { accepted: false };
        }
        if (action.kind === 'rollback') {
            await this.rollback(action.checkpointId);
            return { accepted: false };
        }
        if (action.kind === 'toggleCheckpointPin') {
            if (!this.checkpoints.togglePin(action.checkpointId)) throw new WebBattleError(404, '检查点不存在');
            this.revision++;
            if (this.pendingView) {
                this.pendingView = { ...this.pendingView, revision: this.revision, checkpoints: this.checkpoints.listSummaries() };
            }
            this.emit({ type: 'battle_sync', battle: this.view });
            return { accepted: false };
        }
        if (action.kind === 'setDecisionAiControl' || action.kind === 'setAllDecisionAiControl') {
            this.setDecisionControl(action);
            return { accepted: false };
        }
        if (action.kind === 'setAutoControl') {
            return { accepted: this.setAutoControl([action.unitId], action.enabled) };
        }
        if (action.kind === 'setReactionPolicy') {
            if (this.busy) throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成后再调整反应策略');
            if (this.encounter.world.battleState.phase === 'finished') throw new WebBattleError(409, '战斗已结束');
            this.setReactionPolicy(action.unitId, action.reactionId, action.policy);
            return { accepted: false };
        }
        if (action.kind === 'answerQuestion') {
            this.answerQuestion(action);
            return { accepted: false };
        }
        if (action.kind === 'settle') {
            if (this.busy && !this.activeQuestion && !this.decisionTurn && !this.reactionTurn && !this.detachAssistantCommand) {
                throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成');
            }
            if (revision !== this.revision) throw new WebBattleError(409, '战斗状态已更新，请按最新状态操作');
            this.interrupting = true;
            try {
                await this.stopForLifecycle('战斗已提前结算');
                if (this.closePromise) throw new WebBattleError(409, '战斗会话已关闭');
                this.settleEarly(action.reason);
            } finally {
                this.interrupting = false;
            }
            return { accepted: false };
        }
        if (this.busy) throw new WebBattleError(409, '战斗正在结算，请等待当前操作完成');
        if (revision !== this.revision) throw new WebBattleError(409, '战斗状态已更新，请按最新状态操作');
        const playerInput = this.playerInstruction(action);
        if (action.kind !== 'continue') this.recordActionCheckpoint(action);
        this.runtime.recordPlayerInput?.(playerInput ?? '/continue');
        this.launchRun(playerInput);
        return { accepted: true };
    }

    private askPlayer(request: AskPlayerRequest, signal?: AbortSignal): Promise<AskPlayerAnswer> {
        if (this.closePromise || this.interrupting) {
            return Promise.reject(new Error('战斗会话已关闭，无法向玩家提问'));
        }
        if (signal?.aborted) {
            return Promise.reject(new Error('提问已取消'));
        }
        if (this.activeQuestion) {
            return Promise.reject(new Error('已有尚未回答的玩家提问，不能并发重复提问'));
        }

        const view: PendingPlayerQuestion = {
            questionId: randomUUID(),
            question: request.question,
            options: [...request.options],
            multiSelect: request.multiSelect,
            minSelect: request.minSelect,
            maxSelect: request.maxSelect,
            allowCustom: request.allowCustom,
        };

        return new Promise<AskPlayerAnswer>((resolve, reject) => {
            const onAbort = () => {
                if (this.activeQuestion?.view.questionId !== view.questionId) return;
                this.activeQuestion = undefined;
                this.syncPendingQuestionView(null);
                reject(new Error('提问已取消'));
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            const cleanup = () => {
                signal?.removeEventListener('abort', onAbort);
            };
            this.activeQuestion = { view, resolve, reject, cleanup };
            this.syncPendingQuestionView(view);
            this.emit({ type: 'question_asked', battleId: this.id, question: view });
        });
    }

    private cancelActiveQuestion(reason: string): void {
        const pending = this.activeQuestion;
        if (!pending) return;
        this.activeQuestion = undefined;
        pending.cleanup();
        this.syncPendingQuestionView(null);
        pending.reject(new Error(reason));
    }

    private syncPendingQuestionView(question: PendingPlayerQuestion | null): void {
        if (!this.pendingView) return;
        this.pendingView = {
            ...this.pendingView,
            revision: this.revision,
            pendingQuestion: question,
        };
    }

    private answerQuestion(action: Extract<BattleAction, { kind: 'answerQuestion' }>): void {
        const pending = this.activeQuestion;
        if (!pending || pending.view.questionId !== action.questionId) {
            throw new WebBattleError(409, '当前没有匹配的待回答问题');
        }
        const { view } = pending;
        const selectedOptions: string[] = [];
        const seen = new Set<string>();
        for (const option of action.selectedOptions ?? []) {
            if (!view.options.includes(option)) {
                throw new WebBattleError(400, '所选选项不在本次提问列表中：' + option);
            }
            if (seen.has(option)) continue;
            seen.add(option);
            selectedOptions.push(option);
        }
        const customText = action.customText?.trim();
        if (customText && !view.allowCustom) {
            throw new WebBattleError(400, '本次提问不支持自定义输入');
        }
        const total = selectedOptions.length + (customText ? 1 : 0);
        if (!view.multiSelect) {
            if (total !== 1) {
                throw new WebBattleError(400, '单选提问必须只选择一项或提交一条自定义回复');
            }
        } else if (total < view.minSelect || total > view.maxSelect) {
            throw new WebBattleError(400, `本次提问需要选择 ${view.minSelect} 至 ${view.maxSelect} 项`);
        }

        const answerParts = [...selectedOptions, ...(customText ? [customText] : [])];
        const answer = answerParts.join('；');

        this.activeQuestion = undefined;
        pending.cleanup();
        this.revision += 1;
        this.syncPendingQuestionView(null);
        this.runtime.recordPlayerInput?.('/answer ' + answer);
        this.emit({ type: 'question_answered', battleId: this.id, questionId: view.questionId, answer });
        this.emit({ type: 'battle_sync', battle: this.view });
        pending.resolve({
            selectedOptions,
            ...(customText ? { customText } : {}),
            answer,
        });
    }

    private nonPlayerIds(): string[] {
        const players = new Set(this.session.playerUnitIds);
        return this.encounter.world.units.map(unit => unit.id).filter(id => !players.has(id));
    }

    private decisionControlView() {
        return {
            decisionAiEnabled: Boolean(this.runtime.decisionAi),
            decisionAiUnitIds: this.session.getDecisionAiUnitIds(),
            decisionAgents: this.decisionManager?.getSpecs().map(({ id, name, unitIds, profile }) =>
                ({ id, name, unitIds: [...unitIds], ...(profile && { profile: structuredClone(profile) }) })) ?? [],
        };
    }

    private setDecisionControl(action: Extract<BattleAction, { kind: 'setDecisionAiControl' | 'setAllDecisionAiControl' }>) {
        const manager = this.decisionManager;
        if (!manager) {
            if (action.enabled) throw new WebBattleError(400, '当前战斗未配置独立决策 AI 运行时');
            return;
        }
        const candidates = this.nonPlayerIds();
        let ids: string[];
        if (action.kind === 'setDecisionAiControl') {
            if (!candidates.includes(action.unitId)) throw new WebBattleError(400, '独立决策 AI 仅可控制本场非玩家单位：' + action.unitId);
            ids = [action.unitId];
        } else if (!action.enabled) {
            ids = this.session.getDecisionAiUnitIds();
        } else if (this.runtime.decisionAi?.defaultMode === 'all_npcs' || !this.encounter.decisionAgents?.length) {
            ids = candidates;
        } else {
            ids = candidates.filter(id => manager.hasAgentForUnit(id));
        }
        if (action.enabled) for (const id of ids) manager.ensureUnitSpec(id);
        if (!this.session.setAllDecisionAiControl(ids, action.enabled)) return;
        this.revision++;
        if (this.pendingView) this.pendingView = { ...this.pendingView, revision: this.revision, ...this.decisionControlView() };
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    // 托管按角色写入目标状态，允许在结算期间使用旧版本提交。
    private setAutoControl(unitIds: readonly string[], enabled: boolean): boolean {
        const current = this.flow.currentUnitId;
        const wasWaitingForUnit = current !== null && unitIds.includes(current) && this.session.needsPlayerInput;
        try {
            let changed = false;
            for (const unitId of unitIds) {
                if (this.session.setUnitAutoControl(unitId, enabled)) changed = true;
            }
            if (!changed) return false;
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new WebBattleError(400, error.message);
        }
        this.revision += 1;
        if (this.pendingView) {
            // 保留最近已提交的战况，避免把 operation 中的临时写入广播出去。
            const pending = this.pendingView;
            const unit = pending.units.find(candidate => candidate.id === pending.currentUnitId);
            const needsPlayerInput = pending.currentUnitId !== null && unitIds.includes(pending.currentUnitId)
                ? !enabled && pending.phase === 'acting' && (unit?.resources.HP?.current ?? 0) > 0
                : pending.needsPlayerInput;
            this.pendingView = {
                ...pending,
                revision: this.revision,
                aiControlledPlayerUnitIds: this.session.getAiControlledPlayerUnitIds(),
                needsPlayerInput,
            };
        }
        this.emit({ type: 'battle_sync', battle: this.view });
        if (enabled && wasWaitingForUnit && !this.busy && !this.session.needsPlayerInput) {
            this.launchRun();
            return true;
        }
        return false;
    }

    // 反应策略在非结算期间允许切换，立即更新快照并同步前端。
    private setReactionPolicy(unitId: string, reactionId: string, policy: ReactionPolicy): void {
        try {
            if (!this.session.setReactionPolicy(unitId, reactionId, policy)) return;
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            throw new WebBattleError(400, error.message);
        }
        this.revision += 1;
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private settleEarly(rawReason?: string): void {
        const phase = this.encounter.world.battleState.phase;
        if (phase === 'finished') throw new WebBattleError(409, '战斗已结束');
        if (phase === 'preparing') throw new WebBattleError(409, '战斗尚未开始');
        this.recordCheckpoint('提前结算', this.encounter.world.units.find(unit => unit.id === this.flow.currentUnitId));
        const reason = rawReason?.trim() || '战斗中途终止';
        this.error = undefined;
        const endActivity = this.busy;
        this.pendingView = undefined;
        this.runtime.recordPlayerInput?.('/settle ' + reason);
        this.flow.finishBattle(reason);
        this.pushNarration({
            text: `战斗提前结算：${reason}`,
            tone: 'normal',
            round: this.encounter.world.battleState.round,
        });
        this.revision += 1;
        if (endActivity) this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private recordActionCheckpoint(action: Extract<BattleAction, {
        kind: 'move' | 'skill' | 'item' | 'equipment' | 'endTurn' | 'delayTurn' | 'pluginAction';
    }>): void {
        const { world } = this.encounter;
        // playerInstruction 已校验当前角色、技能和物品。
        const actor = world.units.find(unit => unit.id === this.flow.currentUnitId)!;
        let title: string;
        switch (action.kind) {
            case 'move': title = `移至 (${action.x}, ${action.y})`; break;
            case 'skill': {
                const skill = availableSkills(actor, world).find(skill => skill.id === action.skillId)!;
                title = `施放「${skill.name}」`;
                break;
            }
            case 'item': {
                const item = actor.items.find(item => item.id === action.itemId)!;
                title = `使用「${item.name}」`;
                break;
            }
            case 'equipment': {
                const equipment = actor.equipments.find(equipment => equipment.id === action.equipmentId)!;
                title = `${action.isEquipped ? '穿戴' : '卸下'}「${equipment.name}」`;
                break;
            }
            case 'endTurn': title = '结束回合'; break;
            case 'delayTurn': title = '延迟行动'; break;
            case 'pluginAction': title = `执行「${action.action}」`; break;
        }
        this.recordCheckpoint(title, actor);
    }

    private recordCheckpoint(title: string, actor?: Unit, isAnchor = false): void {
        if (!isAnchor && this.checkpoints.empty) this.recordCheckpoint('战斗开始', undefined, true);
        const { world } = this.encounter;
        this.checkpoints.record({
            title, isAnchor, round: world.battleState.round,
            actorId: actor?.id ?? null, actorName: actor?.name ?? '',
            actionLabel: actor ? `${actor.name} · ${title}` : title,
            narration: this.narrations.at(-1)?.text ?? '',
            // 普通格只存于 battleMap；特殊静态地形和动态地表都在 surfaceEffects 中。
            hasHazardSurface: !!terrainState(world)?.surfaceEffects.some(surface => surface.cells.length > 0),
            units: world.units.map(({ id, name, teamId, resources }) => ({
                id, name, teamId, hp: resources.HP?.current ?? 0, maxHp: resources.HP?.max ?? 0,
            })),
        }, {
            world: new WorldSnapshot(world), session: this.session.captureSessionState(),
            narrations: this.narrations.slice(), extras: structuredClone({
                hooks: this.hooks.captureExtras?.(), decisionManager: this.decisionManager?.captureState(), speeches: this.speeches,
            }),
            logCursor: this.runtime.captureLogCursor?.(),
        });
    }

    private async stopRun(reason: string): Promise<void> {
        this.runGeneration++;
        this.decisionTurn?.abort();
        this.reactionTurn?.abort();
        this.cancelActiveQuestion(reason);
        try {
            await Promise.all([this.session.abortAndWaitIdle(), this.decisionManager?.abortAllAndWaitIdle(), this.hooks.abortAndWaitIdle?.()]);
        } finally {
            // 即便提问订阅者在 prompt() 返回前立即回档，也要等该次应用层结算退出。
            await this.activeRunPromise;
        }
    }

    private async stopForLifecycle(reason: string, stopIdle = false) {
        // 助手的 AbortSignal 会中止它发起的裁判结算，独立的棋盘任务由宿主中止。
        const owned = !!this.detachAssistantCommand;
        const assistant = this.assistantSession?.abortAndWaitIdle();
        await Promise.all([assistant, (this.busy || stopIdle) && !owned ? this.stopRun(reason) : undefined]);
    }

    private async rollback(checkpointId: string): Promise<void> {
        if (!this.checkpoints.get(checkpointId)) throw new WebBattleError(404, '检查点不存在');
        const endActivity = this.busy && (!!this.decisionManager || !!this.detachAssistantCommand);
        this.interrupting = true;
        try {
            await this.stopForLifecycle('战斗已回溯', true);
            if (this.closePromise) throw new WebBattleError(409, '战斗会话已关闭');
            const target = this.checkpoints.rollbackTo(checkpointId)!;
            this.session.restoreSessionState(target.session);
            this.narrations.splice(0, this.narrations.length, ...target.narrations);
            const extras = structuredClone(target.extras);
            if (extras?.decisionManager) {
                const initialized = new Set(extras.decisionManager.instances.filter(i => i.state.initialized).map(i => i.spec.id));
                for (const [id, unsubscribe] of this.decisionSubscriptions) {
                    if (initialized.has(id)) continue;
                    unsubscribe();
                    this.decisionSubscriptions.delete(id);
                }
                this.decisionManager?.restoreState(extras.decisionManager);
            }
            this.speeches.splice(0, this.speeches.length, ...(extras?.speeches ?? []));
            this.hooks.restoreExtras?.(extras?.hooks);
            if (target.logCursor !== undefined) this.runtime.restoreLogCursor?.(target.logCursor);
            try {
                this.hooks.onRollback?.(structuredClone(target.summary));
            } catch (error) {
                console.error('通知回溯完成失败', error);
            }
            this.error = undefined;
            this.operationFailure = undefined;
            this.operationBaseline = undefined;
            this.operationStartRound = undefined;
            this.finalReply = undefined;
            await this.assistantSession?.notifyRollback(target.summary);
            this.rollbackSeq++;
            this.revision++;
        } finally {
            this.pendingView = undefined;
            this.interrupting = false;
        }
        if (endActivity) this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    close(): Promise<void> {
        return this.closePromise ??= this.dispose();
    }

    private async dispose(): Promise<void> {
        try {
            this.interrupting = true;
            await this.stopForLifecycle('战斗会话已关闭');
            this.unsubscribeAssistant?.();
            this.unsubscribe?.();
            for (const unsubscribe of this.decisionSubscriptions.values()) unsubscribe();
            this.decisionSubscriptions.clear();
            if (this.busy) {
                this.endRunActivity();
            }
            this.listeners.clear();
            this.decisionManager?.dispose();
            this.pendingView = undefined;
            this.checkpoints.clear();
            await this.runtime.close?.();
        } catch (error) {
            console.error('关闭战斗会话失败', error);
        }
    }

    get pluginHost() { return this.encounter.world.pluginHost; }

    snapshot(busy: boolean) {
        const { world, title, turnOrder, map } = this.encounter;
        const { battleMap, battleState, pluginHost, resolvedMods } = world;
        const enabled = [...new Set([...pluginHost.pluginIds, ...(resolvedMods?.enabledPluginIds ?? [])])];
        const mods = [...(resolvedMods?.mods ?? [])];
        const catalog = pluginHost.serializeCatalog(world);
        const extensions = pluginHost.serializeClientState(world);
        return {
            ...(enabled.length || mods.length ? { plugins: { enabled, mods } } : {}),
            ...(Object.keys(catalog).length ? { catalog } : {}),
            ...(Object.keys(extensions).length ? { extensions } : {}),
            battleId: this.id,
            revision: this.revision,
            ...this.assistantView(),
            rollbackSeq: this.rollbackSeq,
            checkpoints: this.checkpoints.listSummaries(),
            title,
            map,
            width: battleMap.width,
            height: battleMap.height,
            heights: battleMap.grids.map(row => row.map(grid => grid.height)),
            units: world.units.map(unit => unitView(unit, this.encounter, (unitId, reactionId) =>
                this.session.getReactionPolicy(unitId, reactionId))),
            ...this.decisionControlView(),
            speeches: this.speeches.map(entry => ({ ...entry })),
            playerUnitIds: this.session.playerUnitIds,
            aiControlledPlayerUnitIds: this.session.getAiControlledPlayerUnitIds(),
            turnOrder: battleState.phase === 'preparing' ? [...turnOrder] : [...battleState.turnOrder],
            turnDiagonalSteps: { ...battleState.turnDiagonalSteps },
            delayedUnitIds: [...(battleState.delayedUnitIds ?? [])],
            round: battleState.round,
            phase: battleState.phase,
            currentUnitId: this.flow.currentUnitId,
            needsPlayerInput: this.session.needsPlayerInput,
            busy,
            pendingQuestion: this.activeQuestion?.view ?? null,
            endReason: battleState.endReason,
            narrations: this.narrations.map(entry => ({ ...entry })),
            error: this.error,
        };
    }

    private playerInstruction(
        action: Exclude<BattleAction, { kind: 'assistantChat' | 'assistantAbort' | 'assistantClear' | 'setAutoControl' | 'setDecisionAiControl' | 'setAllDecisionAiControl' | 'setReactionPolicy' | 'answerQuestion' | 'rollback' | 'toggleCheckpointPin' }>,
    ): string | undefined {
        const { world } = this.encounter;
        const invalidActionStatus = action.kind === 'delayTurn' ? 400 : 409;
        if (world.battleState.phase === 'finished') throw new WebBattleError(invalidActionStatus, '战斗已结束');
        if (action.kind === 'continue') {
            if (this.session.needsPlayerInput) throw new WebBattleError(409, '当前回合需要玩家选择行动');
            return undefined;
        }

        const currentUnit = world.units.find(unit => unit.id === this.flow.currentUnitId);
        if (!this.session.needsPlayerInput || !currentUnit) {
            throw new WebBattleError(invalidActionStatus, '当前阶段不接受玩家行动');
        }
        const actor = currentUnit.name + '（' + currentUnit.id + '）';

        switch (action.kind) {
            case 'pluginAction': {
                const instruction = world.pluginHost.handlePlayerAction(world, currentUnit, action);
                if (instruction === undefined) throw new WebBattleError(400, '插件未注册或不支持玩家行动：' + action.pluginId);
                return instruction;
            }
            case 'move': {
                const { x, y } = action;
                if (x < 0 || y < 0 || x >= world.battleMap.width || y >= world.battleMap.height) {
                    throw new WebBattleError(400, '目标坐标超出地图范围');
                }
                if (world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y
                    && (unit.resources.HP?.current ?? 0) > 0)) {
                    throw new WebBattleError(400, '目标格已有存活单位');
                }
                const route = findFastestPath(world, currentUnit, { x, y });
                if (!route.reachable) throw new WebBattleError(400, '目标格不可达');
                const move = currentUnit.resources.MOVE;
                if (move && route.moveCost > move.current) {
                    throw new WebBattleError(400, `移动需要 ${route.moveCost} MOVE，当前仅剩 ${move.current} MOVE`);
                }
                const hazards = route.hazards.map(cell => {
                    const labels = cell.items.map(item => item.label).join('、');
                    return `(${cell.x}, ${cell.y}) ${labels}`;
                });
                const attackers = route.opportunityAttackers.map(enemy => `${enemy.unitName}（${enemy.unitId}）`);
                return `${actor}移动到 (${x}, ${y})，消耗 ${route.moveCost} MOVE。`
                    + `沿途特殊格：${hazards.join('；') || '无'}。潜在借机攻击者：${attackers.join('、') || '无'}。`
                    + '本条只移动，保持当前回合。';
            }
            case 'skill': {
                const skill = availableSkills(currentUnit, world).find(candidate => candidate.id === action.skillId);
                if (!skill) throw new WebBattleError(400, '当前角色没有这个技能');
                if ((skill.remainingCooldown ?? 0) > 0) {
                    throw new WebBattleError(400, `「${skill.name}」仍在冷却中（剩余 ${skill.remainingCooldown} 回合）`);
                }
                if (skill.remainingUses !== undefined && skill.remainingUses <= 0) {
                    throw new WebBattleError(400, `「${skill.name}」本场使用次数已耗尽`);
                }
                const { kind } = skill;
                if (kind === 'dash' || kind === 'defend' || kind === 'disengage' || kind === 'evacuate') {
                    const isSelfTarget = action.target.kind === 'self'
                        || (action.target.kind === 'unit' && action.target.unitId === currentUnit.id);
                    if (!isSelfTarget) {
                        const name = kind === 'dash' ? '疾跑' : skill.name;
                        throw new WebBattleError(400, name + '只能对自身使用');
                    }
                }
                if ((kind === 'basicAttack' || kind === 'dash' || kind === 'defend' || kind === 'disengage' || kind === 'help' || kind === 'throw')
                    && (currentUnit.resources.ACTION?.current ?? 0) < 1) {
                    throw new WebBattleError(400, '本回合没有可用的动作');
                }
                if ((kind === 'jump' || kind === 'shove' || kind === 'grab') && (currentUnit.resources.BONUS_ACTION?.current ?? 0) < 1) {
                    throw new WebBattleError(400, '本回合没有可用的附赠动作');
                }
                if (skill.costSpec && !skill.costSpec.conditional) {
                    const { action: actionCost, actionAmount = 1, resources } = skill.costSpec;
                    if (actionCost !== undefined && actionCost !== 'NONE') {
                        const current = currentUnit.resources[actionCost]?.current ?? 0;
                        if (current < actionAmount) {
                            throw new WebBattleError(
                                400,
                                actionAmount > 1
                                    ? `「${skill.name}」需要 ${actionAmount} ${actionCostLabels[actionCost]}，当前仅剩 ${current}`
                                    : `本回合没有可用的${actionCostLabels[actionCost]}`,
                            );
                        }
                    }
                    for (const { resource, amount } of resources ?? []) {
                        const current = currentUnit.resources[resource]?.current ?? 0;
                        if (current < amount) {
                            throw new WebBattleError(400, `「${skill.name}」需要 ${amount} ${resource}，当前仅剩 ${current}`);
                        }
                    }
                }
                const tracksUses = skill.maxUses !== undefined || skill.remainingUses !== undefined;
                const skillStateChanges = [];
                if (skill.cooldownRounds !== undefined) skillStateChanges.push('写入冷却');
                if (tracksUses) skillStateChanges.push('扣减剩余次数');
                const stateReminder = skillStateChanges.length
                    ? `施放后请在同一 operation 中使用 update_skill_state ${skillStateChanges.join('并')}。`
                    : '';
                const instruction = `${actor}使用「${skill.name}」（${skill.id}，kind=${kind}）。`;
                const actorCoord = {
                    x: currentUnit.gridPosition.x,
                    y: currentUnit.gridPosition.y,
                    height: getCellHeight(world.battleMap, currentUnit.gridPosition.x, currentUnit.gridPosition.y),
                };
                const formatReachNote = (distance: number, targetKind: string) => (
                    distance <= 1
                        ? `相邻${targetKind}`
                        : `相距 ${distance} 格的${targetKind}（当前超过常规相邻 1 格，请结合角色体型、臂展、触及范围或特殊能力裁定是否能够及或如何生效）`
                );
                const resolveLivingTarget = (skillLabel: string): { targetUnit: Unit; distance: number } => {
                    if (action.target.kind !== 'unit') {
                        throw new WebBattleError(400, `${skillLabel}必须指定一名存活角色`);
                    }
                    const targetUnitId = action.target.unitId;
                    const targetUnit = world.units.find(unit => unit.id === targetUnitId);
                    if (!targetUnit || (targetUnit.resources.HP?.current ?? 0) <= 0) {
                        throw new WebBattleError(400, '目标角色不存在或已倒下');
                    }
                    if (targetUnit.id === currentUnit.id) {
                        throw new WebBattleError(400, `${skillLabel}不能以自身为目标`);
                    }
                    const targetCoord = {
                        x: targetUnit.gridPosition.x,
                        y: targetUnit.gridPosition.y,
                        height: getCellHeight(world.battleMap, targetUnit.gridPosition.x, targetUnit.gridPosition.y),
                    };
                    return { targetUnit, distance: gridDistance3D121(actorCoord, targetCoord) };
                };
                switch (kind) {
                    case 'dash':
                        return instruction + (stateReminder ? '' : '仅')
                            + '通过 execute_operations 调用 dash，保持当前回合。' + stateReminder;
                    case 'defend':
                        return instruction + "扣除 1 ACTION，用 add_buff 添加「防御姿态」（category: 'buff'，remainingRounds: 1），"
                            + '持续至自身下次 turn_start（期间所有针对自身的攻击检定处于劣势，不含反击），保持当前回合。' + stateReminder;
                    case 'disengage':
                        return instruction + "扣除 1 ACTION，用 add_buff 添加「脱离」（category: 'buff'，remainingRounds: 1），"
                            + '本回合自主移动与跳跃不触发敌方借机攻击，保持当前回合。' + stateReminder;
                    case 'help': {
                        const isSelfHelp = action.target.kind === 'self'
                            || (action.target.kind === 'unit' && action.target.unitId === currentUnit.id);
                        if (isSelfHelp) {
                            return `${actor}对自身使用「${skill.name}」（${skill.id}，kind=help）进行自救。`
                                + '扣除 1 ACTION，仅可按协助白名单解除自身浅层物理负面状态（扶起倒地/失衡/踉跄、拍灭普通着火、挣脱普通物理束缚/网缚/纠缠）；'
                                + '不可解除石化、冻结、麻痹、眩晕、变形、中毒、流血、诅咒、沉默、致盲及 HP 归 0 的倒下状态。保持当前回合。' + stateReminder;
                        }
                        const { targetUnit, distance } = resolveLivingTarget(skill.name);
                        const relationLabel = targetUnit.teamId === currentUnit.teamId ? '友军' : '非友方角色';
                        return `${actor}对${formatReachNote(distance, relationLabel)}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=help）。`
                            + '扣除 1 ACTION，仅可按协助白名单解除浅层物理负面状态（唤醒睡眠或轻度恍惚、扶起倒地/失衡/踉跄、拍灭普通着火、协助挣脱普通物理束缚/网缚/纠缠）；'
                            + '不可解除石化、冻结、麻痹、眩晕、变形、中毒、流血、诅咒、沉默、致盲及 HP 归 0 的倒下状态。保持当前回合。' + stateReminder;
                    }
                    case 'evacuate': {
                        const onExit = terrainState(world)?.props.some(prop => isEvacuationPoint(prop)
                            && prop.gridPosition.x === actorCoord.x && prop.gridPosition.y === actorCoord.y);
                        if (!onExit) throw new WebBattleError(400, '撤离需要站在撤离点格上');
                        return instruction + '先判定定身、束缚等状态是否允许脱战。允许时在 execute_operations 中扣除 1 ACTION 与 1 BONUS_ACTION，'
                            + `再调用 remove_unit（unitId="${currentUnit.id}", reasonKind="evacuated", reason="成功撤离"），写入 BG3 风格撤离战报。`
                            + `若${currentUnit.teamId}阵营所有未倒下成员均已撤离，调用 finish_battle 结算「撤离成功」。`;
                    }
                    case 'jump': {
                        if (action.target.kind !== 'cell') {
                            throw new WebBattleError(400, '跳跃必须指定一个空地落点');
                        }
                        const { x, y } = action.target;
                        if (!world.battleMap.grids[y]?.[x]) {
                            throw new WebBattleError(400, '目标坐标超出地图范围');
                        }
                        if (x === actorCoord.x && y === actorCoord.y) {
                            throw new WebBattleError(400, '跳跃目标格不能是当前所在格');
                        }
                        if (world.units.some(other => (other.resources.HP?.current ?? 0) > 0
                            && other.gridPosition.x === x && other.gridPosition.y === y)) {
                            throw new WebBattleError(400, '目标格已有存活单位');
                        }
                        const jump = evaluateJumpInWorld(world, currentUnit, action.target);
                        const move = currentUnit.resources.MOVE;
                        if (move && move.current < jump.moveCost) {
                            throw new WebBattleError(
                                400,
                                `跳跃至 (${x}, ${y}) 需要 ${jump.moveCost} MOVE（平面 ${jump.planarDistance} + 爬升 ${jump.climbCost}），当前仅剩 ${move.current} MOVE`,
                            );
                        }
                        const obstacleClause = jump.blockedReason
                            ? `路径/落点阻挡事实：${jump.blockedReason}（常规角色会被阻挡，若角色具备飞行、超凡跳跃或特殊手段可按爽快优先酌情裁定）。`
                            : '';
                        const fallClause = jump.fallDamageDice > 0
                            ? `主动跳落高差 ${jump.dropHeight} 级（超过安全高度 2 级，超出 ${jump.fallDamageDice} 级），落地请按当前生效战斗规则的相对刻度结算坠落伤害。`
                            : '主动跳落高差不超过 2 级，安全落地无坠落伤害。';
                        return `${actor}使用「${skill.name}」（${skill.id}，kind=jump）从 (${actorCoord.x}, ${actorCoord.y})（高度 ${jump.fromHeight}）跃向空地 (${x}, ${y})（高度 ${jump.toHeight}）。`
                            + `扣除 1 BONUS_ACTION 与 ${jump.moveCost} MOVE（平面距离 ${jump.planarDistance} + 爬升 ${jump.climbCost}），用 move_unit（style: 'jump'）移动至 (${x}, ${y})。`
                            + '若起跳离开存活且未被强控的敌方近战相邻范围且当前未处于「脱离」状态，按规则先结算敌方借机攻击。'
                            + obstacleClause
                            + (jump.landingHazards.length ? `落点事实：${jump.landingHazards.join('；')}。` : '')
                            + fallClause + '本条只结算本次跳跃，保持当前回合。' + stateReminder;
                    }
                    case 'shove': {
                        const strengthMod = Math.floor((currentUnit.stats.strength - 10) / 2);
                        const pushCells = 1 + Math.max(0, Math.floor(strengthMod / 2));
                        if (action.target.kind === 'prop') {
                            const { propId } = action.target;
                            const prop = terrainState(world)?.props.find(entry => entry.id === propId);
                            if (!prop) throw new WebBattleError(400, '目标物件不存在');
                            const { x, y } = prop.gridPosition;
                            const height = getCellHeight(world.battleMap, x, y);
                            const distance = gridDistance3D121(actorCoord, { x, y, height });
                            const pushableNote = prop.pushable === true
                                ? ''
                                : '该物件默认标为不易推动，请结合角色力量、体型与场景裁定是否需高难度力量检定或无法撼动。';
                            const dx = Math.sign(x - actorCoord.x);
                            const dy = Math.sign(y - actorCoord.y);
                            return instruction + `目标为${formatReachNote(distance, '场景物件')}${describeProp(prop)}。${pushableNote}扣除 1 BONUS_ACTION，力量调整值 ${strengthMod}。`
                                + `按物件重量与规则决定直接推动或进行力量检定。成功后沿远离推挤者的方向 (${dx}, ${dy}) 推动，基础位移 ${pushCells} 格。`
                                + `用 update_prop 更新 ${propId} 的 gridPosition，按规则结算沿途碾压、下坡滚落、碰撞或爆炸，保持当前回合。` + stateReminder;
                        }
                        const { targetUnit, distance } = resolveLivingTarget(skill.name);
                        if (targetUnit.teamId === currentUnit.teamId) {
                            return `${actor}对${formatReachNote(distance, '友军')}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=shove）。`
                                + `扣除 1 BONUS_ACTION；目标为友军免检定必成功，将其沿远离推挤者方向强制位移至多 ${pushCells} 格`
                                + "（move_unit 使用 style: 'forced'，不触发借机攻击，并按规则结算碰撞与坠落），保持当前回合。" + stateReminder;
                        }
                        return `${actor}对${formatReachNote(distance, '目标')}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=shove）。`
                            + `扣除 1 BONUS_ACTION，按当前生效战斗规则判定推挤对抗（若目标处于非石化的强控状态则免检定必成功）；成功后将其沿远离推挤者方向强制位移 ${pushCells} 格`
                            + "（move_unit 使用 style: 'forced'，不触发借机攻击，并按当前规则刻度结算碰撞与坠落），保持当前回合。" + stateReminder;
                    }
                    case 'interact': {
                        if (action.target.kind !== 'prop') {
                            throw new WebBattleError(400, '交互必须指定一个场景物件');
                        }
                        const { propId } = action.target;
                        const prop = terrainState(world)?.props.find(entry => entry.id === propId);
                        if (!prop || isEvacuationPoint(prop)) {
                            throw new WebBattleError(400, '目标物件不存在或不可交互');
                        }
                        const { x, y } = prop.gridPosition;
                        const height = getCellHeight(world.battleMap, x, y);
                        const distance = gridDistance3D121(actorCoord, { x, y, height });
                        return `${actor}对${formatReachNote(distance, '场景物件')}${describeProp(prop)}使用「${skill.name}」（${skill.id}，kind=interact）。`
                            + '默认扣除 1 BONUS_ACTION（若物件自身规则另有说明则从其规则），按物件描述与当前战局结算交互结果，保持当前回合。' + stateReminder;
                    }
                    case 'grab': {
                        if (action.target.kind === 'prop') {
                            const { propId } = action.target;
                            const prop = terrainState(world)?.props.find(entry => entry.id === propId);
                            if (!prop || isEvacuationPoint(prop)) {
                                throw new WebBattleError(400, '目标物件不存在或不可拾取');
                            }
                            const { x, y } = prop.gridPosition;
                            const height = getCellHeight(world.battleMap, x, y);
                            const distance = gridDistance3D121(actorCoord, { x, y, height });
                            return `${actor}对${formatReachNote(distance, '场景物件')}${describeProp(prop)}使用「${skill.name}」（${skill.id}，kind=grab）。`
                                + '扣除 1 BONUS_ACTION，按力量与物件重量裁定拾取或搬起（必要时进行力量检定），记录携带状态以便后续移动或【投掷】，保持当前回合。' + stateReminder;
                        }
                        const { targetUnit, distance } = resolveLivingTarget(skill.name);
                        const relation = targetUnit.teamId === currentUnit.teamId ? '友军' : '敌方角色';
                        return `${actor}对${formatReachNote(distance, relation)}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=grab）。`
                            + '扣除 1 BONUS_ACTION，按当前生效抓举规则判定并结算抓举/擒制状态，保持当前回合。' + stateReminder;
                    }
                    case 'throw': {
                        const { targetPhrase, radiusClause } = resolveActionTargetDescription(
                            world, currentUnit, skill.targeting, action.target,
                        );
                        return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}，kind=throw）。${radiusClause}`
                            + '扣除 1 ACTION；若已通过【拾取】举起物件或敌人则将其砸向目标并按相对刻度结算撞击、坠落、元素引爆或双撞效果且解除「被擒制/举起」；未举起目标时按投掷武器/道具或场景顺手小物件裁定，保持当前回合。' + stateReminder;
                    }
                    case 'improvise': {
                        const { targetPhrase, radiusClause } = resolveActionTargetDescription(
                            world, currentUnit, skill.targeting, action.target,
                        );
                        return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}，kind=improvise）。${radiusClause}`
                            + '请调用 ask_player 以沉浸式 DM 口吻询问玩家打算对该目标做什么（可顺手给出 2～3 个贴合目标与场景的灵感选项并保留自由输入槽 allowCustom=true），收到回复后动态裁定合理代价、检定与爽快回报，保持当前回合。' + stateReminder;
                    }
                }
                const { targetPhrase, radiusClause } = resolveActionTargetDescription(
                    world, currentUnit, skill.targeting, action.target,
                );
                return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}）。${radiusClause}本条只施放这个技能，保持当前回合。${stateReminder}`;
            }
            case 'item': {
                const item = currentUnit.items.find(candidate => candidate.id === action.itemId);
                if (!item) throw new WebBattleError(400, '当前角色没有这个物品');
                if (item.count <= 0) throw new WebBattleError(400, '该物品数量不足');
                const { targetPhrase, radiusClause } = resolveActionTargetDescription(
                    world, currentUnit, item.targeting, action.target,
                );
                return `${actor}${targetPhrase}使用物品「${item.name}」（${item.id}，剩余数量 ${item.count}）。${radiusClause}本条只使用这个物品，按其规则结算效果并用 change_item_count 扣减物品数量，保持当前回合。`;
            }
            case 'equipment': {
                const equipment = currentUnit.equipments.find(candidate => candidate.id === action.equipmentId);
                if (!equipment) throw new WebBattleError(400, '当前角色没有这件装备');
                if (equipment.isEquipped === action.isEquipped) {
                    throw new WebBattleError(400, action.isEquipped ? '该装备已经处于穿戴状态' : '该装备已经处于未穿戴状态');
                }
                const verb = action.isEquipped ? '穿戴' : '卸下';
                return `${actor}${verb}装备「${equipment.name}」（${equipment.id}，部位：${equipment.slot}）。本条只切换该装备穿戴状态，用 set_equipment_state 写入并按规则结算相关代价或同部位替换，保持当前回合。`;
            }
            case 'endTurn':
                return actor + '结束回合。';
            case 'delayTurn':
                try {
                    this.flow.validateDelayCurrentTurn();
                } catch (error) {
                    if (!(error instanceof Error)) throw error;
                    throw new WebBattleError(400, error.message);
                }
                return `${actor}选择延迟行动。仅通过 execute_operations 调用 delay_turn 将本角色移至本轮末尾，随后按规则继续自动结算，直到下一个需要玩家输入的回合或战斗结束。`;
            case 'settle':
                throw new WebBattleError(400, '提前结算无需生成玩家指令');
        }
    }

    private launchRun(playerInput?: string, god = false) {
        this.error = undefined;
        this.pendingView = this.snapshot(true);
        const generation = this.runGeneration;
        this.emit({
            type: 'activity_start',
            scope: 'battle',
            battleId: this.id,
            actorId: this.flow.currentUnitId,
        });
        if (generation !== this.runGeneration) return;
        const runPromise = this.runPrepared(generation, playerInput, god).finally(() => {
            if (this.activeRunPromise === runPromise) this.activeRunPromise = undefined;
            if (generation === this.runGeneration) this.finishRun();
        });
        this.activeRunPromise = runPromise;
        return runPromise;
    }

    private async runPrepared(generation: number, playerInput?: string, god = false): Promise<void> {
        try {
            if (god && playerInput !== undefined) {
                await this.captureStep(() => this.session.stepGodCommand(playerInput));
                return;
            }
            if (playerInput !== undefined) await this.step(playerInput);
            const maxAutomaticSteps = this.encounter.turnOrder.length * 3 + 1;
            for (let automaticSteps = 0; generation === this.runGeneration && !this.session.needsPlayerInput && this.encounter.world.battleState.phase !== 'finished'; automaticSteps++) {
                if (automaticSteps === maxAutomaticSteps) throw new Error('自动结算已暂停，可查看当前状态后继续');
                if (this.session.needsDecisionAiInput && this.decisionManager) {
                    await this.playDecisionTurn(this.decisionManager, this.flow.currentUnitId!);
                } else if (!await this.step() && !this.session.needsPlayerInput && !this.session.needsDecisionAiInput) {
                    throw new Error('自动结算已暂停，可查看当前状态后继续');
                }
            }
        } catch (error) {
            if (generation === this.runGeneration && (god || this.encounter.world.battleState.phase !== 'finished')) {
                this.error = error instanceof Error ? error.message : '本次战斗结算失败';
            }
        }
    }

    private finishRun() {
        if (this.checkpoints.empty && this.session.needsPlayerInput) this.recordCheckpoint('战斗开始', undefined, true);
        this.cancelActiveQuestion('本次结算已结束');
        this.revision++;
        this.endRunActivity();
        this.emit({ type: 'battle_sync', battle: this.view });
    }

    private endRunActivity() {
        this.detachAssistantCommand?.();
        this.pendingView = undefined;
        this.emit({ type: 'activity_end', scope: 'battle', battleId: this.id, error: this.error });
    }

    private async triggerDecisionAiReaction(
        request: DecisionAiReactionRequest,
        signal?: AbortSignal,
    ): Promise<DecisionAiReactionResponse> {
        if (this.closePromise || this.interrupting) {
            throw new Error('战斗会话已关闭，无法唤醒决策 AI');
        }
        const manager = this.decisionManager;
        if (!manager) {
            return {
                reactions: [],
                skipped: request.unitIds.map(unitId => ({ unitId, reason: '当前战斗未启用独立决策 AI' })),
            };
        }
        const controller = new AbortController();
        this.reactionTurn = controller;
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        try {
            const batch = await manager.reactUnits({
                unitIds: request.unitIds,
                activeUnitIds: this.session.getDecisionAiUnitIds(),
                event: request.event,
                allNarrations: this.narrations.map(entry => entry.text),
                allSpeeches: this.speeches,
                signal: combined,
            });
            return {
                reactions: batch.reactions.map(item => ({
                    agentId: item.agentId,
                    agentName: item.agentName,
                    unitIds: item.unitIds,
                    speeches: item.speeches.map(({ unitId, unitName, text, tone, targetUnitId }) => ({
                        unitId, unitName, text, tone, ...(targetUnitId ? { targetUnitId } : {}),
                    })),
                    ...(item.attitude ? { attitude: item.attitude } : {}),
                    ...(item.timedOut ? { timedOut: true } : {}),
                    ...(item.error ? { error: item.error } : {}),
                })),
                ...(batch.skipped ? { skipped: batch.skipped } : {}),
            };
        } finally {
            if (this.reactionTurn === controller) this.reactionTurn = undefined;
        }
    }

    private async playDecisionTurn(manager: DecisionAgentManager, unitId: string) {
        const controller = new AbortController();
        this.decisionTurn = controller;
        try {
            await manager.playTurn({
                unitId, allNarrations: this.narrations.map(entry => entry.text), allSpeeches: this.speeches,
                signal: controller.signal,
                executeCommand: (instruction, allowedUnitIds, signal) =>
                    this.stepDecisionAiCommand(instruction, allowedUnitIds, unitId, signal),
            });
        } catch (error) {
            // 玩家在决策期间收回控制权时，由外层循环将本回合交还裁判。
            if (controller.signal.aborted || this.session.getDecisionAiUnitIds().includes(unitId)) throw error;
        } finally {
            this.decisionTurn = undefined;
        }
    }

    private async stepDecisionAiCommand(instruction: string, allowedUnitIds: readonly string[], unitId: string,
        signal: AbortSignal): Promise<DecisionAiCommandResult> {
        signal.throwIfAborted();
        const { world } = this.encounter;
        const startRound = world.battleState.round;
        const narrations: string[] = [];
        this.commandNarrations = narrations;
        let failure: string | undefined;
        try {
            await this.captureStep(() => this.session.stepDecisionAiCommand(instruction, allowedUnitIds));
            if (this.stepCommittedOperationCount === 0 && this.finalReply) {
                failure = this.finalReply;
            }
        } catch (error) {
            if (this.interrupting || this.closePromise || (error instanceof Error && error.name === 'AbortError')) throw error;
            failure = error instanceof Error ? error.message : String(error);
        } finally {
            this.commandNarrations = undefined;
        }
        signal.throwIfAborted();
        const { round, phase } = world.battleState;
        const currentUnitId = this.flow.currentUnitId;
        const unit = world.units.find(entry => entry.id === unitId);
        return {
            ok: failure === undefined, error: failure, narrations, round, phase, currentUnitId,
            unitStillActing: phase === 'acting' && round === startRound && currentUnitId === unitId,
            battleFinished: phase === 'finished',
            ...(unit && { unitPosition: { ...unit.gridPosition }, remainingResources: structuredClone(unit.resources) }),
        };
    }

    private step(playerInput?: string) {
        return this.captureStep(() => this.session.step(playerInput));
    }

    private async captureStep<T>(run: () => Promise<T>): Promise<T> {
        this.stepCommittedNarrationCount = 0;
        this.stepCommittedOperationCount = 0;
        this.finalReply = undefined;
        this.operationFailure = undefined;
        try {
            const changed = await run();
            if (this.operationFailure) throw new Error(this.operationFailure);
            return changed;
        } finally {
            if (this.stepCommittedOperationCount === 0 && this.stepCommittedNarrationCount === 0 && this.finalReply) {
                this.pushNarration({
                    text: this.finalReply,
                    actorId: this.flow.currentUnitId ?? undefined,
                    tone: 'normal',
                    round: this.encounter.world.battleState.round,
                });
            }
        }
    }
}
