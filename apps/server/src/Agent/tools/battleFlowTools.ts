import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { World } from '../../Battle/World/World.js';
import { battleSummary } from './queryTools.js';
import { jsonResult, readObject, readString, readStrings, stringParameter } from './toolHelpers.js';

// 将现有 BattleFlow 暴露给 Agent，每次仅推进到下一个待结算阶段。
export function createBattleFlowTools(world: World): AgentTool[] {
    const flow = new BattleFlow(world);
    return [
        {
            name: 'start_battle',
            label: '开始战斗',
            description: '按 Agent 已确定的角色 ID 顺序开始战斗，进入第一位角色的 turn_start 阶段；不会自动结算 Buff 或执行技能。仅准备阶段可调用。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['turnOrder'],
                properties: { turnOrder: { type: 'array', minItems: 1, uniqueItems: true, items: stringParameter } },
            },
            // 复用流程层的顺序和阶段检查。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['turnOrder']);
                flow.startBattle(readStrings(input.turnOrder, 'turnOrder'));
                return jsonResult(battleSummary(world));
            },
        },
        {
            name: 'advance_phase',
            label: '推进战斗阶段',
            description: '确认当前阶段的效果已由 Agent 结算后推进一步：turn_start → acting → turn_end → 下一角色的 turn_start。必须传入观察到的 expectedPhase，过期阶段会拒绝；不自动结算任何效果。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['expectedPhase'],
                properties: { expectedPhase: { type: 'string', enum: ['turn_start', 'acting', 'turn_end'] } },
            },
            // 显式检查阶段，防止错误参数绕过流程层。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['expectedPhase']);
                const phase = input.expectedPhase;
                if (phase !== 'turn_start' && phase !== 'acting' && phase !== 'turn_end') throw new Error('expectedPhase 必须是可推进的阶段');
                flow.advancePhase(phase);
                return jsonResult(battleSummary(world));
            },
        },
        {
            name: 'finish_battle',
            label: '结束战斗',
            description: 'Agent 判断战斗应结束后记录原因并结束战斗；不自动根据 HP 判断死亡或胜负。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['reason'],
                properties: { reason: stringParameter },
            },
            // 保存 Agent 提供的结束原因并返回最终摘要。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['reason']);
                flow.finishBattle(readString(input.reason, 'reason'));
                return jsonResult(battleSummary(world));
            },
        },
    ];
}
