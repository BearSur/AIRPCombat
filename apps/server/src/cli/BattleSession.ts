import type { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { PlayerActionPlan } from './PlayerActionPlan.js';

// 调度依赖的最小 Agent 接口，方便离线验证而不调用模型。
export interface BattleAgent {
    // Pi 提供的错误状态。
    state: {
        // Pi 提供的服务错误。
        readonly errorMessage?: string;
        // 真实 Agent 的工具列表，用于本条消息临时声明连续玩家指令。
        tools?: AgentTool[];
    };
    // 工具必须按顺序执行，使阶段边界检查先于后续修改。
    toolExecution: Agent['toolExecution'];
    // 工具执行前的阶段边界与预算检查。
    beforeToolCall?: Agent['beforeToolCall'];
    // 到达玩家输入点后直接结束任务，避免为了收尾再请求一次模型。
    finishTurn?: Agent['finishTurn'];
    // 完成一次模型与工具循环。
    prompt(input: string): Promise<void>;
    // 超时或 Ctrl+C 时中止请求。
    abort(): void;
}

// 根据回合、阶段和行动下标识别一次调度的边界。
function turnPhaseKey(encounter: Encounter): string {
    const battleState = encounter.world.battleState;
    return `${battleState.round}/${battleState.turnIndex}/${battleState.phase}`;
}

// CLI 的外层调度，只决定何时请求 Agent，不执行技能、Buff 或胜负规则。
export class BattleSession {
    // 场景数据及控制权配置。
    readonly encounter: Encounter;
    // 此会话使用的 Pi Agent。
    private readonly agent: BattleAgent;
    // 单次自动段请求超时，防止 CLI 无限等待。
    private readonly timeoutMs: number;

    // 绑定世界与 Agent，不自动发起模型请求。
    constructor(encounter: Encounter, agent: BattleAgent, timeoutMs = 120_000) {
        this.encounter = encounter;
        this.agent = agent;
        this.timeoutMs = timeoutMs;
        agent.toolExecution = 'sequential';
    }

    // 当前 acting 角色是否需要玩家输入；倒下角色交给 Agent 跳过。
    get needsPlayerInput(): boolean {
        const currentUnitId = new BattleFlow(this.encounter.world).currentUnitId;
        const currentUnit = this.encounter.world.units.find(candidate => candidate.id === currentUnitId);
        return this.encounter.world.battleState.phase === 'acting' && currentUnitId !== null
            && this.encounter.playerUnitIds.includes(currentUnitId) && (currentUnit?.resources.HP?.current ?? 0) > 0;
    }

    // 为连续自动段或玩家消息生成任务，玩家行动以传入的自然语言为准。
    private instruction(playerInput?: string): string {
        const world = this.encounter.world;
        const currentUnitId = new BattleFlow(world).currentUnitId;
        const header = `当前 round=${world.battleState.round}，phase=${world.battleState.phase}，currentUnitId=${currentUnitId}。必须在第一次模型回复中输出整条命令及后续 NPC 和自动结算的全部 operation。禁止查询、掷骰等待、追问或等待执行确认；未知的游戏信息、骰点、新 ID 和中间结果直接自行假设。不得按角色或阶段拆分回复，不得先做一部分再等工具返回。此要求没有信息不足的例外；若收到失败结果也不追加工具重试。仍按回合顺序将阶段切换放在各自 operation 最后，到下一未安排的玩家回合或战斗结束才停。`;
        if (playerInput !== undefined) return `${header}\n以下是玩家的聊天消息，不一定是行动指令。普通聊天、询问、假设和讨论只回答，不修改状态或推进回合。行动命令中的未知游戏细节直接自行假设，不追问。明确安排多个角色时，在同一回复先输出 declare_player_actions 登记原文片段，再输出所有 operation；不等待声明返回，按回合顺序执行整条连续指令，到没有安排指令的玩家回合才停。仅说结束当前回合不能授权下一角色；未要求结束当前回合时不擅自结束。不要把内部调度信息复述给玩家。\n玩家消息：${playerInput}`;
        switch (world.battleState.phase) {
            case 'preparing': return `${header}\n按场景顺序开始战斗，并完成首位玩家的回合开始结算。`;
            case 'turn_start': return `${header}\n先结算当前角色回合开始效果和行动资源；NPC 继续行动并完成回合，玩家则在 acting 停下，倒下角色跳过。`;
            case 'acting': return `${header}\n当前角色无需玩家输入；倒下则跳过，否则自主完成 NPC 行动，随后继续自动结算。`;
            case 'turn_end': return `${header}\n先完成当前角色回合结束效果与 Buff 轮数，再继续后续自动部分。`;
            case 'finished': throw new Error('战斗已结束');
        }
    }

    // 执行一条玩家指令及后续自动段，或直接执行自动段；失败时保留已提交操作。
    async step(playerInput?: string): Promise<boolean> {
        const needsPlayerInput = this.needsPlayerInput;
        if (needsPlayerInput && playerInput === undefined) throw new Error('当前角色需要玩家输入');
        if (!needsPlayerInput && playerInput !== undefined) throw new Error('当前阶段不接受玩家角色指令');
        const prompt = this.instruction(playerInput);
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
            : new PlayerActionPlan(this.encounter.world, this.encounter.playerUnitIds, playerInput);
        const requestTools = playerPlan && previousTools ? [...previousTools, playerPlan] : undefined;
        let operationStartPhaseKey = turnPhaseKey(this.encounter);
        let toolCallsUsed = 0;
        let stoppedReason: string | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // 只放行本条消息已经安排的玩家回合，进入其下一轮也会重新等待输入。
        const reachedInputBoundary = () => this.encounter.world.battleState.phase === 'finished'
            || (this.needsPlayerInput && !playerPlan?.allowsCurrentTurn());

        try {
            if (requestTools) agent.state.tools = requestTools;
            agent.beforeToolCall = async (context, signal) => {
                if (stoppedReason) return { block: true, terminate: true, reason: stoppedReason };
                if ('operationCallId' in context && turnPhaseKey(this.encounter) !== operationStartPhaseKey) {
                    return { block: true, reason: '阶段切换必须是 operation 的最后一项，请将下一阶段放入新的 operation' };
                }
                if (reachedInputBoundary()) {
                    return { block: true, terminate: true, reason: '已到玩家输入点或战斗结束，请停止并等待玩家' };
                }
                if (context.toolCall.name === 'execute_operations') {
                    operationStartPhaseKey = turnPhaseKey(this.encounter);
                } else {
                    toolCallsUsed += 1;
                }
                if (toolCallsUsed > 40) {
                    stoppedReason = '本次请求超过 40 次工具调用，已暂停；请查看状态，不要直接重放已执行的操作';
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
