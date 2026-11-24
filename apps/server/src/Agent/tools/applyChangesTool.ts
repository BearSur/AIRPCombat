import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Resource } from '../../Battle/Unit/Resource.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

// 已通过检查、尚未写入的单项资源修改。
interface PendingChange {
    // 修改的资源对象。
    target: Resource;
    // 资源所属角色 ID。
    unitId: string;
    // 资源的稳定键。
    resource: string;
    // 请求增减量。
    requestedDelta: number;
    // 修改前数值。
    before: number;
    // 截断后的最终数值。
    after: number;
}

// 批量资源结算工具；只落实 Agent 已判定的结果，不解释技能规则。
class ApplyChangesTool implements AgentTool {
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

    // 保存世界引用，并定义工具元数据与参数格式。
    constructor(world: World) {
        this.world = world;
        this.name = 'apply_changes';
        this.label = '提交资源结算';
        this.description = '一次提交技能或效果引起的资源增减，全部检查通过才写入。资源键可自定义。正向恢复最多到 max；HP 扣减最低到 0，其余资源不足默认拒绝整批；可用 allowPartial 显式覆盖不足策略。同角色同资源一批只能出现一次，请先合并。返回实际变化与剩余值。reason 仅用于解释，不执行规则。';
        // 模型可传入的参数及其格式。
        const parameterProperties = {
            reason: {
                ...stringParameter,
                description: '技能、来源及结算依据',
            },
            resourceChanges: {
                type: 'array',
                minItems: 1,
                items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['unitId', 'resource', 'delta'],
                    properties: {
                        unitId: {
                            ...stringParameter,
                            description: '角色 ID',
                        },
                        resource: {
                            ...stringParameter,
                            description: '资源键，例如 HP、MP、rage',
                        },
                        delta: {
                            type: 'number',
                            description: '正数恢复，负数扣除，必须有限',
                        },
                        allowPartial: {
                            type: 'boolean',
                            description: '不足时是否允许扣到 0；默认 HP 为 true，其余为 false，支付 HP 代价时请传 false',
                        },
                    },
                },
            },
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['reason', 'resourceChanges'],
            properties: parameterProperties,
        };
    }

    // 先构建整批修改计划，禁止在验证循环中修改世界。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['reason', 'resourceChanges']);
        const reason = readString(input.reason, 'reason');
        if (!Array.isArray(input.resourceChanges) || input.resourceChanges.length === 0) {
            throw new Error('resourceChanges 必须是非空数组');
        }
        const pendingChanges: PendingChange[] = [];
        const seenResources = new Set<Resource>();
        for (const rawChange of input.resourceChanges) {
            const change = readObject(rawChange, ['unitId', 'resource', 'delta', 'allowPartial']);
            const unitId = readString(change.unitId, 'unitId');
            const resourceKey = readString(change.resource, 'resource');
            if (typeof change.delta !== 'number' || !Number.isFinite(change.delta)) {
                throw new Error('delta 必须是有限数值');
            }
            if (change.allowPartial !== undefined && typeof change.allowPartial !== 'boolean') {
                throw new Error('allowPartial 必须是布尔值');
            }
            const unit = findUnit(this.world, unitId);
            if (!Object.hasOwn(unit.resources, resourceKey)) {
                throw new Error('角色没有资源：' + unitId + '/' + resourceKey);
            }
            const targetResource = unit.resources[resourceKey]!;
            const hasFiniteValues = Number.isFinite(targetResource.current) && Number.isFinite(targetResource.max);
            const isWithinBounds = targetResource.max >= 0 && targetResource.current >= 0 && targetResource.current <= targetResource.max;
            if (!hasFiniteValues || !isWithinBounds) {
                throw new Error('资源当前状态无效：' + unitId + '/' + resourceKey);
            }
            if (seenResources.has(targetResource)) {
                throw new Error('一批中不能重复修改同一资源，请先合并：' + unitId + '/' + resourceKey);
            }
            seenResources.add(targetResource);
            const unclampedValue = targetResource.current + change.delta;
            if (!Number.isFinite(unclampedValue)) {
                throw new Error('资源计算结果溢出：' + unitId + '/' + resourceKey);
            }
            const allowPartial = change.allowPartial ?? (resourceKey === 'HP');
            if (unclampedValue < 0 && !allowPartial) {
                throw new Error('资源不足：' + unitId + '/' + resourceKey);
            }
            const clampedValue = Math.min(targetResource.max, Math.max(0, unclampedValue));
            const pendingChange: PendingChange = {
                target: targetResource,
                unitId: unitId,
                resource: resourceKey,
                requestedDelta: change.delta,
                before: targetResource.current,
                after: clampedValue,
            };
            pendingChanges.push(pendingChange);
        }
        // 同步写入，无 await；不会在检查和提交之间穿插其他工具操作。
        for (const change of pendingChanges) {
            change.target.current = change.after;
        }
        const resourceChangeResults = [];
        for (const change of pendingChanges) {
            const changeResult = {
                unitId: change.unitId,
                resource: change.resource,
                requestedDelta: change.requestedDelta,
                actualDelta: change.after - change.before,
                before: change.before,
                current: change.after,
                max: change.target.max,
            };
            resourceChangeResults.push(changeResult);
        }
        const result = jsonResult({ reason: reason, resourceChanges: resourceChangeResults });
        return result;
    }
}

// 保留统一的创建入口，由工具实例保存世界引用。
export function createApplyChangesTool(world: World): AgentTool {
    const tool = new ApplyChangesTool(world);
    return tool;
}
