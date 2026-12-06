import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { DecisionAgentSpec } from '../../Battle/encounters/Encounter.js';
import type { World } from '../../Battle/World/World.js';
import { createObserverTools } from '../tools/createObserverTools.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from '../tools/toolHelpers.js';
import type { BattleSpeech, DecisionTurnParams, SpeechTone } from './types.js';

const tones: readonly SpeechTone[] = ['normal', 'taunt', 'command', 'threat', 'react', 'whisper'];

export interface DecisionToolHooks {
    signal: AbortSignal;
    executeCommand: DecisionTurnParams['executeCommand'];
    pauseTimeout(): void;
    resumeTimeout(): void;
    onSpeech?: (speech: BattleSpeech) => void;
    maxCommandsPerTurn: number;
    maxSpeechesPerTurn: number;
    maxConsecutiveCommandErrors: number;
    commands: number;
    consecutiveErrors: number;
}

export function createDecisionAgentTools(world: World, spec: DecisionAgentSpec, hooks: DecisionToolHooks): AgentTool[] {
    const viewer = spec.unitIds.map(id => findUnit(world, id)).find(unit => (unit.resources.HP?.current ?? 0) > 0);
    if (!viewer) throw new Error('决策 AI 没有存活单位');
    const flow = new BattleFlow(world);
    let speeches = 0;
    function checkActing() {
        hooks.signal.throwIfAborted();
        if (world.battleState.phase !== 'acting' || !spec.unitIds.includes(flow.currentUnitId ?? '')) {
            throw new Error('当前不是管辖单位的行动阶段');
        }
    }
    return [...createObserverTools(world, { viewerTeamId: viewer.teamId }), {
        name: 'speak', label: '角色发言', description: '以管辖的存活角色身份公开发言。',
        parameters: { type: 'object', properties: {
            text: stringParameter, unitId: stringParameter, tone: { type: 'string', enum: tones }, targetUnitId: stringParameter,
        }, required: ['text'], additionalProperties: false },
        async execute(_, params) {
            checkActing();
            const input = readObject(params, ['text', 'unitId', 'tone', 'targetUnitId']);
            const text = readString(input.text, 'text').trim();
            if (Array.from(text).length > 240) throw new Error('发言最多 240 字');
            const unitId = input.unitId === undefined ? flow.currentUnitId! : readString(input.unitId, 'unitId');
            const unit = findUnit(world, unitId);
            if (!spec.unitIds.includes(unitId) || (unit.resources.HP?.current ?? 0) <= 0) throw new Error('只能以管辖的存活单位发言');
            const tone = tones.find(value => value === (input.tone === undefined ? 'normal' : input.tone));
            if (!tone) throw new Error('无效的发言语气');
            const targetUnitId = input.targetUnitId === undefined ? undefined : readString(input.targetUnitId, 'targetUnitId');
            if (speeches >= hooks.maxSpeechesPerTurn) throw new Error('已达回合发言上限');
            speeches++;
            const speech: BattleSpeech = { id: crypto.randomUUID(), agentId: spec.id, unitId, unitName: unit.name,
                text, tone, targetUnitId, round: world.battleState.round };
            hooks.onSpeech?.(speech);
            return jsonResult({ spoken: true, speech });
        },
    }, {
        name: 'issue_command', label: '向裁判下达指令', description: '描述管辖单位的行动，等待裁判返回结算结果。',
        parameters: { type: 'object', properties: { instruction: stringParameter, endTurn: { type: 'boolean' } },
            required: ['instruction'], additionalProperties: false },
        async execute(_, params, toolSignal) {
            checkActing();
            const signal = toolSignal ? AbortSignal.any([hooks.signal, toolSignal]) : hooks.signal;
            signal.throwIfAborted();
            if (hooks.commands >= hooks.maxCommandsPerTurn || hooks.consecutiveErrors >= hooks.maxConsecutiveCommandErrors) {
                throw new Error('已达回合指令或连续错误上限');
            }
            const input = readObject(params, ['instruction', 'endTurn']);
            let instruction = readString(input.instruction, 'instruction').trim();
            if (input.endTurn !== undefined && typeof input.endTurn !== 'boolean') throw new Error('endTurn 必须是布尔值');
            if (input.endTurn && !/结束(?:本|当前|我的|这个)?回合/.test(instruction)) instruction += '，随后结束本回合。';
            hooks.commands++;
            hooks.pauseTimeout();
            try {
                const result = await hooks.executeCommand(instruction, spec.unitIds, signal);
                hooks.consecutiveErrors = result.ok ? 0 : hooks.consecutiveErrors + 1;
                return jsonResult(result);
            } catch (error) {
                hooks.consecutiveErrors++;
                throw error;
            } finally {
                hooks.resumeTimeout();
            }
        },
    }];
}

export interface DecisionReactionToolHooks {
    signal: AbortSignal;
    targetUnitIds: readonly string[];
    maxSpeeches: number;
    onSpeech?: (speech: BattleSpeech, attitude?: string) => void;
}

export function createDecisionReactionTools(world: World, spec: DecisionAgentSpec, hooks: DecisionReactionToolHooks): AgentTool[] {
    let speeches = 0;
    return [{
        name: 'speak',
        label: '回合外即时回话',
        description: '以本组管辖的存活角色身份公开发言回应当前事件（不执行行动）。可附带简短 attitude 供裁判知晓角色态度（如“激怒拒和”“动摇想撤”“愿意停手”）。',
        parameters: {
            type: 'object',
            properties: {
                text: stringParameter,
                unitId: stringParameter,
                tone: { type: 'string', enum: tones },
                targetUnitId: stringParameter,
                attitude: stringParameter,
            },
            required: ['text'],
            additionalProperties: false,
        },
        async execute(_, params) {
            hooks.signal.throwIfAborted();
            const input = readObject(params, ['text', 'unitId', 'tone', 'targetUnitId', 'attitude']);
            const text = readString(input.text, 'text').trim();
            if (Array.from(text).length > 240) throw new Error('发言最多 240 字');
            const defaultUnitId = hooks.targetUnitIds.find(id => (findUnit(world, id).resources.HP?.current ?? 0) > 0)
                ?? spec.unitIds.find(id => (findUnit(world, id).resources.HP?.current ?? 0) > 0);
            const unitId = input.unitId === undefined ? defaultUnitId : readString(input.unitId, 'unitId');
            if (!unitId) throw new Error('决策 AI 没有存活单位');
            const unit = findUnit(world, unitId);
            if (!spec.unitIds.includes(unitId) || (unit.resources.HP?.current ?? 0) <= 0) throw new Error('只能以管辖的存活单位发言');
            const tone = tones.find(value => value === (input.tone === undefined ? 'react' : input.tone));
            if (!tone) throw new Error('无效的发言语气');
            const targetUnitId = input.targetUnitId === undefined ? undefined : readString(input.targetUnitId, 'targetUnitId');
            const attitude = input.attitude === undefined ? undefined : readString(input.attitude, 'attitude').trim();
            if (speeches >= hooks.maxSpeeches) throw new Error('已达本次回话发言上限');
            speeches++;
            const speech: BattleSpeech = {
                id: crypto.randomUUID(),
                agentId: spec.id,
                unitId,
                unitName: unit.name,
                text,
                tone,
                targetUnitId,
                round: world.battleState.round,
            };
            hooks.onSpeech?.(speech, attitude);
            const result = jsonResult({ spoken: true, speech, ...(attitude ? { attitude } : {}) });
            if (speeches >= hooks.maxSpeeches) result.terminate = true;
            return result;
        },
    }];
}
