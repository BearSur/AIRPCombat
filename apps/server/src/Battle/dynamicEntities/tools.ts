import type { AgentTool } from '@earendil-works/pi-agent-core';
import { bool, int, lit, obj, oneOf, opt, union } from '@earendil-works/pi-schema';
import { createValidatedTool } from '../../Agent/tools/toolHelpers.js';
import { text, nonnegative } from '../encounters/entitySchemas.js';
import type { World } from '../World/World.js';
import { controllerSchema } from './types.js';
import { spawnUnit, removeUnit, transformUnit, grantFromBlueprint, removeUnitEntity } from './operations.js';

const positive = int({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const blueprintKey = text;
const unitId = text;
const reason = opt(text);

const spawnSchema = obj({
    blueprintKey, x: nonnegative, y: nonnegative,
    name: opt(text), teamId: opt(text), controller: opt(controllerSchema),
    summonerId: opt(text), hpCurrent: opt(positive), reason,
});

const removeSchema = obj({ unitId, reason: text, reasonKind: opt(oneOf(['evacuated', 'removed'])) });

const transformSchema = obj({
    unitId, blueprintKey, name: opt(text),
    hpMode: opt(oneOf(['keep_ratio', 'keep_value', 'reset_full'])),
    keepPortrait: opt(bool()), keepInventory: opt(bool()), reason,
});

const grantFields = { unitId, blueprintKey, reason };
const grantSchema = union([
    obj({ ...grantFields, kind: lit('skill') }),
    obj({ ...grantFields, kind: lit('item'), count: opt(positive) }),
    obj({ ...grantFields, kind: lit('equipment'), isEquipped: opt(bool()) }),
]);

const removeEntitySchema = obj({
    unitId, kind: oneOf(['skill', 'item', 'equipment']), entityId: text, reason,
});

export function createDynamicEntityOperationTools(world: World): AgentTool[] {
    return [
        createValidatedTool('spawn_unit', '召唤单位', spawnSchema, args => spawnUnit(world, args)),
        createValidatedTool('remove_unit', '单位退场', removeSchema, args => removeUnit(world, args)),
        createValidatedTool('transform_unit', '切换形态', transformSchema, args => transformUnit(world, args)),
        createValidatedTool('grant_from_blueprint', '赋予技能或物件', grantSchema, args => grantFromBlueprint(world, args)),
        createValidatedTool('remove_unit_entity', '移除技能或物件', removeEntitySchema, args => removeUnitEntity(world, args)),
    ];
}
