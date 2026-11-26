import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

const maxDicePerCall = 100;
const diceProperties = {
    count: { type: 'integer', minimum: 1, maximum: maxDicePerCall, description: '骰子个数' },
    sides: { type: 'integer', minimum: 2, maximum: 1000, description: '每颗骰子的面数' },
    modifier: { type: 'integer', minimum: -1000000, maximum: 1000000, description: '固定修正值，省略为 0' },
};
const diceKeys = Object.keys(diceProperties);

interface Dice {
    count: number;
    sides: number;
    modifier: number;
}

function readDieParameter(value: unknown, name: keyof Dice): number {
    const { minimum, maximum } = diceProperties[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
        throw new Error(`${name} 必须是 ${minimum} 到 ${maximum} 之间的整数`);
    }
    return value;
}

function readDice(input: Record<string, unknown>): Dice {
    return {
        count: readDieParameter(input.count, 'count'),
        sides: readDieParameter(input.sides, 'sides'),
        modifier: readDieParameter(input.modifier === undefined ? 0 : input.modifier, 'modifier'),
    };
}

function rollDice({ count, sides, modifier }: Dice) {
    const rolls = Array.from({ length: count }, () => Math.floor(Math.random() * sides) + 1);
    const total = rolls.reduce((sum, roll) => sum + roll, modifier);
    return { rolls, modifier, total };
}

export class RollDiceTool implements AgentTool {
    name = 'roll_dice';
    label = '掷骰';
    description = '用 groups 一次投掷多组骰子，每组按 id 返回原始骰点、修正值和总和。单组也可直接传 count、sides、modifier。';
    parameters = {
        type: 'object', additionalProperties: false,
        properties: {
            ...diceProperties,
            groups: {
                type: 'array', minItems: 1, maxItems: maxDicePerCall,
                items: {
                    type: 'object', additionalProperties: false, required: ['id', 'count', 'sides'],
                    properties: { id: { ...stringParameter, description: '本次调用内唯一的用途标识' }, ...diceProperties },
                },
            },
        },
        oneOf: [
            { required: ['groups'], not: { anyOf: diceKeys.map(key => ({ required: [key] })) } },
            { required: ['count', 'sides'], not: { required: ['groups'] } },
        ],
    };

    async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        const input = readObject(params, [...diceKeys, 'groups']);
        if (!Object.hasOwn(input, 'groups')) return jsonResult(rollDice(readDice(input)));

        for (const key of diceKeys) {
            if (Object.hasOwn(input, key)) throw new Error('groups 不能和单组参数一起使用');
        }
        if (!Array.isArray(input.groups) || input.groups.length === 0 || input.groups.length > maxDicePerCall) {
            throw new Error(`groups 必须包含 1 到 ${maxDicePerCall} 组骰子`);
        }
        const ids = new Set<string>();
        let diceCount = 0;
        const groups = input.groups.map(group => {
            const values = readObject(group, ['id', ...diceKeys]);
            const id = readString(values.id, 'id');
            if (ids.has(id)) throw new Error('骰组 ID 重复：' + id);
            ids.add(id);
            const dice = readDice(values);
            diceCount += dice.count;
            if (diceCount > maxDicePerCall) throw new Error(`一次最多投掷 ${maxDicePerCall} 颗骰子`);
            return { id, dice };
        });
        return jsonResult({ groups: groups.map(({ id, dice }) => ({ id, ...rollDice(dice) })) });
    }
}
