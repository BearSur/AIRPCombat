import type { Agent } from '@earendil-works/pi-agent-core';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import { BattleFlow } from '../Battle/BattleFlow.js';

// 调度依赖的最小 Agent 接口，方便离线验证而不调用模型。
export interface BattleAgent {
    // Pi 提供的错误状态。
    state: { readonly errorMessage?: string };
    // 工具必须按顺序执行，使阶段边界检查先于后续修改。
    toolExecution: Agent['toolExecution'];
    // 工具执行前的阶段边界与预算检查。
    beforeToolCall?: Agent['beforeToolCall'];
    // 完成一次模型与工具循环。
    prompt(input: string): Promise<void>;
    // 超时或 Ctrl+C 时中止请求。
    abort(): void;
}

// 根据回合、阶段和行动下标识别一次调度的边界。
function stageKey(encounter: Encounter): string {
    const state = encounter.world.battleState;
    return `${state.round}/${state.turnIndex}/${state.phase}`;
}

// CLI 的外层调度，只决定何时请求 Agent，不执行技能、Buff 或胜负规则。
export class BattleSession {
    // 场景数据及控制权配置。
    readonly encounter: Encounter;
    // 此会话使用的 Pi Agent。
    private readonly agent: BattleAgent;
    // 单次阶段请求超时，防止 CLI 无限等待。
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
        const id = new BattleFlow(this.encounter.world).currentUnitId;
        const unit = this.encounter.world.units.find(candidate => candidate.id === id);
        return this.encounter.world.battleState.phase === 'acting' && id !== null
            && this.encounter.playerUnitIds.includes(id) && (unit?.resources.HP?.current ?? 0) > 0;
    }

    // 为本次阶段生成任务，玩家行动以传入的自然语言为准。
    private instruction(playerInput?: string): string {
        const world = this.encounter.world;
        const unitId = new BattleFlow(world).currentUnitId;
        const header = `当前 round=${world.battleState.round}，phase=${world.battleState.phase}，currentUnitId=${unitId}。仅处理这个阶段，优先复用上下文中最近的成功工具结果；必要信息缺失或状态无法确认时才补查，独立调用同批提出。如果前次请求中断，结合历史工具结果仅完成剩余部分，不重复已经执行的扣费、伤害或 Buff 结算。`;
        if (playerInput !== undefined) return `${header}\n以下是玩家的聊天消息，不一定是行动指令。普通聊天、询问、假设和讨论只回答，不修改状态或推进回合；明确行动才针对当前角色执行，歧义时简短追问。不要把上述内部调度信息复述给玩家。\n玩家消息：${playerInput}`;
        switch (world.battleState.phase) {
            case 'preparing': return `${header}\n按场景指定顺序开始战斗，进入 turn_start 后停止。`;
            case 'turn_start': return `${header}\n结算当前角色回合开始效果和行动资源，检查胜负，再推进到 acting；不要执行角色行动。`;
            case 'acting': return `${header}\n若倒下则跳过行动，否则自主完成当前敌人行动，检查胜负，然后推进到 turn_end；不要处理回合结束效果。`;
            case 'turn_end': return `${header}\n结算当前角色回合结束效果和 Buff 轮数，检查胜负，再推进到下一角色 turn_start。`;
            case 'finished': throw new Error('战斗已结束');
        }
    }

    // 执行一个阶段或一条玩家指令；失败时保留已提交状态，不自动重放。
    async step(playerInput?: string): Promise<boolean> {
        if (this.needsPlayerInput && playerInput === undefined) throw new Error('当前角色需要玩家输入');
        if (!this.needsPlayerInput && playerInput !== undefined) throw new Error('当前阶段不接受玩家角色指令');
        const prompt = this.instruction(playerInput);
        const initialStage = stageKey(this.encounter);
        const previousHook = this.agent.beforeToolCall;
        let calls = 0;
        let stoppedReason: string | undefined;
        // 每个调用均重新检查，禁止一次 prompt 越过阶段边界修改后续角色。
        this.agent.beforeToolCall = async (context, signal) => {
            if (stageKey(this.encounter) !== initialStage) {
                return { block: true, terminate: true, reason: '当前阶段已完成，请停止，等待外层调度下一阶段' };
            }
            calls += 1;
            if (calls > 40) {
                stoppedReason = '本次请求超过 40 次工具调用，已暂停；请查看状态，不要直接重放已执行的操作';
                return { block: true, terminate: true, reason: stoppedReason };
            }
            return previousHook?.(context, signal);
        };
        const timer = setTimeout(() => {
            stoppedReason = '模型请求超时，已中止；部分修改可能已执行，请先查看状态';
            this.agent.abort();
        }, this.timeoutMs);
        try {
            await this.agent.prompt(prompt);
            if (stoppedReason) throw new Error(stoppedReason);
            if (this.agent.state.errorMessage) throw new Error('Agent 运行中断：' + this.agent.state.errorMessage);
            return stageKey(this.encounter) !== initialStage;
        } finally {
            clearTimeout(timer);
            this.agent.beforeToolCall = previousHook;
        }
    }
}
