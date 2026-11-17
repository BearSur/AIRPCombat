// 展开版与 getWorldStateTool.ts 对照：用类保存工具成员，逐步组装执行结果。
// 这些 import type 都只给编译器检查使用；AgentToolResult 是工具返回结果的类型。
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import type { World } from '../../Battle/World/World.js';

// implements 表示编译器要检查本类是否符合 AgentTool 接口，不是继承一个父类。
// 类没有 export，因此其他文件不能直接导入它；外部通过下面的工厂函数创建工具。
class WorldStateTool implements AgentTool {
    // public 成员可供 Pi 访问。“: string”是类型标注，不是给成员赋值。
    public name: string;
    public label: string;
    public description: string;
    public parameters: object;

    // private 让 TypeScript 编译器只允许本类代码访问；编译成 JavaScript 后不保留此权限标记。
    // 保存对象引用不会复制整个世界。
    private world: World;

    // new WorldStateTool(world) 时执行构造函数，填写工具元数据并保存世界引用。
    constructor(world: World) {
        this.world = world;
        this.name = 'get_world_state';
        this.label = '读取世界状态';
        this.description = '读取当前地图尺寸，以及所有单位的 ID、名称、属性、坐标、技能、普通物品和所有装备（含效果、特殊规则及装备穿戴状态）。';

        // {} 创建空对象；这是 JSON Schema 的“属性定义表”，当前没有任何参数属性。
        const parameterProperties: object = {};

        // 这里依然用对象字面量，但只构造一层参数说明，没有嵌入执行函数。
        const parameters = {
            type: 'object',
            properties: parameterProperties,
            additionalProperties: false,
        };
        this.parameters = parameters;
    }

    // 类方法与紧凑版对象中的 execute 对应，Pi 会调用它。
    // 前两个参数由 Pi 提供：调用标识和参数对象。前缀 _ 表示本实现不使用它们。
    // unknown 表示不能直接假定参数的具体类型；本工具没有需要读取的参数。
    // Promise<AgentToolResult> 的尖括号指定最终结果的类型；async 自动把 return 值包装进去。
    public async execute(_toolCallId: string, _params: unknown): Promise<AgentToolResult> {
        // this 指当前工具实例。每次执行才序列化世界，所以能读到后来修改的坐标。
        const text: string = JSON.stringify(this.world);

        // TextContent 是 Pi 的文本内容类型；先创建一个文本块对象。
        const textBlock: TextContent = {
            type: 'text',
            text: text,
        };

        // TextContent[] 表示文本块数组；先建空数组，再用 push 放入文本块。
        const content: TextContent[] = [];
        content.push(textBlock);

        // 单独创建结果对象；冒号左边是成员名，右边是前面准备好的变量。
        const result: AgentToolResult = {
            content: content,
            details: {},
        };

        return result;
    }
}

// 工厂函数负责创建工具实例；返回类型写接口，让调用者按 Pi 工具的方式使用它。
// 与紧凑版不同，方法通过 this.world 访问世界，不再靠方法捕获外层参数。
export function createGetWorldStateToolExpanded(world: World): AgentTool {
    const tool = new WorldStateTool(world);
    return tool;
}
