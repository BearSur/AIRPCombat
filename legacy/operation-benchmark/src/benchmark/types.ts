// Operation Benchmark 的协议、步骤和操作；三种提交方式都落到这里。
import type { BattlePhase } from '../Battle/BattleState.js';

// 一次对照实验使用的提交协议。
export type ProtocolId = 'batch' | 'boundary' | 'single';

// 全部协议，离线对照按这个顺序执行。
export const PROTOCOLS: readonly ProtocolId[] = ['batch', 'boundary', 'single'];

// 格子坐标，路径和站位都使用它。
export interface GridPoint {
    // 横坐标。
    x: number;
    // 纵坐标。
    y: number;
}

// 一项资源增减，执行器只落实数值，不推演技能。
export interface ResourceChange {
    // 角色 ID。
    unitId: string;
    // 资源键。
    resource: string;
    // 请求增减量。
    delta: number;
    // 不足时是否允许扣到 0。
    allowPartial?: boolean;
}

// 可校验的写入步骤，不允许任意代码。
export type Step =
    | {
        // 步骤种类。
        type: 'change_resources';
        // 结算说明，不参与规则计算。
        reason: string;
        // 本步合并后的资源修改。
        resourceChanges: ResourceChange[];
    }
    | {
        // 步骤种类。
        type: 'move_unit';
        // 移动的角色。
        unitId: string;
        // 经过的格子，不含起点。
        path: GridPoint[];
        // 模型声明的 MOVE 消耗。
        moveCost: number;
    }
    | {
        // 步骤种类。
        type: 'add_buff';
        // 附着角色。
        unitId: string;
        // 状态名。
        name: string;
        // 状态说明。
        description: string;
        // 来源角色或实体。
        sourceId: string;
        // 剩余轮数。
        remainingRounds: number;
    }
    | {
        // 步骤种类。
        type: 'update_buff';
        // 附着角色。
        unitId: string;
        // 已知实例 ID，可与名称来源二选一。
        buffId?: string;
        // 状态名。
        name?: string;
        // 来源 ID。
        sourceId?: string;
        // 刷新后的剩余轮数。
        remainingRounds: number;
    }
    | {
        // 步骤种类。
        type: 'remove_buff';
        // 附着角色。
        unitId: string;
        // 已知实例 ID。
        buffId?: string;
        // 状态名。
        name?: string;
        // 来源 ID。
        sourceId?: string;
    }
    | {
        // 步骤种类。
        type: 'start_battle';
        // 固定行动顺序。
        turnOrder: string[];
    }
    | {
        // 步骤种类。
        type: 'advance_phase';
        // 调用时观察到的阶段。
        expectedPhase: Exclude<BattlePhase, 'preparing' | 'finished'>;
    }
    | {
        // 步骤种类。
        type: 'finish_battle';
        // 结束原因。
        reason: string;
    };

// 一次原子操作，失败时整组步骤撤销。
export interface Operation {
    // 剧本中的稳定编号。
    id: string;
    // 给日志阅读的语义说明。
    summary: string;
    // 按因果顺序排列的步骤。
    steps: Step[];
}

// 模型可见的一条固定指令，边界不随协议改变。
export interface Instruction {
    // 稳定指令编号。
    id: string;
    // 当前允许处理的角色，开战指令为空。
    actorId: string | null;
    // 本指令允许提交的操作编号。
    operationIds: string[];
    // 发给模型的任务正文。
    text: string;
}

// 一次模型工具调用，参数保持模型原文。
export interface ToolCallInput {
    // 调用 ID，用于把结果接回对话。
    id: string;
    // 工具名。
    name: string;
    // 已解析的参数；无法解析时为空对象。
    arguments: Record<string, unknown>;
    // 参数文本不是合法对象时的原因。
    argumentsError?: string;
}

// 失败分类，基础设施和模型错误分开统计。
export type FailureCategory =
    | 'rule_inference'
    | 'tool_params'
    | 'operation_boundary'
    | 'execution_rollback'
    | 'infrastructure'
    | 'incomplete'
    | 'dice';
