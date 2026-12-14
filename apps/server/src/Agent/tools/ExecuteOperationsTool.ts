import type { AgentTool, AgentToolResult, AgentToolUpdateCallback } from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { ToolCall } from '@earendil-works/pi-ai';
import { createDynamicEntityOperationTools } from '../../Battle/dynamicEntities/index.js';
import { createTerrainOperationTools } from '../../Battle/terrain/index.js';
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
import { createSkillTools } from './skillTools.js';
import { assertUniqueToolNames, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

interface CompletedCall {
    // 从 1 开始的内部调用序号。
    index: number;
    tool: string;
    result: Pick<AgentToolResult, 'content'>;
}

interface CommittedOperationSummary {
    index: number;
    name: string;
    narration?: string;
    status: 'committed';
    results: CompletedCall[];
}

// 只有 execute_operations 可以调用这些写工具；注册顺序也决定模型看到的参数顺序。
function createOperationTools(world: World): AgentTool[] {
    return [
        createApplyChangesTool(world),
        new MoveUnitTool(world),
        createDashTool(world),
        ...createItemTools(world),
        ...createEquipmentTools(world),
        ...createBuffTools(world),
        ...createSkillTools(world),
        ...createBattleFlowTools(world),
        ...createTerrainOperationTools(world),
        ...createDynamicEntityOperationTools(world),
    ];
}

// 一次调用按顺序提交一个或多个独立 operation；每项独立原子执行，失败仅回滚当前项并停止后续项。
export class ExecuteOperationsTool implements AgentTool {
    public name = 'execute_operations';
    public label = '执行操作';
    public description = '按顺序提交一个或多个独立 operation（统一使用 operations 数组，单条操作也放入长度为 1 的数组）。每项 operation 内的 calls 按顺序执行、全部成功才提交；任意一项失败或请求取消则回滚当前项并停止后续项，此前已提交的 operation 保留。禁止嵌套 execute_operations；查询和掷骰在操作外完成。name 仅说明操作含义，不用于去重。';
    public parameters: object;
    // 要求 Pi 将此工具与同批其他工具串行执行。
    public executionMode: 'sequential' = 'sequential';
    // Agent 接入后在每段 operation 开始前检查阶段起点与输入边界；直接使用工具时可省略。
    public beforeOperation?: (operationIndex: number, name: string, signal?: AbortSignal) => Promise<void>;
    // Agent 接入后在每项写入前检查阶段边界与预算；直接使用工具时可省略。
    public beforeCall?: (call: ToolCall, args: unknown, signal?: AbortSignal) => Promise<void>;
    private readonly world: World;
    private readonly tools: Map<string, AgentTool>;

    get operationToolNames(): string[] {
        return Array.from(this.tools.keys());
    }

    constructor(world: World) {
        this.world = world;
        const writeTools = createOperationTools(world);
        assertUniqueToolNames([this.name, ...writeTools.map(tool => tool.name)]);
        this.tools = new Map(writeTools.map(tool => [tool.name, tool]));
        this.parameters = {
            type: 'object',
            additionalProperties: false,
            required: ['operations'],
            properties: {
                done: {
                    type: 'boolean',
                    description: '可选。若本次收到的指令已通过本批 operations 全部结算完毕，无需再掷骰、提问或唤醒决策 AI，设为 true；全部提交成功后直接结束本次结算请求，不再额外生成收尾文本。若任一 operation 回滚报错则忽略此标记。',
                },
                operations: {
                    type: 'array',
                    minItems: 1,
                    description: '按执行顺序排列的独立 operation 数组；即使只提交 1 个操作也要放入长度为 1 的数组中。',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['name', 'calls'],
                        properties: {
                            name: { ...stringParameter, description: '操作名称，例如施放火球术' },
                            narration: { ...stringParameter, description: '可选，成功后向玩家展示的简短结果叙述；普通走位、疾跑、自动资源恢复和例行阶段切换省略。失败时不展示。' },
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
                    },
                },
            },
        };
    }

    // 逐项捕获快照后依次校验和执行；已提交的前序 operation 保留，失败项完整回滚并停止剩余项。
    public async execute(toolCallId: string, params: unknown, signal?: AbortSignal, onUpdate?: AgentToolUpdateCallback): Promise<AgentToolResult> {
        const committedOperations: CommittedOperationSummary[] = [];
        let operationIndex: number | null = null;
        let operationName: string | null = null;
        let callIndex: number | null = null;
        let toolName: string | null = null;
        let activeOperationSnapshot: WorldSnapshot | null = null;

        try {
            signal?.throwIfAborted();
            const batchInput = readObject(params, ['operations', 'done']);
            if (batchInput.done !== undefined && typeof batchInput.done !== 'boolean') {
                throw new Error('done 必须是布尔值');
            }
            const done = batchInput.done === true;
            if (!Array.isArray(batchInput.operations) || batchInput.operations.length === 0) {
                throw new Error('operations 必须是非空数组');
            }

            for (let operationOffset = 0; operationOffset < batchInput.operations.length; operationOffset += 1) {
                operationIndex = operationOffset + 1;
                operationName = null;
                callIndex = null;
                toolName = null;
                signal?.throwIfAborted();

                const operationInput = readObject(batchInput.operations[operationOffset], ['name', 'narration', 'calls']);
                operationName = readString(operationInput.name, 'name');
                const narration = operationInput.narration === undefined ? undefined : readString(operationInput.narration, 'narration');
                if (!Array.isArray(operationInput.calls) || operationInput.calls.length === 0) {
                    throw new Error('calls 必须是非空数组');
                }

                await this.beforeOperation?.(operationIndex, operationName, signal);
                signal?.throwIfAborted();

                activeOperationSnapshot = new WorldSnapshot(this.world);
                onUpdate?.(jsonResult({ operationEvent: 'operation_start', operationIndex, name: operationName }));

                const results: CompletedCall[] = [];
                const movements: MovementRecord[] = [];
                let seenActionEffect = false;
                for (let callOffset = 0; callOffset < operationInput.calls.length; callOffset += 1) {
                    callIndex = callOffset + 1;
                    toolName = null;
                    signal?.throwIfAborted();
                    const callInput = readObject(operationInput.calls[callOffset], ['tool', 'arguments']);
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
                        id: `${toolCallId}/${operationIndex}/${callIndex}`,
                        name: toolName,
                        arguments: callInput.arguments as ToolCall['arguments'],
                    };
                    const args = validateToolArguments(tool, nestedCall);
                    onUpdate?.(jsonResult({ operationEvent: 'call_start', operationIndex, name: operationName, index: callIndex, call: nestedCall }));
                    await this.beforeCall?.(nestedCall, args, signal);
                    signal?.throwIfAborted();
                    const result = await tool.execute(nestedCall.id, args, signal);

                    onUpdate?.(jsonResult({ operationEvent: 'call_end', operationIndex, name: operationName, index: callIndex, tool: toolName, pending: true, result }));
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
                            ...(result.details.path ? { path: result.details.path } : {}),
                            ...(seenActionEffect ? { afterAction: true } : {}),
                        });
                    } else if (isActionEffectCall(toolName, args)) {
                        seenActionEffect = true;
                    }
                    results.push({ index: callIndex, tool: toolName, result: { content: result.content } });
                }

                activeOperationSnapshot = null;
                const summary: CommittedOperationSummary = {
                    index: operationIndex,
                    name: operationName,
                    ...(narration === undefined ? {} : { narration }),
                    status: 'committed',
                    results,
                };
                committedOperations.push(summary);
                onUpdate?.(jsonResult({
                    operationEvent: 'operation_committed',
                    operationIndex,
                    name: operationName,
                    narration,
                    movements,
                    results,
                }));
            }

            const result = jsonResult({
                status: 'committed',
                ...(done ? { done: true } : {}),
                operations: committedOperations,
            });
            if (done) result.terminate = true;
            return result;
        } catch (error) {
            activeOperationSnapshot?.restore();
            const errorMessage = error instanceof Error ? error.message : String(error);
            const failedOperation = {
                index: operationIndex,
                name: operationName,
                status: 'rolled_back' as const,
                failedCall: callIndex === null ? null : { index: callIndex, tool: toolName },
                error: errorMessage,
            };
            const rollbackResult = jsonResult({
                status: committedOperations.length > 0 ? 'partial' : 'rolled_back',
                committedOperations,
                failedOperation,
                error: errorMessage,
            });
            rollbackResult.isError = true;
            return rollbackResult;
        }
    }
}

const ACTION_EFFECT_TOOLS = new Set([
    'add_buff',
    'change_item_count',
    'update_skill_state',
    'set_equipment_state',
    'dash',
    'set_surface_effect',
    'remove_surface_effect',
    'spawn_prop',
    'update_prop',
    'remove_prop',
    'spawn_unit',
    'remove_unit',
    'transform_unit',
    'grant_from_blueprint',
    'remove_unit_entity',
]);

function isActionEffectCall(toolName: string, args: unknown): boolean {
    if (ACTION_EFFECT_TOOLS.has(toolName)) {
        return true;
    }
    if (toolName === 'apply_changes' && typeof args === 'object' && args !== null) {
        const changes = (args as { resourceChanges?: unknown }).resourceChanges;
        if (Array.isArray(changes)) {
            return changes.some(entry => {
                if (typeof entry !== 'object' || entry === null) return false;
                const { resource, delta } = entry as { resource?: unknown; delta?: unknown };
                if (resource !== 'MOVE') return true;
                return typeof delta === 'number' && delta > 0;
            });
        }
    }
    return false;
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
