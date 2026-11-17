import type { AgentTool } from '@earendil-works/pi-agent-core';
import { BuffInstance } from '../../Battle/Unit/BuffInstance.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

// 剩余轮数的参数格式；null 表示由特殊规则决定持续时间。
const roundsParameter = { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] };

// 读取 Buff 剩余轮数，不自动扣减或移除。
function readRounds(value: unknown): number | null {
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('remainingRounds 必须是非负安全整数或 null');
    }
    return value;
}

// 将 JSON 中的规则字典转换为实体使用的 Map。
function readRules(value: unknown): Map<string, string> {
    if (value === undefined) return new Map();
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('规则必须是字符串字典');
    const result = new Map<string, string>();
    for (const [key, text] of Object.entries(value)) {
        result.set(readString(key, '规则键'), readString(text, '规则描述'));
    }
    return result;
}

// 按所属单位和实例 ID 查找 Buff，不能用可能重复的名称修改。
function findBuff(world: World, unitId: string, buffId: string): BuffInstance {
    const buffs = findUnit(world, unitId).buffInstance.filter(buff => buff.id === buffId);
    if (buffs.length !== 1) throw new Error('Buff ID 不存在或不唯一：' + buffId);
    return buffs[0]!;
}

// 创建 Buff 添加、轮数修改和移除工具；触发与叠加规则仍由 Agent 判断。
export function createBuffTools(world: World): AgentTool[] {
    return [
        {
            name: 'add_buff',
            label: '添加状态',
            description: '为角色创建新的 Buff 实例并分配 ID，返回完整实例。不会自动执行效果、叠加或扣资源；Agent 先依据规则判断，同来源刷新请使用 update_buff。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['unitId', 'name', 'description', 'remainingRounds'],
                properties: {
                    unitId: stringParameter,
                    name: stringParameter,
                    description: stringParameter,
                    sourceId: { ...stringParameter, description: '来源实体 ID，可为角色或陷阱等' },
                    remainingRounds: roundsParameter,
                    effect: { type: 'object', additionalProperties: { type: 'string', minLength: 1 }, description: '按类别描述效果' },
                    specialRules: { type: 'object', additionalProperties: { type: 'string', minLength: 1 }, description: '触发、轮数扣减、解除与叠加规则' },
                },
            },
            // 全部校验通过才申请 ID 和添加实例。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['unitId', 'name', 'description', 'sourceId', 'remainingRounds', 'effect', 'specialRules']);
                const unit = findUnit(world, readString(input.unitId, 'unitId'));
                const name = readString(input.name, 'name');
                const description = readString(input.description, 'description');
                const sourceId = input.sourceId === undefined ? undefined : readString(input.sourceId, 'sourceId');
                const remainingRounds = readRounds(input.remainingRounds);
                const effect = readRules(input.effect);
                const specialRules = readRules(input.specialRules);
                const buff = new BuffInstance({ id: world.idGenerator.next('buff'), name, description, sourceId, remainingRounds, effect, specialRules });
                unit.buffInstance.push(buff);
                return jsonResult({ unitId: unit.id, buff });
            },
        },
        {
            name: 'update_buff',
            label: '更新状态轮数',
            description: '按实例 ID 设置 Buff 剩余轮数，用于 Agent 判定后的扣轮数或刷新。0 表示到期但不会自动移除，null 表示特殊规则决定持续；不执行 Buff 效果。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['unitId', 'buffId', 'remainingRounds'],
                properties: { unitId: stringParameter, buffId: stringParameter, remainingRounds: roundsParameter },
            },
            // 仅修改指定实例的轮数，保留 ID 和所有规则。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['unitId', 'buffId', 'remainingRounds']);
                const unitId = readString(input.unitId, 'unitId');
                const buff = findBuff(world, unitId, readString(input.buffId, 'buffId'));
                const remainingRounds = readRounds(input.remainingRounds);
                const before = buff.remainingRounds;
                buff.remainingRounds = remainingRounds;
                return jsonResult({ unitId, before, buff });
            },
        },
        {
            name: 'remove_buff',
            label: '移除状态',
            description: '按角色 ID 和 Buff 实例 ID 移除已被 Agent 判定应解除的状态，不自行判定解除条件。',
            parameters: {
                type: 'object', additionalProperties: false, required: ['unitId', 'buffId'],
                properties: { unitId: stringParameter, buffId: stringParameter },
            },
            // 找到唯一实例后移除，并返回被移除的数据。
            async execute(_id: string, params: unknown) {
                const input = readObject(params, ['unitId', 'buffId']);
                const unitId = readString(input.unitId, 'unitId');
                const buff = findBuff(world, unitId, readString(input.buffId, 'buffId'));
                const unit = findUnit(world, unitId);
                unit.buffInstance.splice(unit.buffInstance.indexOf(buff), 1);
                return jsonResult({ unitId, removed: buff });
            },
        },
    ];
}
