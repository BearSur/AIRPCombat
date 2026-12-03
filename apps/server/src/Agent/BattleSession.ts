import type { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { PlayerActionPlan } from './PlayerActionPlan.js';
import { buildBattleStepPrompt } from './prompts/battleStepPrompt.js';

export interface BattleAgent {
    state: {
        readonly errorMessage?: string;
        tools?: AgentTool[];
    };
    toolExecution: Agent['toolExecution'];
    beforeToolCall?: Agent['beforeToolCall'];
    finishTurn?: Agent['finishTurn'];
    prompt(input: string): Promise<void>;
    abort(): void;
}

const MIN_REQUEST_TOOL_CALL_LIMIT = 80;
const MAX_REQUEST_TOOL_CALL_LIMIT = 160;
const TOOL_CALLS_PER_UNIT = 20;
export const BATTLE_INPUT_BOUNDARY_REASON = '已到玩家输入点或战斗结束，请停止并等待玩家';

function resolveToolCallLimit(unitCount: number): number {
    const unclampedLimit = unitCount * TOOL_CALLS_PER_UNIT;
    return Math.min(MAX_REQUEST_TOOL_CALL_LIMIT, Math.max(MIN_REQUEST_TOOL_CALL_LIMIT, unclampedLimit));
}

function turnPhaseKey(encounter: Encounter): string {
    const { world } = encounter;
    const { round, phase } = world.battleState;
    const currentUnitId = new BattleFlow(world).currentUnitId;
    return `${round}/${currentUnitId}/${phase}`;
}

export class BattleSession {
    readonly encounter: Encounter;
    private readonly agent: BattleAgent;
    private readonly timeoutMs: number;
    private readonly aiControlledPlayerUnitIds = new Set<string>();

    constructor(encounter: Encounter, agent: BattleAgent, timeoutMs = 120_000) {
        this.encounter = encounter;
        this.agent = agent;
        this.timeoutMs = timeoutMs;
        agent.toolExecution = 'sequential';
    }

    get playerUnitIds(): string[] {
        const { world, playerUnitIds } = this.encounter;
        return world.units.filter(unit => unit.controller === undefined
            ? playerUnitIds.includes(unit.id) : unit.controller === 'player').map(unit => unit.id);
    }

    getAiControlledPlayerUnitIds(): string[] {
        const current = new Set(this.playerUnitIds);
        return [...this.aiControlledPlayerUnitIds].filter(id => current.has(id));
    }

    // 切换玩家角色的托管状态，返回集合是否发生变化。
    setUnitAutoControl(unitId: string, enabled: boolean): boolean {
        if (!this.playerUnitIds.includes(unitId)) {
            throw new RangeError(`角色不属于本场玩家可控角色：${unitId}`);
        }
        if (!enabled) return this.aiControlledPlayerUnitIds.delete(unitId);
        if (this.aiControlledPlayerUnitIds.has(unitId)) return false;
        this.aiControlledPlayerUnitIds.add(unitId);
        return true;
    }

    // 当前 acting 角色是否需要玩家输入，托管和倒下角色交给 Agent。
    get needsPlayerInput(): boolean {
        const currentUnitId = new BattleFlow(this.encounter.world).currentUnitId;
        const currentUnit = this.encounter.world.units.find(candidate => candidate.id === currentUnitId);
        return this.encounter.world.battleState.phase === 'acting' && currentUnitId !== null
            && this.playerUnitIds.includes(currentUnitId) && (currentUnit?.resources.HP?.current ?? 0) > 0
            && !this.aiControlledPlayerUnitIds.has(currentUnitId);
    }

    // 执行一条玩家指令及后续自动段，或直接执行自动段；失败时保留已提交操作。
    async step(playerInput?: string): Promise<boolean> {
        const needsPlayerInput = this.needsPlayerInput;
        if (needsPlayerInput && playerInput === undefined) throw new Error('当前角色需要玩家输入');
        if (!needsPlayerInput && playerInput !== undefined) throw new Error('当前阶段不接受玩家角色指令');
        const { world } = this.encounter;
        const { round, phase } = world.battleState;
        const currentUnitId = new BattleFlow(world).currentUnitId;
        const prompt = buildBattleStepPrompt({ round, phase, currentUnitId, playerInput });
        const stepStartPhaseKey = turnPhaseKey(this.encounter);
        await this.runAgentRequest(prompt, playerInput);
        return turnPhaseKey(this.encounter) !== stepStartPhaseKey;
    }

    private async runAgentRequest(prompt: string, playerInput?: string): Promise<void> {
        const agent = this.agent;
        const previousBeforeToolCall = agent.beforeToolCall;
        const previousFinishTurn = agent.finishTurn;
        const previousTools = agent.state.tools;
        const playerPlan = playerInput === undefined ? undefined
            : new PlayerActionPlan(this.encounter.world, this.playerUnitIds, playerInput);
        const requestTools = playerPlan && previousTools ? [...previousTools, playerPlan] : undefined;
        let operationStartPhaseKey = turnPhaseKey(this.encounter);
        const toolCallLimit = resolveToolCallLimit(this.encounter.world.units.length);
        let toolCallsUsed = 0;
        let stoppedReason: string | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const reachedInputBoundary = () => this.encounter.world.battleState.phase === 'finished'
            || (this.needsPlayerInput && !playerPlan?.allowsCurrentTurn());

        try {
            if (requestTools) agent.state.tools = requestTools;
            agent.beforeToolCall = async (context, signal) => {
                if (stoppedReason) return { block: true, terminate: true, reason: stoppedReason };
                if ('operationBoundary' in context && context.operationBoundary === 'operation_start') {
                    if (reachedInputBoundary()) {
                        return { block: true, terminate: true, reason: BATTLE_INPUT_BOUNDARY_REASON };
                    }
                    operationStartPhaseKey = turnPhaseKey(this.encounter);
                    return previousBeforeToolCall?.(context, signal);
                }
                if ('operationCallId' in context && turnPhaseKey(this.encounter) !== operationStartPhaseKey) {
                    return { block: true, reason: '阶段切换必须是 operation 的最后一项，请将下一阶段放入新的 operation' };
                }
                // operation 已在入口检查输入边界，托管切换在下一项生效。
                if (!('operationCallId' in context) && reachedInputBoundary()) {
                    return { block: true, terminate: true, reason: BATTLE_INPUT_BOUNDARY_REASON };
                }
                if (context.toolCall.name === 'execute_operations') {
                    operationStartPhaseKey = turnPhaseKey(this.encounter);
                } else {
                    toolCallsUsed += 1;
                }
                if (toolCallsUsed > toolCallLimit) {
                    stoppedReason = `本次请求超过 ${toolCallLimit} 次工具调用，已暂停；请查看状态，不要直接重放已执行的操作`;
                    return { block: true, terminate: true, reason: stoppedReason };
                }
                return previousBeforeToolCall?.(context, signal);
            };
            // 工具结果已保留在历史中；到达边界后不再额外请求模型生成收尾文本。
            agent.finishTurn = async (turn, signal) => {
                if (stoppedReason || reachedInputBoundary()) return { action: 'end' };
                const decision = await previousFinishTurn?.(turn, signal);
                return decision || undefined;
            };
            timer = setTimeout(() => {
                stoppedReason = '模型请求超时，已中止；已提交操作保留，请先查看状态再继续未完成操作';
                agent.abort();
            }, this.timeoutMs);

            await agent.prompt(prompt);
            if (stoppedReason) throw new Error(stoppedReason);
            if (agent.state.errorMessage) throw new Error('Agent 运行中断：' + agent.state.errorMessage);
        } finally {
            clearTimeout(timer);
            agent.beforeToolCall = previousBeforeToolCall;
            agent.finishTurn = previousFinishTurn;
            if (requestTools) agent.state.tools = previousTools;
        }
    }
}
