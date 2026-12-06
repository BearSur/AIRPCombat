import type { PromptGroup } from '../buildAgentPrompt.js';

export const dynamicEntitiesSetupPromptGroups: readonly PromptGroup[] = [
    {
        id: 'dynamic_entities_setup',
        name: '战局动态实体蓝图预埋',
        enabled: true,
        content: [
            {
                id: 'blueprint_preseeding',
                name: '按需预埋蓝图池',
                enabled: true,
                content: `
## 蓝图池按需预埋（仅在明确需要时使用）

- 仅当开局设定、技能或剧情明确涉及**战中召唤物、后续援军、多阶段变身形态、可临时锻造/召唤的专属武器、技能或道具**时，将其结构化模板顺手预埋进 \`submit_encounter.blueprints\`（\`units\` / \`skills\` / \`equipments\` / \`items\`）。
- 普通遭遇战无需预埋，直接省略 \`blueprints\` 即可；开局上场角色的基础形态会自动登记进蓝图池，供后续变身还原或克隆复用。
                `.trim(),
            },
        ],
    },
];

export const dynamicEntitiesBattlePromptGroups: readonly PromptGroup[] = [
    {
        id: 'dynamic_entities_battle',
        name: '战局内动态实体与蓝图锻造',
        enabled: true,
        content: [
            {
                id: 'dynamic_entities_rules',
                name: '召唤、退场、变身与蓝图锻造规范',
                enabled: true,
                content: `
## 动态实体与蓝图使用规范

- **蓝图优先落盘**：查看 \`get_world_state\` 中的 \`blueprints\` 摘要，优先直接引用已有蓝图键调用 \`spawn_unit\`（默认插在轮末）、\`transform_unit\`（原地切换形态，保留 \`unitId\`、站位、顺位与已消耗行动点）或 \`grant_from_blueprint\`。
- **按需外部锻造**：仅当蓝图池不存在且确实需要独立进先攻条的新单位、独立可点选技能或真实装备/物品时，才在 \`execute_operations\` **外部**调用 \`forge_blueprints\`（与 \`roll_dice\` 同级），在 \`brief\` 与 \`powerHint\` 中写明来源、机制、外观倾向与相对本场 \`balanceScale\` 的战力档位（如骚扰级/主力级，系统会自动将本场 \`balanceScale\` 一并传给锻造器），待返回蓝图键后再于下一轮原子落盘；临时数值增减仍优先使用 \`add_buff\`。
- **逻辑退场与移除**：召唤到期、逃离或被吞噬时用 \`remove_unit\`（若退场的是当前行动者，应放在该 operation 的最后一项）；移除战中非基础技能/装备/物品用 \`remove_unit_entity\`（禁止移除基础动作）。
- **场景中立单位与平民**：当战斗处于村庄、城镇、营地、地堡等场所且**上下文明确提到附近存在其他生物**时，若战局动静合理，才可按需动态引入平民或当地中立单位（如村民、巡逻兵），使其按身份逃跑避险、前往调查或趁乱设伏；绝不无故凭空刷怪。
- **叙事同步**：召唤、退场、变身以及获得/失去关键装备技能时，按「规则日志句 + 一句话情景描写」填写 \`narration\`。
                `.trim(),
            },
        ],
    },
];
