import type { AgentTool } from '@earendil-works/pi-agent-core';
import { isReactionPolicy } from '../reactionPolicies.js';
import { createObserverTools } from '../tools/createObserverTools.js';
import { jsonResult, readObject, readString, readStrings, stringParameter } from '../tools/toolHelpers.js';
import { narrationCursor, newNarrations } from './turnPrompt.js';
import type { AssistantBattleStatus, AssistantCommandResult, AssistantHost, AssistantSessionOptions } from './types.js';

export interface AssistantToolTurn {
    signal: AbortSignal;
    playerText: string;
    usedGodMode: boolean;
    pauseTimeout(): void;
    resumeTimeout(): void;
}

function normalizeQuote(text: string) {
    return text.trim().replace(/\s+/gu, ' ');
}

function allies(host: AssistantHost) {
    const { world, playerUnitIds } = host.encounter;
    const teams = new Set(world.units.filter(u => playerUnitIds.includes(u.id) && u.teamId).map(u => u.teamId));
    return world.units.filter(u => playerUnitIds.includes(u.id) || teams.has(u.teamId)).map(unit => ({
        id: unit.id, name: unit.name, alive: (unit.resources.HP?.current ?? 0) > 0,
        resources: Object.fromEntries(Object.entries(unit.resources).map(([key, { current, max }]) => [key, { current, max }])),
    }));
}

export function createAssistantTools(host: AssistantHost, turn: AssistantToolTurn, options: AssistantSessionOptions): AgentTool[] {
    let commands = 0;
    let consecutiveErrors = 0;
    let stopReason: string | undefined;
    const failure = (summary: string) => jsonResult({ ok: false, summary });

    function writeGuard(toolSignal?: AbortSignal) {
        const signal = toolSignal ? AbortSignal.any([turn.signal, toolSignal]) : turn.signal;
        signal.throwIfAborted();
        return { signal, status: host.getBattleStatus() };
    }

    async function settle(status: AssistantBattleStatus, signal: AbortSignal, run: () => Promise<AssistantCommandResult>,
        regular: boolean) {
        const before = allies(host);
        const cursor = narrationCursor(status.narration);
        turn.pauseTimeout();
        let result: AssistantCommandResult;
        try {
            result = await run();
        } catch (error) {
            signal.throwIfAborted();
            result = { ok: false, summary: error instanceof Error ? error.message : String(error) };
        } finally {
            turn.resumeTimeout();
        }
        signal.throwIfAborted();
        const latest = host.getBattleStatus();
        const { round, phase, currentUnitId, needsPlayerInput } = latest;
        const alliesSummary = allies(host);
        const changes = before.filter(u => u.alive && !alliesSummary.some(a => a.id === u.id && a.alive))
            .map(u => `${u.name}已倒下或离场`);
        if (phase === 'finished') changes.push('战斗已结束');
        else if (!needsPlayerInput || !host.encounter.playerUnitIds.includes(currentUnitId ?? '')) changes.push('控制权未回到己方');
        const unexpectedChange = changes.length ? changes.join('，') + '。请停手并向玩家汇报。' : null;
        if (regular) {
            consecutiveErrors = result.ok ? 0 : consecutiveErrors + 1;
            if (unexpectedChange) stopReason = unexpectedChange;
        }
        return jsonResult({ ...result, addedNarrations: result.addedNarrations ?? newNarrations(latest.narration, cursor),
            round, phase, currentUnitId, needsPlayerInput, alliesSummary, unexpectedChange });
    }

    const busyMessage = '战局仍在结算中，仅可只读分析。';
    return [...createObserverTools(host.encounter.world), {
        name: 'issue_player_command', label: '下达战术指令', description: '结算一段玩家指令，复核返回局势后再继续。',
        parameters: { type: 'object', properties: { instruction: stringParameter, endTurn: { type: 'boolean' } },
            required: ['instruction'], additionalProperties: false },
        async execute(_, params, toolSignal) {
            const { signal, status } = writeGuard(toolSignal);
            if (status.busy) return failure(busyMessage);
            if (stopReason) return failure(stopReason);
            if (!status.needsPlayerInput) return failure('当前未等待玩家输入');
            if (commands >= (options.maxCommandsPerMessage ?? 8)) return failure('已达本条消息指令上限');
            if (consecutiveErrors >= (options.maxConsecutiveCommandErrors ?? 2)) return failure('连续拒单已达上限，请向玩家汇报');
            const input = readObject(params, ['instruction', 'endTurn']);
            const instruction = readString(input.instruction, 'instruction').trim();
            if (input.endTurn !== undefined && typeof input.endTurn !== 'boolean') return failure('endTurn 必须是布尔值');
            commands++;
            return settle(status, signal, () => host.runPlayerCommand(instruction, input.endTurn === true, signal), true);
        },
    }, {
        name: 'issue_god_command', label: '执行上帝指令', description: '仅在玩家明确要求改局时执行，附玩家本条消息中的原话。',
        parameters: { type: 'object', properties: { instruction: stringParameter, playerRequestQuote: stringParameter },
            required: ['instruction', 'playerRequestQuote'], additionalProperties: false },
        async execute(_, params, toolSignal) {
            const { signal, status } = writeGuard(toolSignal);
            if (status.busy) return failure(busyMessage);
            const input = readObject(params, ['instruction', 'playerRequestQuote']);
            const quote = typeof input.playerRequestQuote === 'string' && normalizeQuote(input.playerRequestQuote);
            if (!quote || !normalizeQuote(turn.playerText).includes(quote)) return failure('引文未匹配本条玩家原话');
            const instruction = readString(input.instruction, 'instruction').trim();
            turn.usedGodMode = true;
            return settle(status, signal, () => host.runGodCommand(instruction, signal), false);
        },
    }, {
        name: 'set_unit_control', label: '批量切换托管', description: '为指定玩家单位开启或关闭 AI 托管。',
        parameters: { type: 'object', properties: { unitIds: { type: 'array', items: stringParameter, minItems: 1 },
            enabled: { type: 'boolean' } }, required: ['unitIds', 'enabled'], additionalProperties: false },
        async execute(_, params, toolSignal) {
            if (writeGuard(toolSignal).status.busy) return failure(busyMessage);
            const input = readObject(params, ['unitIds', 'enabled']);
            const ids = [...new Set(readStrings(input.unitIds, 'unitIds'))];
            if (!ids.every(id => host.encounter.playerUnitIds.includes(id))) return failure('只能托管玩家方可控单位');
            if (typeof input.enabled !== 'boolean') return failure('enabled 必须是布尔值');
            return jsonResult(await host.setUnitControl(ids, input.enabled));
        },
    }, {
        name: 'set_reaction_policy', label: '修改反应策略', description: '修改玩家单位指定反应的触发策略。',
        parameters: { type: 'object', properties: { unitId: stringParameter, reactionId: stringParameter,
            policy: { type: 'string', enum: ['auto', 'ask', 'off'] } }, required: ['unitId', 'reactionId', 'policy'], additionalProperties: false },
        async execute(_, params, toolSignal) {
            if (writeGuard(toolSignal).status.busy) return failure(busyMessage);
            const input = readObject(params, ['unitId', 'reactionId', 'policy']);
            const unitId = readString(input.unitId, 'unitId');
            if (!host.encounter.playerUnitIds.includes(unitId)) return failure('只能修改玩家方可控单位的反应策略');
            if (!isReactionPolicy(input.policy)) return failure('无效反应策略');
            return jsonResult(await host.setReactionPolicy(unitId, readString(input.reactionId, 'reactionId'), input.policy));
        },
    }];
}
