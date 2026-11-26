import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { World } from '../Battle/World/World.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { jsonResult, readObject, readString, stringParameter } from '../Agent/tools/toolHelpers.js';

interface PlannedAction {
    unitId: string;
    instruction: string;
    round: number;
}

// 仅在处理本条玩家消息时存在；由 Agent 理解自然语言，程序限定声明的角色与回合范围。
export class PlayerActionPlan implements AgentTool {
    public name = 'declare_player_actions';
    public label = '登记玩家连续指令';
    public description = '玩家本条消息明确安排多个角色时，在写入前声明一次；可与后续 execute_operations 在同一回复中提出，无需等待。actions 各项包含 unitId 和从本条玩家消息逐字摘录的 instruction，不能添加未被要求的行动。每项只适用该角色接下来的一次回合；未明确结束当前回合时不可擅自结束。此声明不执行游戏规则，失败重试沿用已经登记的计划，不重复声明。';
    public parameters: object = {
        type: 'object', additionalProperties: false, required: ['actions'],
        properties: {
            actions: {
                type: 'array', minItems: 1,
                items: {
                    type: 'object', additionalProperties: false, required: ['unitId', 'instruction'],
                    properties: { unitId: stringParameter, instruction: stringParameter },
                },
            },
        },
    };
    private readonly world: World;
    private readonly input: string;
    private readonly playerUnitIds: readonly string[];
    private readonly turnOrder: string[];
    private readonly initialIndex: number;
    private readonly initialRound: number;
    private readonly allowedTurns = new Set<string>();
    private actions: PlannedAction[] | null = null;

    // 默认允许当前玩家处理本条消息，后续玩家须有显式计划。
    constructor(world: World, playerUnitIds: readonly string[], input: string) {
        this.world = world;
        this.input = input;
        this.playerUnitIds = playerUnitIds;
        this.turnOrder = world.battleState.turnOrder.slice();
        this.initialIndex = world.battleState.turnIndex ?? 0;
        this.initialRound = world.battleState.round;
        const currentUnitId = new BattleFlow(world).currentUnitId;
        if (currentUnitId !== null) this.allowedTurns.add(`${this.initialRound}/${currentUnitId}`);
    }

    // 当前玩家角色是否仍处于本条消息已经授权的那一次回合。
    allowsCurrentTurn(): boolean {
        return this.allowedTurns.has(`${this.world.battleState.round}/${new BattleFlow(this.world).currentUnitId}`);
    }

    // 全部校验通过后才扩展允许回合，拒绝重复角色和声明后的再次扩权。
    async execute(_id: string, params: unknown): Promise<AgentToolResult> {
        if (this.actions !== null) throw new Error('本条消息已登记玩家指令，请沿用现有计划');
        const declarationArgs = readObject(params, ['actions']);
        if (!Array.isArray(declarationArgs.actions) || declarationArgs.actions.length === 0) throw new Error('actions 必须是非空数组');
        const actions: PlannedAction[] = [];
        const declaredUnitIds = new Set<string>();
        for (const rawAction of declarationArgs.actions) {
            const actionArgs = readObject(rawAction, ['unitId', 'instruction']);
            const unitId = readString(actionArgs.unitId, 'unitId');
            const instruction = readString(actionArgs.instruction, 'instruction');
            if (!this.playerUnitIds.includes(unitId) || !this.turnOrder.includes(unitId)) {
                throw new Error('角色不属于本场玩家行动顺序：' + unitId);
            }
            if (!this.input.includes(instruction)) throw new Error('instruction 必须逐字摘录本条玩家消息');
            if (declaredUnitIds.has(unitId)) throw new Error('同一角色只能登记接下来一次回合：' + unitId);
            declaredUnitIds.add(unitId);
            const round = this.initialRound + (this.turnOrder.indexOf(unitId) < this.initialIndex ? 1 : 0);
            actions.push({ unitId, instruction, round });
        }
        for (const action of actions) this.allowedTurns.add(`${action.round}/${action.unitId}`);
        this.actions = actions;
        return jsonResult({ actions });
    }
}
