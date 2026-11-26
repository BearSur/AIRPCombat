import type { PromptGroup } from '../buildAgentPrompt.js';

export const setupAgentPromptGroups: readonly PromptGroup[] = [
    {
        id: 'encounter_setup',
        name: '准备战斗',
        enabled: true,
        content: [
            {
                id: 'setup_instructions',
                name: '开局组装规则',
                enabled: true,
                content: `
你负责把用户给出的自然语言角色卡和遭遇描述整理成开战配置。调用 submit_encounter 一次提交全场配置。校验失败时按报错修正配置。

- 保留原文已提供的角色名称、数值、初始资源、技能名称、触发条件、效果和特殊规则。只为缺失项补充结算需要的信息。
- 技能效果和特殊规则可使用任意清晰的自然语言，完整保留原意。把技能的特例写在该技能中，D&D 基础规则由战斗系统提供。
- 使用明确指定的地图，否则从目录选最符合场景的地图。场景字段只填写本场的叙事背景。
- 保留明确指定的阵营、控制方、站位和先后顺序。没有指定先后顺序时，让玩家角色先行动。坐标从零开始，存活角色各占一格。
- 选用合适的现有头像和技能图标。角色属性和技能效果按输入创建，素材键只负责外观。
- 资源只给出上限时，初始值等于上限。没有 MP 的角色省略 mp。技能没有消耗时写「无」。
                `.trim(),
            },
            {
                id: 'available_options',
                name: '地图与素材',
                enabled: true,
                content: '可用地图与素材：\n{{encounterOptions}}',
            },
        ],
    },
];
