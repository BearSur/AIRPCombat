import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { World } from '../../Battle/World/World.js';
import { battleSummary } from './queryTools.js';
import { jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';

// 开始战斗工具，执行时读取构造时绑定的世界。
class StartBattleTool implements AgentTool {
    // 模型调用名称。
    public name: string;
    // 界面展示名称。
    public label: string;
    // 工具用途与调用边界。
    public description: string;
    // 调用参数的 JSON Schema。
    public parameters: object;
    // 此工具绑定的战斗世界。
    private world: World;

    // 与当前世界绑定的阶段推进器。
    private flow: BattleFlow;

    // 保存世界引用，并定义工具元数据与参数格式。
    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'start_battle';
        this.label = '开始战斗';
        this.description = '按 Agent 已确定的角色 ID 顺序开始战斗，进入第一位角色的 turn_start 阶段；不会自动结算 Buff 或执行技能。仅准备阶段可调用。';
        // 模型可传入的参数及其格式。
        const parameterProperties = {
            turnOrder: {
                type: 'array',
                minItems: 1,
                uniqueItems: true,
                items: stringParameter,
            },
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['turnOrder'],
            properties: parameterProperties,
        };
    }

    // 复用流程层的顺序和阶段检查。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['turnOrder']);
        const orderedUnitIds = readStrings(input.turnOrder, 'turnOrder');
        this.flow.startBattle(orderedUnitIds);
        const summary = battleSummary(this.world);
        const result = jsonResult(summary);
        return result;
    }
}

// 推进阶段工具，执行时读取构造时绑定的世界。
class AdvancePhaseTool implements AgentTool {
    // 模型调用名称。
    public name: string;
    // 界面展示名称。
    public label: string;
    // 工具用途与调用边界。
    public description: string;
    // 调用参数的 JSON Schema。
    public parameters: object;
    // 此工具绑定的战斗世界。
    private world: World;

    // 与当前世界绑定的阶段推进器。
    private flow: BattleFlow;

    // 保存世界引用，并定义工具元数据与参数格式。
    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'advance_phase';
        this.label = '推进战斗阶段';
        this.description = '确认当前阶段的效果已由 Agent 结算后推进一步：turn_start → acting → turn_end → 下一角色的 turn_start。必须传入观察到的 expectedPhase，过期阶段会拒绝；不自动结算任何效果。';
        // 模型可传入的参数及其格式。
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

    // 显式检查阶段，防止错误参数绕过流程层。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['expectedPhase']);
        const phase = input.expectedPhase;
        if (phase !== 'turn_start' && phase !== 'acting' && phase !== 'turn_end') {
            throw new Error('expectedPhase 必须是可推进的阶段');
        }
        this.flow.advancePhase(phase);
        const summary = battleSummary(this.world);
        const result = jsonResult(summary);
        return result;
    }
}

// 结束战斗工具，执行时读取构造时绑定的世界。
class FinishBattleTool implements AgentTool {
    // 模型调用名称。
    public name: string;
    // 界面展示名称。
    public label: string;
    // 工具用途与调用边界。
    public description: string;
    // 调用参数的 JSON Schema。
    public parameters: object;
    // 此工具绑定的战斗世界。
    private world: World;

    // 与当前世界绑定的阶段推进器。
    private flow: BattleFlow;

    // 保存世界引用，并定义工具元数据与参数格式。
    constructor(world: World) {
        this.world = world;
        this.flow = new BattleFlow(world);
        this.name = 'finish_battle';
        this.label = '结束战斗';
        this.description = 'Agent 判断战斗应结束后记录原因并结束战斗；不自动根据 HP 判断死亡或胜负。';
        // 模型可传入的参数及其格式。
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

    // 保存 Agent 提供的结束原因并返回最终摘要。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['reason']);
        const reason = readString(input.reason, 'reason');
        this.flow.finishBattle(reason);
        const summary = battleSummary(this.world);
        const result = jsonResult(summary);
        return result;
    }
}

// 将现有 BattleFlow 暴露给 Agent，每次仅推进到下一个待结算阶段。
export function createBattleFlowTools(world: World): AgentTool[] {
    const tools: AgentTool[] = [
        new StartBattleTool(world),
        new AdvancePhaseTool(world),
        new FinishBattleTool(world),
    ];
    return tools;
}
