// 三种协议各自的工具定义。这里只说明调用形状，不补充战术。
import type { Tool } from '@earendil-works/pi-ai';
import { encodeOperations } from './encode.js';
import type { Operation, ProtocolId, Step } from '../types.js';

// 非空字符串。
const text = { type: 'string', minLength: 1 };
// 整数坐标。
const point = { type: 'object', additionalProperties: false, required: ['x', 'y'], properties: { x: { type: 'integer' }, y: { type: 'integer' } } };
// 资源修改。
const change = {
    type: 'object', additionalProperties: false, required: ['unitId', 'resource', 'delta'],
    properties: {
        unitId: text, resource: text, delta: { type: 'number' },
        allowPartial: { type: 'boolean', description: '不足时是否扣到 0。HP 伤害和治疗可为 true，费用应为 false。' },
    },
};
// 三种协议复用同一份写入契约，避免嵌套步骤漏掉边界工具的语义。
interface WriteDefinition {
    // 内部步骤类型。
    type: Step['type'];
    // 边界协议对应的工具名。
    toolName: string;
    // 模型可见的步骤效果。
    description: string;
    // 此类步骤的必填字段。
    required: string[];
    // 此类步骤允许的字段和语义。
    properties: Record<string, object>;
    // 可替代的完整 Buff 定位方式。
    anyOf?: { required: string[] }[];
}

// 按实例 ID 优先定位，否则必须同时提供名称与来源。
const buffLocator = {
    buffId: { ...text, description: '已确认的 Buff 实例 ID；提供后优先按此 ID 定位。' },
    name: { ...text, description: '未提供 buffId 时，与 sourceId 一起定位唯一 Buff。' },
    sourceId: { ...text, description: '未提供 buffId 时必须与 name 同时提供。' },
};
// 两种有效的 Buff 定位参数组合。
const locatorAlternatives = [{ required: ['buffId'] }, { required: ['name', 'sourceId'] }];
// 各步骤专用的字段约束与说明，同时用于三种协议。
const writeDefinitions: WriteDefinition[] = [
    {
        type: 'change_resources', toolName: 'apply_changes',
        description: '按 delta 增减资源，正数恢复、负数扣除。恢复到目标值时用目标值减当前值。move_unit 已自动扣除 moveCost，不要为同次移动再扣 MOVE。',
        required: ['reason', 'resourceChanges'],
        properties: { reason: text, resourceChanges: { type: 'array', minItems: 1, items: change } },
    },
    {
        type: 'move_unit', toolName: 'move_unit',
        description: '沿完整路径移动，并自动按 moveCost 扣除 MOVE。不要再用 change_resources/apply_changes 支付同次移动消耗。',
        required: ['unitId', 'path', 'moveCost'],
        properties: {
            unitId: text,
            path: { type: 'array', minItems: 1, items: point, description: '依次经过的格子，不含起点。' },
            moveCost: { type: 'integer', minimum: 0, description: '模型算出的移动总费用；执行此步骤时自动扣除，不得重复扣费。' },
        },
    },
    {
        type: 'add_buff', toolName: 'add_buff', description: '添加一个新 Buff 并分配实例 ID；已有同来源状态的刷新应使用 update_buff。',
        required: ['unitId', 'name', 'description', 'sourceId', 'remainingRounds'],
        properties: { unitId: text, name: text, description: text, sourceId: text, remainingRounds: { type: 'integer', minimum: 0 } },
    },
    {
        type: 'update_buff', toolName: 'update_buff', description: '按 buffId 或 name+sourceId 定位唯一 Buff，设置剩余轮数；不自动移除归零状态。',
        required: ['unitId', 'remainingRounds'], anyOf: locatorAlternatives,
        properties: { unitId: text, ...buffLocator, remainingRounds: { type: 'integer', minimum: 0 } },
    },
    {
        type: 'remove_buff', toolName: 'remove_buff', description: '按 buffId 或 name+sourceId 定位并移除唯一 Buff。',
        required: ['unitId'], anyOf: locatorAlternatives,
        properties: { unitId: text, ...buffLocator },
    },
    {
        type: 'start_battle', toolName: 'start_battle', description: '从 preparing 按给定顺序开战，进入第一轮首个角色的 turn_start；不自动恢复行动资源。',
        required: ['turnOrder'], properties: { turnOrder: { type: 'array', minItems: 1, items: text } },
    },
    {
        type: 'advance_phase', toolName: 'advance_phase',
        description: '检查执行前的当前阶段并仅推进一步：turn_start→acting，acting→turn_end，turn_end→下一角色 turn_start。expectedPhase 填推进前阶段。此步骤不自动结算资源或 Buff。',
        required: ['expectedPhase'],
        properties: {
            expectedPhase: {
                type: 'string', enum: ['turn_start', 'acting', 'turn_end'],
                description: '执行前应处于的阶段，不是目标阶段。START 进入 acting 填 turn_start；END 的两次推进依次填 acting、turn_end。',
            },
        },
    },
    {
        type: 'finish_battle', toolName: 'finish_battle', description: '结束已开始的战斗并保存原因，进入 finished。',
        required: ['reason'], properties: { reason: text },
    },
];

// 生成相同写入契约；嵌套步骤额外携带类型判别字段。
function writeParameters(definition: WriteDefinition, includeType: boolean): object {
    return {
        type: 'object', additionalProperties: false,
        required: includeType ? ['type', ...definition.required] : definition.required,
        properties: includeType
            ? { type: { type: 'string', enum: [definition.type] }, ...definition.properties }
            : definition.properties,
        ...(definition.anyOf ? { anyOf: definition.anyOf } : {}),
    };
}

// 每个步骤只允许该类型的字段，不能用其他步骤的参数拼凑。
const step = {
    oneOf: writeDefinitions.map(definition => ({ ...writeParameters(definition, true), description: definition.description })),
};
// 一个操作。
const operation = {
    type: 'object', additionalProperties: false, required: ['id', 'summary', 'steps'],
    properties: { id: text, summary: text, steps: { type: 'array', minItems: 1, items: step } },
};

// 只读和投骰工具，准备与执行都可以使用。
function commonTools(): Tool[] {
    return [
        { name: 'roll_dice', description: '投掷 count 个 sides 面骰，加上 modifier，返回每颗点数和总值。eventId 只说明这次投骰的游戏用途，不会从骰子表抽取结果。', parameters: { type: 'object', additionalProperties: false, required: ['eventId', 'count', 'sides'], properties: { eventId: { ...text, description: '事件用途，例如 G1-R1-W-SKILL-hit' }, count: { type: 'integer', minimum: 1 }, sides: { type: 'integer', minimum: 2 }, modifier: { type: 'integer', description: '固定加值，省略表示 0' } } } },
        { name: 'get_battle_state', description: '读取当前阶段、回合和角色资源。不修改世界。', parameters: { type: 'object', additionalProperties: false, properties: {} } },
        { name: 'get_units', description: '读取角色位置、资源和状态。不修改世界。', parameters: { type: 'object', additionalProperties: false, properties: {} } },
    ];
}

// 工具描述和协议提示共用的一一配对约束。
const boundaryPairing = 'start_operation 与 commit_operation 必须在同一条助手响应内按相同 id 一一配对：start_operation → 至少一个修改工具 → commit_operation。先闭合当前一对，再开始下一对；禁止嵌套、交错和重复提交。只输出其中一端、id 不匹配或跨响应配对均判失败。';

// 边界协议里的写入工具，直接在开始与提交工具上说明完整闭合要求。
function boundaryTools(): Tool[] {
    return [
        {
            name: 'start_operation',
            description: '声明一个操作的开始。调用后必须在当前响应中继续输出修改工具和匹配的 commit_operation，不要结束响应等待返回。所有调用在整条响应结束后才按序执行。' + boundaryPairing,
            parameters: {
                type: 'object', additionalProperties: false, required: ['id', 'summary'],
                properties: { id: { ...text, description: '当前指令中的 Operation ID；本响应稍后的 commit_operation 必须使用相同值。' }, summary: text },
            },
        },
        {
            name: 'commit_operation',
            description: '闭合本响应内已开始且尚未提交的唯一操作。必须先输出对应 start_operation 和修改调用，再使用同一 id 提交一次；不能单独调用或跨响应提交。' + boundaryPairing,
            parameters: {
                type: 'object', additionalProperties: false, required: ['id'],
                properties: { id: { ...text, description: '必须等于本响应内尚未闭合的 start_operation.id，每个开始只允许匹配一次提交。' } },
            },
        },
        ...writeDefinitions.map(definition => ({ name: definition.toolName, description: '在当前操作内：' + definition.description, parameters: writeParameters(definition, false) })),
    ];
}

// 按阶段和协议给出工具。准备阶段没有写入工具。
export function toolsFor(protocol: ProtocolId, phase: 'prepare' | 'execute'): Tool[] {
    if (phase === 'prepare') return commonTools();
    if (protocol === 'batch') {
        return [...commonTools(), { name: 'execute_operations', description: '按顺序提交当前指令的多个 Operation。', parameters: { type: 'object', additionalProperties: false, required: ['operations'], properties: { operations: { type: 'array', minItems: 1, items: operation } } } }];
    }
    if (protocol === 'single') {
        return [...commonTools(), { name: 'execute_operation', description: '提交一个 Operation。当前指令有多个操作时，在同一响应里按顺序多次调用。', parameters: operation }];
    }
    return [...commonTools(), ...boundaryTools()];
}

// 用同一份虚构操作演示协议结构，不包含任何测试场景的答案。
function completeResponseExample(protocol: ProtocolId): string {
    // 示例中的 ID 和数值只用于演示，不能复制到当前任务。
    const operations: Operation[] = [
        {
            id: 'EXAMPLE-O1', summary: '演示操作甲',
            steps: [{ type: 'change_resources', reason: '示例资源变化甲', resourceChanges: [{ unitId: 'example_unit', resource: 'HP', delta: 1 }] }],
        },
        {
            id: 'EXAMPLE-O2', summary: '演示操作乙',
            steps: [{ type: 'change_resources', reason: '示例资源变化乙', resourceChanges: [{ unitId: 'example_unit', resource: 'MP', delta: -1, allowPartial: false }] }],
        },
    ];
    // 数组仅用于展示一条响应中的调用顺序，不是实际工具的参数外层。
    const calls = encodeOperations(protocol, operations).map(call => ({ name: call.name, arguments: call.arguments }));
    return [
        '完整响应结构示例：假设当前清单为 [EXAMPLE-O1, EXAMPLE-O2]，下面所有调用必须属于同一条助手响应，不能只输出第一项后等待工具返回。',
        '此数组仅展示原生工具调用的顺序。实际请发出对应的原生工具调用，不输出此 JSON 为正文，也不把整个数组传给单操作工具。',
        '示例与实际战斗无关；实际调用必须替换为当前指令的 ID、角色和推演出的步骤，不得提交 EXAMPLE-O1、EXAMPLE-O2 或 example_unit。',
        '```json', JSON.stringify(calls, null, 2), '```',
    ].join('\n');
}

// 解释协议及完整响应结构，三种协议使用等价示例和完成条件。
export function protocolText(protocol: ProtocolId): string {
    // 三种协议共同收到的输出边界与步骤约定。
    const shared = '当前指令列出的 Operation ID 必须全部按顺序输出；清单含 START 时不得省略，不新增清单外操作，不越到下一条指令，也不等待后续请求补写。advance_phase.expectedPhase 是执行前阶段，不是目标阶段：START 填 turn_start；END 两次推进依次填 acting、turn_end。move_unit 自动扣除 moveCost，不再用资源修改重复扣除同次 MOVE。';
    // 只在调用包装方式上不同，不增加协议专属推演提示。
    const usage = protocol === 'batch'
        ? '使用 execute_operations 一次提交当前指令需要的全部 Operation。operations 按顺序包含每个操作的 id、summary 和 steps。不要使用未列出的写入工具。'
        : protocol === 'single'
            ? '每个 Operation 单独调用一次 execute_operation，参数是 id、summary 和 steps。同一响应按顺序多次调用。一次调用只能包含一个 Operation。'
            : boundaryPairing + '同一响应可以完成多组完整配对。写入工具只能出现在配对的开始与提交之间，不等待中间工具返回。响应结束前必须提交，否则当前操作撤销并判定失败。';
    return [usage, shared, completeResponseExample(protocol)].join('\n\n');
}
