import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { compile, type Schema } from '@earendil-works/pi-schema';
import type { TextContent } from '@earendil-works/pi-ai';
export { findUnit } from '../../Battle/World/World.js';

export function readObject(value: unknown, allowedKeys: readonly string[]): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('参数必须是对象');
    }
    for (const key of Object.keys(value)) {
        if (!allowedKeys.includes(key)) {
            throw new Error('不支持的字段：' + key);
        }
    }
    return value as Record<string, unknown>;
}

// 读取非空字符串，不替调用方修改 ID 或资源键。
export function readString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(label + ' 必须是非空字符串');
    }
    return value;
}

export function readStrings(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error(label + ' 必须是非空数组');
    }
    const strings: string[] = [];
    for (const entry of value) {
        const text = readString(entry, label);
        strings.push(text);
    }
    return strings;
}

// 返回独立的 JSON 快照，Map 由实体的 toJSON 转换，后续修改不会改变旧结果。
export function jsonResult(value: unknown): AgentToolResult {
    const text = JSON.stringify(value);
    const textBlock: TextContent = {
        type: 'text',
        text: text,
    };
    const content: TextContent[] = [textBlock];
    const details = JSON.parse(text);
    const result: AgentToolResult = {
        content: content,
        details: details,
    };
    return result;
}

export const stringParameter = { type: 'string', minLength: 1 };

export function assertUniqueToolNames(toolNames: readonly string[]): void {
    const names = new Set<string>();
    for (const name of toolNames) {
        if (names.has(name)) throw new Error('工具名重复：' + name);
        names.add(name);
    }
}

// 地形和动态实体工具共用参数校验和 JSON 返回格式。战斗规则在对应模块中执行。
export function createValidatedTool<T>(
    name: string, label: string, parameters: Schema<T>, run: (args: T) => unknown,
): AgentTool {
    const validator = compile(parameters);
    return {
        name,
        label,
        description: label,
        parameters,
        async execute(_, args) {
            if (!validator.check(args)) {
                throw new Error(name + ' 参数无效：' + JSON.stringify(validator.errors(args)));
            }
            const result = run(args);
            return jsonResult(result);
        },
    };
}
