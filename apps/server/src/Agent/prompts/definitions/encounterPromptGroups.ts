import type { PromptGroup } from '../buildAgentPrompt.js';

export const encounterPromptGroups: readonly PromptGroup[] = [
    {
        id: 'encounter',
        name: '本场遭遇',
        enabled: true,
        content: [
            {
                id: 'encounter_instructions',
                name: '本场结算说明',
                enabled: true,
                content: `
## 本场遭遇

战斗和行动顺序已由开局配置初始化。根据当前阶段继续结算。由玩家决定其控制角色的行动，你负责其余角色。按角色阵营区分友敌。
每次裁定技能都读取实际角色的技能定义。使用技能自身的命中、费用、效果与特例，通用流程和默认判定按基础战斗规则执行。
以下场景字段提供叙事背景。
                `.trim(),
            },
            {
                id: 'encounter_data',
                name: '场景与阵容',
                enabled: true,
                content: '{{encounterData}}',
            },
        ],
    },
];

export const supplementalPromptGroups: readonly PromptGroup[] = [
    {
        id: 'additional_instructions',
        name: '额外说明',
        enabled: true,
        content: [
            { id: 'instructions', name: '额外说明', enabled: true, content: '{{additionalInstructions}}' },
        ],
    },
];
