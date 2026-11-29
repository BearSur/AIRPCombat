import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { World } from '../../Battle/World/World.js';
import { battleSummary } from './queryTools.js';
import { jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';

const turnOrderParameters = {
    type: 'object',
    additionalProperties: false,
    required: ['turnOrder'],
    properties: {
        turnOrder: { type: 'array', minItems: 1, uniqueItems: true, items: stringParameter },
    },
};

class StartBattleTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    private flow: BattleFlow;

    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'start_battle';
        this.label = '开始战斗';
        this.description = '按 Agent 已确定的角色 ID 顺序开始战斗，进入第一位角色的 turn_start 阶段；不会自动结算 Buff 或执行技能。仅准备阶段可调用。';
        this.parameters = turnOrderParameters;
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['turnOrder']);
        const orderedUnitIds = readStrings(input.turnOrder, 'turnOrder');
        this.flow.startBattle(orderedUnitIds);
        const summary = battleSummary(this.world);
        const result = jsonResult(summary);
        return result;
    }
}

class AdvancePhaseTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    private flow: BattleFlow;

    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'advance_phase';
        this.label = '推进战斗阶段';
        this.description = '确认当前阶段的效果已由 Agent 结算后推进一步：turn_start → acting → turn_end → 下一角色的 turn_start。必须传入观察到的 expectedPhase，过期阶段会拒绝。完成 turn_start 后自动刷新当前存活单位的动作、附赠动作和移动额度，并将其正在冷却的技能各减少 1 回合（本轮已延迟过的单位跳过冷却扣减）；Buff 效果仍需先结算。';
        const parameterProperties = {
            expectedPhase: {
                type: 'string',
                enum: ['turn_start', 'acting', 'turn_end'],
            },
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['expectedPhase'],
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['expectedPhase']);
        const phase = input.expectedPhase;
        if (phase !== 'turn_start' && phase !== 'acting' && phase !== 'turn_end') {
            throw new Error('expectedPhase 必须是可推进的阶段');
        }
        const previousRound = this.world.battleState.round;
        const resourceChanges = this.flow.advancePhase(phase);
        if(previousRound<this.world.battleState.round){
            return jsonResult(battleSummary(this.world));
        }
        const state = this.world.battleState;
        return jsonResult({
            phase:state.phase,
            round:state.round,
            turnIndex:state.turnIndex,
            currentUnitId: this.flow.currentUnitId,
            ...(resourceChanges?.length ? { resourceChanges } : {}),
        });
    }
}

class FinishBattleTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    private flow: BattleFlow;

    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'finish_battle';
        this.label = '结束战斗';
        this.description = 'Agent 判断战斗应结束后记录原因并结束战斗；不自动根据 HP 判断死亡或胜负。';
        const parameterProperties = {
            reason: stringParameter,
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['reason'],
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['reason']);
        const reason = readString(input.reason, 'reason');
        this.flow.finishBattle(reason);
        const summary = battleSummary(this.world);
        const result = jsonResult(summary);
        return result;
    }
}

export function createBattleFlowTools(world: World): AgentTool[] {
    const flow = new BattleFlow(world);
    const tools: AgentTool[] = [
        new StartBattleTool(world),
        {
            name: 'set_turn_order',
            label: '调整行动顺序',
            description: '重排进行中战斗的行动顺序，须传入完整且不重复的现有单位 ID 列表，保留当前行动单位和阶段。',
            parameters: turnOrderParameters,
            async execute(_id, params) {
                const input = readObject(params, ['turnOrder']);
                flow.setTurnOrder(readStrings(input.turnOrder, 'turnOrder'));
                return jsonResult(battleSummary(world));
            },
        },
        {
            name: 'delay_turn',
            label: '延迟行动',
            description: '将尚未消耗动作、附赠动作或移动额度的当前行动角色移至本轮末尾，进入原下一顺位的 turn_start。当前角色必须存活，后续须有存活角色，每个角色每轮只能延迟一次。请作为 operation 的最后一项；若延迟后的角色需要玩家操作，再次轮到时等待新的输入。',
            parameters: { type: 'object', additionalProperties: false, properties: {} },
            async execute(_id, params) {
                readObject(params, []);
                const { unitId, previousIndex, newIndex } = flow.delayCurrentTurn();
                return jsonResult({ delayedUnitId: unitId, previousIndex, newIndex, ...battleSummary(world) });
            },
        },
        new AdvancePhaseTool(world),
        new FinishBattleTool(world),
    ];
    return tools;
}
