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

战斗和行动顺序已由开局配置初始化，按当前阶段继续结算。仅自主驱动系统指明无需外部输入的单位（未由独立决策 AI 接管的 NPC 及开启 AI 托管的角色），其余单位严格等待并执行外部指令；裁定技能、装备、物品或状态时以角色实际定义为准，通用流程按基础战斗规则执行。以下场景字段提供叙事背景。
                `.trim(),
            },
        ],
    },
];
