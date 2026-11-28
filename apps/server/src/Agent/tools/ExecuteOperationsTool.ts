import type { AgentTool, AgentToolResult, AgentToolUpdateCallback } from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { ToolCall } from '@earendil-works/pi-ai';
import type { World } from '../../Battle/World/World.js';
import { WorldSnapshot } from '../../Battle/World/WorldSnapshot.js';
import { createApplyChangesTool } from './applyChangesTool.js';
import { createBattleFlowTools } from './battleFlowTools.js';
import { createBuffTools } from './buffTools.js';
import { createDashTool } from './dashTool.js';
import { createEquipmentTools } from './equipmentTools.js';
import { createItemTools } from './itemTools.js';
import { MoveUnitTool } from './MoveUnitTool.js';
import type { MovementRecord } from './MoveUnitTool.js';
import { jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

interface CompletedCall {
    // 从 1 开始的内部调用序号。
    index: number;
    tool: string;
    result: Pick<AgentToolResult,'content'>;
}

// 一次调用就是一个 operation，内部写入按顺序执行，失败时整组回滚。
export class ExecuteOperationsTool implements AgentTool {
    public name = 'execute_operations';
    public label = '执行操作';
    public description = '一次调用提交一个 operation。calls 中的写入工具按顺序执行，后项可读取前项修改；全部成功才提交，任意一项失败或请求取消则整组回滚并停止剩余项。禁止嵌套 execute_operations；查询和掷骰在操作外完成。name 仅说明操作含义，不用于去重。';
    public parameters: object;
    // 要求 Pi 将此工具与同批其他工具串行执行。
    public executionMode: 'sequential' = 'sequential';
    // Agent 接入后在每项写入前检查阶段边界与预算；直接使用工具时可省略。
    public beforeCall?: (call: ToolCall, args: unknown, signal?: AbortSignal) => Promise<void>;
    private readonly world: World;
    private readonly tools: Map<string, AgentTool>;

    constructor(world: World) {
        this.world = world;
        const writeTools = [
            createApplyChangesTool(world),
            new MoveUnitTool(world),
            createDashTool(world),
            ...createItemTools(world),
            ...createEquipmentTools(world),
            ...createBuffTools(world),
            ...createBattleFlowTools(world),
        ];
        this.tools = new Map(writeTools.map(tool => [tool.name, tool]));
        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'calls'],
            properties: {
                name: { ...stringParameter, description: '操作名称，例如施放火球术' },
                narration: { ...stringParameter, description: '可选，成功后向玩家展示的简短结果叙述；例行恢复和阶段切换省略。失败时不展示。' },
                calls: {
                    type: 'array',
                    minItems: 1,
                    items: {
                        oneOf: writeTools.map(tool => ({
                            type: 'object',
                            description: tool.description,
                            additionalProperties: false,
                            required: ['tool', 'arguments'],
                            properties: {
                                tool: { const: tool.name, type: 'string' },
                                arguments: tool.parameters,
                            },
                        })),
                    },
                },
            },
        };
    }

    // 捕获快照后依次校验和执行；中途结果不作为已提交状态对外发布。
    public async execute(toolCallId: string, params: unknown, signal?: AbortSignal, onUpdate?: AgentToolUpdateCallback): Promise<AgentToolResult> {
        const preOperationSnapshot = new WorldSnapshot(this.world);
        let name: string | null = null;
        let callIndex: number | null = null;
        let toolName: string | null = null;
        try {
            signal?.throwIfAborted();
            const input = readObject(params, ['name', 'calls', 'narration']);
            name = readString(input.name, 'name');
            const narration = input.narration === undefined ? undefined : readString(input.narration, 'narration');
            if (!Array.isArray(input.calls) || input.calls.length === 0) {
                throw new Error('calls 必须是非空数组');
            }
            const results: CompletedCall[] = [];
            const movements: MovementRecord[] = [];
            for (let callOffset = 0; callOffset < input.calls.length; callOffset += 1) {
                callIndex = callOffset + 1;
                toolName = null;
                signal?.throwIfAborted();
                const callInput = readObject(input.calls[callOffset], ['tool', 'arguments']);
                toolName = readString(callInput.tool, 'tool');
                if (toolName === this.name) {
                    throw new Error('禁止嵌套 execute_operations');
                }
                const tool = this.tools.get(toolName);
                if (!tool) {
                    throw new Error('operation 不支持工具：' + toolName);
                }
                if (typeof callInput.arguments !== 'object' || callInput.arguments === null || Array.isArray(callInput.arguments)) {
                    throw new Error('arguments 必须是对象');
                }
                const nestedCall: ToolCall = {
                    type: 'toolCall',
                    id: `${toolCallId}/${callIndex}`,
                    name: toolName,
                    arguments: callInput.arguments as ToolCall['arguments'],
                };
                const args = validateToolArguments(tool, nestedCall);
                onUpdate?.(jsonResult({ operationEvent: 'call_start', name, index: callIndex, call: nestedCall }));
                await this.beforeCall?.(nestedCall, args, signal);
                signal?.throwIfAborted();
                const result = await tool.execute(nestedCall.id, args, signal);

                onUpdate?.(jsonResult({ operationEvent: 'call_end', name, index: callIndex, tool: toolName, pending: true, result }));
                signal?.throwIfAborted();
                if (result.isError) {
                    const message = result.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
                    throw new Error(message || '内部工具返回失败结果');
                }
                if (toolName === 'move_unit' && isMovementRecord(result.details)) {
                    movements.push({
                        unitId: result.details.unitId,
                        from: { ...result.details.from },
                        to: { ...result.details.to },
                        style: result.details.style,
                    });
                }
                results.push({ index: callIndex, tool: toolName, result:{content:result.content}, });
            }
            const committedResult = jsonResult({ name, narration, status: 'committed', results });
            if (movements.length > 0 && committedResult.details && typeof committedResult.details === 'object' && !Array.isArray(committedResult.details)) {
                (committedResult.details as Record<string, unknown>).movements = movements;
            }
            return committedResult;
        } catch (error) {
            preOperationSnapshot.restore();
            const rollbackResult = jsonResult({
                name,
                status: 'rolled_back',
                failedCall: callIndex === null ? null : { index: callIndex, tool: toolName },
                error: error instanceof Error ? error.message : String(error),
            });
            rollbackResult.isError = true;
            return rollbackResult;
        }
    }
}

function isMovementRecord(value: unknown): value is MovementRecord {
    if (typeof value !== 'object' || value === null) return false;
    const record = value as Record<string, unknown>;
    const from = record.from as Record<string, unknown> | undefined;
    const to = record.to as Record<string, unknown> | undefined;
    return typeof record.unitId === 'string'
        && typeof record.style === 'string'
        && typeof from?.x === 'number' && typeof from?.y === 'number'
        && typeof to?.x === 'number' && typeof to?.y === 'number';
}
