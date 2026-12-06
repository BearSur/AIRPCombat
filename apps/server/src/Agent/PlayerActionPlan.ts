import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { World } from '../Battle/World/World.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { jsonResult, readObject, readString, stringParameter } from '../Agent/tools/toolHelpers.js';

interface PlannedAction {
    unitId: string;
    instruction: string;
    round: number;
}

function turnKey(round: number, unitId: string, isDelayed: boolean): string {
    return `${round}/${unitId}/${isDelayed ? 'delayed' : 'normal'}`;
}

export function createPlayerActionPlanTool(getActivePlan: () => PlayerActionPlan | undefined): AgentTool {
    return {
        name: 'declare_player_actions',
        label: '登记玩家连续指令',
        description: '玩家本条消息明确安排多个角色时，在写入前声明一次；可与后续 execute_operations 在同一回复中提出，无需等待。actions 各项包含 unitId 和从本条玩家消息逐字摘录的 instruction，不能添加未被要求的行动。每项只适用该角色接下来的一次回合；未明确结束当前回合时不可擅自结束。此声明不执行游戏规则，失败重试沿用已经登记的计划，不重复声明。',
        parameters: {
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
        },
        async execute(id, params) {
            const plan = getActivePlan();
            if (!plan) throw new Error('当前阶段没有可登记指令的玩家计划');
            return plan.execute(id, params);
        },
    };
}

// 每条玩家消息独立限定可授权的角色与回合。
export class PlayerActionPlan {
    private readonly world: World;
    private readonly input: string;
    private readonly playerUnitIds: readonly string[];
    private readonly allowedTurns = new Set<string>();
    private actions: PlannedAction[] | null = null;

    // 默认允许当前玩家处理本条消息，后续玩家须有显式计划。
    constructor(world: World, playerUnitIds: readonly string[], input: string) {
        this.world = world;
        this.input = input;
        this.playerUnitIds = playerUnitIds;
        const currentUnitId = new BattleFlow(world).currentUnitId;
        const { round, delayedUnitIds } = world.battleState;
        if (currentUnitId !== null) {
            this.allowedTurns.add(turnKey(round, currentUnitId, delayedUnitIds?.includes(currentUnitId) ?? false));
        }
    }

    // 当前玩家角色是否仍处于本条消息已经授权的那一次回合。
    allowsCurrentTurn(): boolean {
        const currentUnitId = new BattleFlow(this.world).currentUnitId;
        if (currentUnitId === null) return false;
        const { round, delayedUnitIds } = this.world.battleState;
        return this.allowedTurns.has(turnKey(round, currentUnitId, delayedUnitIds?.includes(currentUnitId) ?? false));
    }

    // 全部校验通过后才扩展允许回合，拒绝重复角色和声明后的再次扩权。
    async execute(_id: string, params: unknown): Promise<AgentToolResult> {
        if (this.actions !== null) throw new Error('本条消息已登记玩家指令，请沿用现有计划');
        const declarationArgs = readObject(params, ['actions']);
        if (!Array.isArray(declarationArgs.actions) || declarationArgs.actions.length === 0) throw new Error('actions 必须是非空数组');
        const actions: PlannedAction[] = [];
        const allowedTurns: string[] = [];
        const declaredUnitIds = new Set<string>();
        const { turnOrder, turnIndex, round: currentRound, delayedUnitIds } = this.world.battleState;
        for (const rawAction of declarationArgs.actions) {
            const actionArgs = readObject(rawAction, ['unitId', 'instruction']);
            const unitId = readString(actionArgs.unitId, 'unitId');
            const instruction = readString(actionArgs.instruction, 'instruction');
            const unitIndex = turnOrder.indexOf(unitId);
            if (!this.playerUnitIds.includes(unitId) || unitIndex === -1) {
                throw new Error('角色不属于本场玩家行动顺序：' + unitId);
            }
            if (!this.input.includes(instruction)) throw new Error('instruction 必须逐字摘录本条玩家消息');
            if (declaredUnitIds.has(unitId)) throw new Error('同一角色只能登记接下来一次回合：' + unitId);
            declaredUnitIds.add(unitId);
            const round = currentRound + (unitIndex < (turnIndex ?? 0) ? 1 : 0);
            const isDelayed = round === currentRound && (delayedUnitIds?.includes(unitId) ?? false);
            if (isDelayed && this.allowedTurns.has(turnKey(round, unitId, false))) {
                throw new Error('本条指令已用于该角色延迟前的回合，请等待玩家输入');
            }
            actions.push({ unitId, instruction, round });
            allowedTurns.push(turnKey(round, unitId, isDelayed));
        }
        for (const key of allowedTurns) this.allowedTurns.add(key);
        this.actions = actions;
        return jsonResult({ actions });
    }
}
