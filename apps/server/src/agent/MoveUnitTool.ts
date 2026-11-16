import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import type { World } from '../Battle/World/World.js';
import type { Unit } from '../Battle/Unit/Unit.js';

// 移动工具：模型提供单位 ID 和目标坐标，工具修改创建时绑定的世界。
// export 允许其他文件导入这个类；implements 检查它是否符合 Pi 工具接口。
export class MoveUnitTool implements AgentTool {
    public description: string;
    public label: string;
    public name: string;
    public parameters: object;

    private world: World;

    // 工具名称和参数格式是固定的；构造时只需要传入要操作的世界。
    constructor(world: World) {
        this.world = world;
        this.description = '按单位 ID 将单位移动到目标格子，ID 可通过 get_world_state 查询。坐标从 0 开始，必须是地图范围内的整数。';
        this.label = '移动单位';
        this.name = 'move_unit';

        // 每个成员描述一个调用参数。integer 是 JSON Schema 的整数类型名称。
        const parameterProperties = {
            unitId: { type: 'string', minLength: 1, description: '要移动的单位 ID，例如 unit_1' },
            x: { type: 'integer', minimum: 0, description: '目标横坐标' },
            y: { type: 'integer', minimum: 0, description: '目标纵坐标' },
        };

        this.parameters = {
            type: 'object',
            properties: parameterProperties,
            // required 指定模型必须提供的参数名。
            required: ['unitId', 'x', 'y'],
            // false 表示禁止传入未定义的参数。
            additionalProperties: false,
        };
    }

    // Pi 传入参数对象 params。unknown 表示使用它之前，需要先检查实际类型。
    // throw 抛出的错误会被 Pi 转成失败的工具结果，再交给模型。
    public async execute(_toolCallId: string, params: unknown): Promise<AgentToolResult> {
        // typeof 检查运行时类型；null 在 JavaScript 中也会得到 object，所以单独排除。
        if (typeof params !== 'object' || params === null) {
            throw new Error('移动参数必须是对象');
        }

        // in 检查对象有没有这个成员；检查后才能安全访问 unknown 对象中的成员。
        if (!('unitId' in params) || typeof params.unitId !== 'string' || params.unitId.length === 0) {
            throw new Error('unitId 必须是非空字符串');
        }
        if (!('x' in params) || typeof params.x !== 'number' || !Number.isInteger(params.x)) {
            throw new Error('x 必须是整数');
        }
        if (!('y' in params) || typeof params.y !== 'number' || !Number.isInteger(params.y)) {
            throw new Error('y 必须是整数');
        }

        const unitId = params.unitId;
        const x = params.x;
        const y = params.y;


        // 例如宽为 10 时，合法横坐标是 0 到 9。
        if (x < 0 || x >= this.world.battleMap.width || y < 0 || y >= this.world.battleMap.height) {
            throw new Error('目标坐标超出地图范围');
        }

        // Unit | undefined 表示变量可能是单位，也可能暂时没有找到单位。
        let unit: Unit | undefined = undefined;
        // for...of 依次取出数组中的单位；break 在找到后结束循环。
        // 按 ID 区分单位，允许同场战斗中出现重名单位。
        for (const candidate of this.world.units) {
            if (candidate.id === unitId) {
                unit = candidate;
                break;
            }
        }
        if (unit === undefined) {
            throw new Error('找不到单位：' + unitId);
        }

        // 所有检查通过后才修改。unit 指向数组中的原单位，不是复制出来的新单位。
        unit.gridPosition.x = x;
        unit.gridPosition.y = y;

        const textBlock: TextContent = {
            type: 'text',
            text: unit.name + '（' + unit.id + '）已移动到 (' + x + ', ' + y + ')',
        };
        const content: TextContent[] = [];
        content.push(textBlock);

        const result: AgentToolResult = {
            content: content,
            details: {},
        };
        return result;
    }
}
