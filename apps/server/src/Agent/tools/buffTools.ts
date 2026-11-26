import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { BuffInstance } from '../../Battle/Unit/BuffInstance.js';
import type { World } from '../../Battle/World/World.js';
import { contentCatalog } from '../../Battle/content/catalog.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

function readBuffDefinitionId(value: unknown, name: string): string | undefined {
    if (value === undefined) {
        return Object.entries(contentCatalog.buffs).find(([, definition]) => definition.name === name)?.[0];
    }
    const definitionId = readString(value, 'definitionId');
    if (!Object.hasOwn(contentCatalog.buffs, definitionId)) {
        throw new Error('未知的 Buff 定义 ID：' + definitionId);
    }
    return definitionId;
}

const roundsParameter = { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] };

function readRounds(value: unknown): number | null {
    if (value === null) {
        return null;
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('remainingRounds 必须是非负安全整数或 null');
    }
    return value;
}

function readRules(value: unknown): Map<string, string> {
    if (value === undefined) {
        return new Map();
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('规则必须是字符串字典');
    }
    const ruleMap = new Map<string, string>();
    for (const [key, text] of Object.entries(value)) {
        ruleMap.set(readString(key, '规则键'), readString(text, '规则描述'));
    }
    return ruleMap;
}

function findBuff(world: World, unitId: string, buffId: string): BuffInstance {
    const matchingBuffs = findUnit(world, unitId).buffInstance.filter(buff => buff.id === buffId);
    if (matchingBuffs.length !== 1) {
        throw new Error('Buff ID 不存在或不唯一：' + buffId);
    }
    return matchingBuffs[0]!;
}

class AddBuffTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'add_buff';
        this.label = '添加状态';
        this.description = '为角色创建新的 Buff 实例并分配 ID，返回完整实例。不会自动执行效果、叠加或扣资源；Agent 先依据规则判断，同来源刷新请使用 update_buff。';
        const parameterProperties = {
            unitId: stringParameter,
            name: stringParameter,
            definitionId: {
                ...stringParameter,
                description: '内容目录中已有的 Buff 定义 ID。技能规则给出该 ID 时直接使用；临时 Buff 可省略。',
            },
            description: stringParameter,
            sourceId: {
                ...stringParameter,
                description: '来源实体 ID，可为角色或陷阱等',
            },
            remainingRounds: roundsParameter,
            effect: {
                type: 'object',
                additionalProperties: {
                    type: 'string',
                    minLength: 1,
                },
                description: '按类别描述效果',
            },
            specialRules: {
                type: 'object',
                additionalProperties: {
                    type: 'string',
                    minLength: 1,
                },
                description: '触发、轮数扣减、解除与叠加规则',
            },
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['unitId', 'name', 'description', 'remainingRounds'],
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'name', 'definitionId', 'description', 'sourceId', 'remainingRounds', 'effect', 'specialRules']);
        const unitId = readString(input.unitId, 'unitId');
        const unit = findUnit(this.world, unitId);
        const name = readString(input.name, 'name');
        const definitionId = readBuffDefinitionId(input.definitionId, name);
        const description = readString(input.description, 'description');
        let sourceId: string | undefined;
        if (input.sourceId !== undefined) {
            sourceId = readString(input.sourceId, 'sourceId');
        }
        const remainingRounds = readRounds(input.remainingRounds);
        const effect = readRules(input.effect);
        const specialRules = readRules(input.specialRules);
        const buffOptions = {
            id: this.world.idGenerator.next('buff'),
            definitionId,
            name: name,
            description: description,
            sourceId: sourceId,
            remainingRounds: remainingRounds,
            effect: effect,
            specialRules: specialRules,
        };
        const buff = new BuffInstance(buffOptions);
        unit.buffInstance.push(buff);
        const result = jsonResult({ unitId: unit.id, buff: buff });
        return result;
    }
}

class UpdateBuffTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'update_buff';
        this.label = '更新状态轮数';
        this.description = '按实例 ID 设置 Buff 剩余轮数，用于 Agent 判定后的扣轮数或刷新。0 表示到期但不会自动移除，null 表示特殊规则决定持续；不执行 Buff 效果。';
        const parameterProperties = {
            unitId: stringParameter,
            buffId: stringParameter,
            remainingRounds: roundsParameter,
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['unitId', 'buffId', 'remainingRounds'],
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'buffId', 'remainingRounds']);
        const unitId = readString(input.unitId, 'unitId');
        const buffId = readString(input.buffId, 'buffId');
        const buff = findBuff(this.world, unitId, buffId);
        const remainingRounds = readRounds(input.remainingRounds);
        const previousRemainingRounds = buff.remainingRounds;
        buff.remainingRounds = remainingRounds;
        const result = jsonResult({ unitId: unitId, before: previousRemainingRounds, buff: buff });
        return result;
    }
}

class RemoveBuffTool implements AgentTool {
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;
    private world: World;

    constructor(world: World) {
        this.world = world;
        this.name = 'remove_buff';
        this.label = '移除状态';
        this.description = '按角色 ID 和 Buff 实例 ID 移除已被 Agent 判定应解除的状态，不自行判定解除条件。';
        const parameterProperties = {
            unitId: stringParameter,
            buffId: stringParameter,
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['unitId', 'buffId'],
            properties: parameterProperties,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'buffId']);
        const unitId = readString(input.unitId, 'unitId');
        const buffId = readString(input.buffId, 'buffId');
        const buff = findBuff(this.world, unitId, buffId);
        const unit = findUnit(this.world, unitId);
        const buffIndex = unit.buffInstance.indexOf(buff);
        unit.buffInstance.splice(buffIndex, 1);
        const result = jsonResult({ unitId: unitId, removed: buff });
        return result;
    }
}

export function createBuffTools(world: World): AgentTool[] {
    const tools: AgentTool[] = [
        new AddBuffTool(world),
        new UpdateBuffTool(world),
        new RemoveBuffTool(world),
    ];
    return tools;
}
