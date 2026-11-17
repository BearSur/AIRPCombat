// import type 只导入类型，供编译器检查；编译后的 JavaScript 不会保留这条导入。
// AgentTool 是 Pi 的工具接口，规定工具对象应有哪些成员，不是需要 new 的类。
// 只要对象成员符合接口要求就能作为工具返回，不要求先声明工具类。
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { World } from '../../Battle/World/World.js';

// 紧凑版；展开版见 getWorldStateToolExpanded.ts。
// export 允许其他文件导入；world: World 标注参数类型，): AgentTool 标注返回类型。
// 调用这个函数只创建工具；稍后调用工具的 execute 方法才读取世界。
export function createGetWorldStateTool(world: World): AgentTool {
    // return 后的 { ... } 是对象字面量：现场创建一个对象并返回，不是函数体。
    // 对象里的“成员名: 值”是在赋值；这里的冒号不是类型标注。
    return {
        // 这些成员名由 Pi 接口约定；字符串是我们给工具填写的数据。
        name: 'get_world_state',
        label: '读取世界状态',
        description: '读取当前地图尺寸，以及所有单位的 ID、名称、属性、坐标、技能、普通物品和所有装备（含效果、特殊规则及装备穿戴状态）。',

        // parameters 的值也是对象。它按 JSON Schema 格式描述模型应传什么参数。
        // type 为 object，properties 为空且禁止额外字段，表示只接受空参数对象 {}。
        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },

        // 这是对象的方法简写：定义名为 execute 的方法，此处不会立即调用它。
        // async 让返回值包装成 Promise；它不自动创建线程，方法内也可以没有 await。
        // 方法使用外层的 world，形成闭包；工厂返回后，它仍能访问同一个世界对象。
        async execute() {
            // const 声明不能重新赋值的变量；JSON.stringify 把当前世界转成 JSON 字符串。
            const text = JSON.stringify(world);

            // 执行结果也是对象：content 给模型看，details 留给程序使用。
            return {
                // [...] 创建数组；数组中的 { ... } 是一条文本内容对象。
                content: [
                    {
                        type: 'text',
                        // 左边 text 是成员名，右边 text 是上面声明的变量。
                        text: text,
                    },
                ],
                // {} 是空对象，此处表示没有附加信息。
                details: {},
            };
        },
    };
}
