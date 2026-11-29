import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { BuffInstance, buffCategories, buffSourceTypes, readBuffClassification, validateBuffStacks } from '../../Battle/Unit/BuffInstance.js';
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
const stackParameter = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const buffFields = {
    description: stringParameter,
    remainingRounds: roundsParameter,
    stacks: stackParameter,
    maxStacks: stackParameter,
    category: { type: 'string', enum: [...buffCategories] },
    sourceType: { type: 'string', enum: [...buffSourceTypes] },
    effect: {
        type: 'object',
        additionalProperties: stringParameter,
        description: '按类别描述效果',
    },
    specialRules: {
        type: 'object',
        additionalProperties: stringParameter,
        description: '触发、轮数扣减、解除与叠加规则',
    },
};
const buffFieldNames = Object.keys(buffFields);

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
            ...buffFields,
            sourceId: {
                ...stringParameter,
                description: '来源实体 ID，可为角色或陷阱等',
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
        const input = readObject(params, ['unitId', 'name', 'definitionId', 'sourceId', ...buffFieldNames]);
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
        const stacks = { stacks: input.stacks, maxStacks: input.maxStacks };
        validateBuffStacks(stacks);
        const category = readBuffClassification(input.category, 'category', buffCategories);
        const sourceType = readBuffClassification(input.sourceType, 'sourceType', buffSourceTypes);
        const buffOptions = {
            id: this.world.idGenerator.next('buff'),
            definitionId,
            name: name,
            description: description,
            sourceId: sourceId,
            remainingRounds: remainingRounds,
            effect: effect,
            specialRules: specialRules,
            ...stacks,
            category,
            sourceType,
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
        this.label = '更新状态';
        this.description = '按实例 ID 更新 Buff 轮数、叠层、分类或规则，至少提供一个更新字段。轮数 0 表示到期，null 表示由特殊规则决定持续。由 Agent 判定何时刷新、移除或执行效果。';
        const parameterProperties = {
            unitId: stringParameter,
            buffId: stringParameter,
            ...buffFields,
        };

        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['unitId', 'buffId'],
            properties: parameterProperties,
            minProperties: 3,
        };
    }

    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, ['unitId', 'buffId', ...buffFieldNames]);
        const unitId = readString(input.unitId, 'unitId');
        const buffId = readString(input.buffId, 'buffId');
        const buff = findBuff(this.world, unitId, buffId);
        if (!buffFieldNames.some(field => input[field] !== undefined)) {
            throw new Error('至少提供一个 Buff 更新字段');
        }
        const nextStacks = {
            stacks: input.stacks === undefined ? buff.stacks : input.stacks,
            maxStacks: input.maxStacks === undefined ? buff.maxStacks : input.maxStacks,
        };
        validateBuffStacks(nextStacks);
        const category = readBuffClassification(input.category, 'category', buffCategories);
        const sourceType = readBuffClassification(input.sourceType, 'sourceType', buffSourceTypes);
        const updates = {
            ...(input.remainingRounds === undefined ? {} : { remainingRounds: readRounds(input.remainingRounds) }),
            ...(input.description === undefined ? {} : { description: readString(input.description, 'description') }),
            ...(input.effect === undefined ? {} : { effect: readRules(input.effect) }),
            ...(input.specialRules === undefined ? {} : { specialRules: readRules(input.specialRules) }),
            ...(input.stacks === undefined ? {} : { stacks: nextStacks.stacks }),
            ...(input.maxStacks === undefined ? {} : { maxStacks: nextStacks.maxStacks }),
            ...(category === undefined ? {} : { category }),
            ...(sourceType === undefined ? {} : { sourceType }),
        };
        const previousRemainingRounds = buff.remainingRounds;
        const previousStacks = buff.stacks;
        Object.assign(buff, updates);
        const result = jsonResult({
            unitId,
            before: previousRemainingRounds,
            ...(buff.stacks === previousStacks ? {} : { beforeStacks: previousStacks ?? null }),
            buff,
        });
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
