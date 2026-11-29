import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

function readOptionalInteger(value: unknown, field: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(field + ' 必须是安全整数');
    }
    return value;
}

const nonnegativeInteger = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };

class UpdateSkillStateTool implements AgentTool {
    public name = 'update_skill_state';
    public label = '更新技能状态';
    public description = '按角色与技能 ID 写入剩余冷却或本场剩余次数，至少提供一项更新。施放成功后，将设置冷却和扣减次数与技能结算放在同一个 operation。remainingUses 和 useDelta 互斥。';
    public parameters = {
        type: 'object',
        additionalProperties: false,
        required: ['unitId', 'skillId'],
        minProperties: 3,
        properties: {
            unitId: stringParameter,
            skillId: stringParameter,
            remainingCooldown: { ...nonnegativeInteger, description: '设为指定的剩余冷却轮数' },
            remainingUses: { ...nonnegativeInteger, description: '设为指定的本场剩余使用次数' },
            useDelta: {
                type: 'integer',
                minimum: Number.MIN_SAFE_INTEGER,
                maximum: Number.MAX_SAFE_INTEGER,
                description: '调整本场剩余使用次数，-1 表示消耗一次',
            },
        },
    };

    constructor(private readonly world: World) {}

    // 先校验请求与计算结果，再一起写入技能状态。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'skillId', 'remainingCooldown', 'remainingUses', 'useDelta']);
        const unitId = readString(input.unitId, 'unitId');
        const skillId = readString(input.skillId, 'skillId');
        const cooldown = readOptionalInteger(input.remainingCooldown, 'remainingCooldown');
        const uses = readOptionalInteger(input.remainingUses, 'remainingUses');
        const useDelta = readOptionalInteger(input.useDelta, 'useDelta');
        if (cooldown === undefined && uses === undefined && useDelta === undefined) {
            throw new Error('至少提供 remainingCooldown、remainingUses、useDelta 中的一项');
        }
        if (uses !== undefined && useDelta !== undefined) {
            throw new Error('remainingUses 与 useDelta 不能同时提供');
        }

        const matchingSkills = findUnit(this.world, unitId).skills.filter(skill => skill.id === skillId);
        if (matchingSkills.length !== 1) {
            throw new Error('技能 ID 不存在或不唯一：' + unitId + '/' + skillId);
        }
        const skill = matchingSkills[0]!;
        const beforeCooldown = skill.remainingCooldown;
        const beforeUses = skill.remainingUses;
        if (cooldown !== undefined && cooldown < 0) {
            throw new Error('remainingCooldown 不能小于 0');
        }
        let remainingUses = uses;
        if (useDelta !== undefined) {
            const currentUses = beforeUses ?? skill.maxUses;
            if (currentUses === undefined) throw new Error('技能未设置剩余次数或次数上限，无法应用 useDelta');
            remainingUses = currentUses + useDelta;
        }
        if (remainingUses !== undefined) {
            if (!Number.isSafeInteger(remainingUses) || remainingUses < 0) {
                throw new Error('更新后的 remainingUses 必须是非负安全整数');
            }
            if (skill.maxUses !== undefined && remainingUses > skill.maxUses) {
                throw new Error('remainingUses 不能超过 maxUses');
            }
        }

        if (cooldown !== undefined) skill.remainingCooldown = cooldown;
        if (remainingUses !== undefined) skill.remainingUses = remainingUses;
        return jsonResult({
            unitId,
            skillId,
            beforeCooldown: beforeCooldown ?? null,
            remainingCooldown: skill.remainingCooldown ?? null,
            beforeUses: beforeUses ?? null,
            remainingUses: skill.remainingUses ?? null,
        });
    }
}

export function createSkillTools(world: World): AgentTool[] {
    return [new UpdateSkillStateTool(world)];
}
