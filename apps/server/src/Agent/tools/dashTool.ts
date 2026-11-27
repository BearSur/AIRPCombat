import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../../Battle/BattleFlow.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

export function createDashTool(world: World): AgentTool {
    const flow = new BattleFlow(world);
    return {
        name: 'dash',
        label: '疾跑',
        description: '当前存活单位使用 kind 为 dash 的自身技能。消耗 1 BONUS_ACTION，本回合总移动额度翻倍，保留已花费的 MOVE。只在 acting 阶段可用。',
        parameters: {
            type: 'object',
            properties: { unitId: stringParameter },
            required: ['unitId'],
            additionalProperties: false,
        },
        async execute(_toolCallId, params) {
            const input = readObject(params, ['unitId']);
            const unitId = readString(input.unitId, 'unitId');
            if (world.battleState.phase !== 'acting' || flow.currentUnitId !== unitId) {
                throw new Error('只有当前行动单位可以在行动阶段疾跑');
            }
            const unit = findUnit(world, unitId);
            if ((unit.resources.HP?.current ?? 0) <= 0 || !unit.skills.some(skill => skill.kind === 'dash')) {
                throw new Error('当前单位不能使用疾跑');
            }
            const bonusAction = unit.resources.BONUS_ACTION;
            const move = unit.resources.MOVE;
            if (!bonusAction || bonusAction.current < 1 || !move) throw new Error('疾跑需要 1 附赠动作和移动资源');

            const before = move.current;
            const previousMax = move.max;
            const bonusBefore = bonusAction.current;
            bonusAction.current -= 1;
            move.current += previousMax;
            move.max += previousMax;
            return jsonResult({
                unitId,
                resourceChanges: [
                    {
                        unitId, resource: 'BONUS_ACTION', before: bonusBefore, current: bonusAction.current,
                        actualDelta: -1, max: bonusAction.max,
                    },
                    {
                        unitId, resource: 'MOVE', before, current: move.current,
                        actualDelta: previousMax, previousMax, max: move.max,
                    },
                ],
            });
        },
    };
}
