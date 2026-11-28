import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Equipment } from '../../Battle/Unit/equipment.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

function findUnitEquipment(world: World, unitId: string, equipmentId: string): Equipment {
    const matchingEquipments = findUnit(world, unitId).equipments.filter(equipment => equipment.id === equipmentId);
    if (matchingEquipments.length !== 1) {
        throw new Error('装备 ID 不存在或不唯一：' + unitId + '/' + equipmentId);
    }
    return matchingEquipments[0]!;
}

class SetEquipmentStateTool implements AgentTool {
    public name = 'set_equipment_state';
    public label = '切换装备穿戴状态';
    public description = '修改角色身上已有装备的穿戴状态（isEquipped=true 为穿戴/手持，false 为卸下/收起）。切换武器、举盾、缴械或破甲时，将本工具与对应代价结算放在同一个 execute_operations 中。';
    public parameters = {
        type: 'object',
        additionalProperties: false,
        required: ['unitId', 'equipmentId', 'isEquipped'],
        properties: {
            unitId: { ...stringParameter, description: '持有该装备的角色 ID' },
            equipmentId: { ...stringParameter, description: '装备 ID' },
            isEquipped: { type: 'boolean', description: 'true 表示穿戴或手持，false 表示卸下或收起' },
            reason: { ...stringParameter, description: '可选，说明切换装备或缴械的原因' },
        },
    };
    private readonly world: World;

    constructor(world: World) {
        this.world = world;
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'equipmentId', 'isEquipped', 'reason']);
        const unitId = readString(input.unitId, 'unitId');
        const equipmentId = readString(input.equipmentId, 'equipmentId');
        const reason = input.reason === undefined ? undefined : readString(input.reason, 'reason');
        if (typeof input.isEquipped !== 'boolean') {
            throw new Error('isEquipped 必须是布尔值');
        }
        const targetEquipment = findUnitEquipment(this.world, unitId, equipmentId);
        const equippedBefore = targetEquipment.isEquipped;
        targetEquipment.isEquipped = input.isEquipped;
        return jsonResult({
            unitId,
            equipmentId,
            name: targetEquipment.name,
            slot: targetEquipment.slot,
            before: equippedBefore,
            after: targetEquipment.isEquipped,
            changed: equippedBefore !== targetEquipment.isEquipped,
            ...(reason === undefined ? {} : { reason }),
        });
    }
}

export function createEquipmentTools(world: World): AgentTool[] {
    return [new SetEquipmentStateTool(world)];
}
