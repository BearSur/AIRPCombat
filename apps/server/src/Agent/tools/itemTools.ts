import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Item } from '../../Battle/Unit/item.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

function findUnitItem(world: World, unitId: string, itemId: string): Item {
    const matchingItems = findUnit(world, unitId).items.filter(item => item.id === itemId);
    if (matchingItems.length !== 1) {
        throw new Error('物品 ID 不存在或不唯一：' + unitId + '/' + itemId);
    }
    return matchingItems[0]!;
}

class ChangeItemCountTool implements AgentTool {
    public name = 'change_item_count';
    public label = '修改物品数量';
    public description = '修改角色身上已有物品的堆叠数量（负数消耗、正数增加），不足以扣减时拒绝执行。使用消耗品时，将本工具与效果结算、资源消耗放在同一个 execute_operations 中。';
    public parameters = {
        type: 'object',
        additionalProperties: false,
        required: ['unitId', 'itemId', 'delta'],
        properties: {
            unitId: { ...stringParameter, description: '持有该物品的角色 ID' },
            itemId: { ...stringParameter, description: '物品 ID' },
            delta: { type: 'integer', description: '数量变化值，负数表示消耗，正数表示增加，不能为 0' },
            reason: { ...stringParameter, description: '可选，说明消耗或增加的原因' },
        },
    };
    private readonly world: World;

    constructor(world: World) {
        this.world = world;
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'itemId', 'delta', 'reason']);
        const unitId = readString(input.unitId, 'unitId');
        const itemId = readString(input.itemId, 'itemId');
        const reason = input.reason === undefined ? undefined : readString(input.reason, 'reason');
        if (typeof input.delta !== 'number' || !Number.isSafeInteger(input.delta) || input.delta === 0) {
            throw new Error('delta 必须是非 0 安全整数');
        }
        const targetItem = findUnitItem(this.world, unitId, itemId);
        const countBefore = targetItem.count;
        const countAfter = countBefore + input.delta;
        if (!Number.isSafeInteger(countAfter) || countAfter < 0) {
            throw new Error('物品数量不足：' + unitId + '/' + itemId + '（当前 ' + countBefore + '）');
        }
        targetItem.count = countAfter;
        return jsonResult({
            unitId,
            itemId,
            name: targetItem.name,
            before: countBefore,
            after: countAfter,
            delta: input.delta,
            ...(reason === undefined ? {} : { reason }),
        });
    }
}

export function createItemTools(world: World): AgentTool[] {
    return [new ChangeItemCountTool(world)];
}
