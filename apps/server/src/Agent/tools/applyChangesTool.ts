import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Resource } from '../../Battle/Unit/Resource.js';
import type { World } from '../../Battle/World/World.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

interface PendingChange {
    target: Resource;
    createIn?: Record<string, Resource>;
    unitId: string;
    resource: string;
    requestedDelta: number;
    before: number;
    after: number;
    max: number;
}

function readNewResource(value: unknown, delta: number): Resource | undefined {
    if (value === undefined) return undefined;
    const input = readObject(value, ['name', 'max', 'description']);
    const name = readString(input.name, 'createIfMissing.name');
    const max = input.max === undefined ? Math.max(0, delta) : input.max;
    if (typeof max !== 'number' || !Number.isFinite(max) || max < 0) {
        throw new Error('createIfMissing.max 必须是非负有限数值');
    }
    const description = input.description;
    if (description !== undefined && typeof description !== 'string') {
        throw new Error('createIfMissing.description 必须是字符串');
    }
    return { name, max, current: 0, ...(description === undefined ? {} : { description }) };
}

const AUTO_EXPAND_RESOURCES = new Set(['SHIELD', 'ACTION', 'BONUS_ACTION', 'REACTION', 'MOVE']);

class ApplyChangesTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'apply_changes';
        this.label = '提交资源结算';
        this.description = '一次提交技能或效果引起的资源增减，全部检查通过才写入。可通过 maxDelta 调整上限，通过 createIfMissing 创建缺失资源。SHIELD 支持自动创建和叠加扩容；ACTION、BONUS_ACTION、REACTION、MOVE 支持不设上限地自由增加（正数 delta 超过当前 max 时自动扩容）与一次性扣除多个点（如 delta=-2、-5）。HP、SHIELD 默认允许扣到 0，其余资源不足默认拒绝整批，可用 allowPartial=true 扣至 0。同角色同资源一批只能出现一次。返回实际变化和剩余值。reason 仅用于解释，不执行规则。';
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
                            description: '资源键，例如 HP、MP、SHIELD、rage',
                        },
                        delta: {
                            type: 'number',
                            description: '正数恢复，负数扣除，必须有限',
                        },
                        maxDelta: {
                            type: 'number',
                            description: '先调整资源上限，再结算 delta，调整后的上限须为非负有限数值',
                        },
                        createIfMissing: {
                            type: 'object',
                            additionalProperties: false,
                            required: ['name'],
                            properties: {
                                name: { ...stringParameter, pattern: '\\S' },
                                max: { type: 'number', minimum: 0 },
                                description: { type: 'string' },
                            },
                        },
                        allowPartial: {
                            type: 'boolean',
                            description: '不足时是否允许扣到 0；HP、SHIELD 默认为 true，其余为 false，支付 HP 代价时请传 false',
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

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['reason', 'resourceChanges']);
        const reason = readString(input.reason, 'reason');
        if (!Array.isArray(input.resourceChanges) || input.resourceChanges.length === 0) {
            throw new Error('resourceChanges 必须是非空数组');
        }
        const pendingChanges: PendingChange[] = [];
        const seenResources = new Set<Resource | string>();
        for (const rawChange of input.resourceChanges) {
            const change = readObject(rawChange, ['unitId', 'resource', 'delta', 'maxDelta', 'createIfMissing', 'allowPartial']);
            const unitId = readString(change.unitId, 'unitId');
            const resourceKey = readString(change.resource, 'resource');
            const { delta, maxDelta } = change;
            if (typeof delta !== 'number' || !Number.isFinite(delta)) {
                throw new Error('delta 必须是有限数值');
            }
            if (maxDelta !== undefined && (typeof maxDelta !== 'number' || !Number.isFinite(maxDelta))) {
                throw new Error('maxDelta 必须是有限数值');
            }
            if (change.allowPartial !== undefined && typeof change.allowPartial !== 'boolean') {
                throw new Error('allowPartial 必须是布尔值');
            }
            const unit = findUnit(this.world, unitId);
            const existing = Object.hasOwn(unit.resources, resourceKey) ? unit.resources[resourceKey] : undefined;
            const creation = readNewResource(change.createIfMissing, delta);
            const isShield = resourceKey === 'SHIELD';
            if (!existing && !creation && !isShield) {
                throw new Error('角色没有资源：' + unitId + '/' + resourceKey);
            }
            const autoCreateShield = !existing && !creation && isShield;
            const targetResource = existing ?? creation ?? { name: '护盾', current: 0, max: Math.max(0, delta) };
            const hasFiniteValues = Number.isFinite(targetResource.current) && Number.isFinite(targetResource.max);
            const isWithinBounds = targetResource.max >= 0 && targetResource.current >= 0 && targetResource.current <= targetResource.max;
            if (!hasFiniteValues || !isWithinBounds) {
                throw new Error('资源当前状态无效：' + unitId + '/' + resourceKey);
            }
            const identity = existing ?? JSON.stringify([unitId, resourceKey]);
            if (seenResources.has(identity)) {
                throw new Error('一批中不能重复修改同一资源，请先合并：' + unitId + '/' + resourceKey);
            }
            seenResources.add(identity);
            let max = targetResource.max + (maxDelta ?? 0);
            if (autoCreateShield) max = Math.max(0, max);
            if (!Number.isFinite(max) || max < 0) {
                throw new Error('资源上限必须为非负有限数值：' + unitId + '/' + resourceKey);
            }
            const unclampedValue = targetResource.current + delta;
            if (!Number.isFinite(unclampedValue)) {
                throw new Error('资源计算结果溢出：' + unitId + '/' + resourceKey);
            }
            if (existing && AUTO_EXPAND_RESOURCES.has(resourceKey) && maxDelta === undefined && delta > 0 && unclampedValue > max) {
                max = unclampedValue;
            }
            const allowPartial = change.allowPartial ?? (resourceKey === 'HP' || isShield);
            if (unclampedValue < 0 && !allowPartial) {
                throw new Error('资源不足：' + unitId + '/' + resourceKey);
            }
            const clampedValue = Math.min(max, Math.max(0, unclampedValue));
            const pendingChange: PendingChange = {
                target: targetResource,
                createIn: existing ? undefined : unit.resources,
                unitId: unitId,
                resource: resourceKey,
                requestedDelta: delta,
                before: targetResource.current,
                after: clampedValue,
                max,
            };
            pendingChanges.push(pendingChange);
        }
        for (const change of pendingChanges) {
            change.target.max = change.max;
            change.target.current = change.after;
            if (change.createIn) {
                Object.defineProperty(change.createIn, change.resource, {
                    value: change.target, writable: true, enumerable: true, configurable: true,
                });
            }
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
                max: change.max,
            };
            resourceChangeResults.push(changeResult);
        }
        const result = jsonResult({ reason: reason, resourceChanges: resourceChangeResults });
        return result;
    }
}

export function createApplyChangesTool(world: World): AgentTool {
    const tool = new ApplyChangesTool(world);
    return tool;
}
