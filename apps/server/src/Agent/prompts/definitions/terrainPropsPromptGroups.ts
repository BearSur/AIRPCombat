import type { PromptGroup } from '../buildAgentPrompt.js';

export const terrainPropsPromptGroups: readonly PromptGroup[] = [
    {
        id: 'terrain_and_props',
        name: '地形材质、动态地表与场景物件',
        enabled: true,
        content: [
            {
                id: 'terrain_rules',
                name: '地形、地表与物件交互规则',
                enabled: true,
                content: `
## 地形材质、动态地表与场景物件

- **移动与最速寻路事实**：基础步行 MOVE 消耗（含 1-2-1 接续斜步、上坡 +1、困难地形 +1 与阻挡）及沿途经过的地形、地表、陷阱与潜在借机攻击者，优先采信玩家指令中附带的路径事实或前置调用 \`preview_move_path\` 的结果，不再靠心算估算；AI 仍保有对半路踩陷阱定身、借机打断、无视困难地形被动等特例的最终裁量权。
- **常见元素与地表联动**：火 + 油 = 爆燃扩大；火 + 草/木 = 引燃；电 + 水 = 感电；冰 + 水 = 结冰滑倒；火 + 冰/水 = 消融或蒸汽；废墟/藤蔓 = 困难地形；若本局加载了额外 L2 MOD 地形或地表，按 \`terrainLegend\` 或对应 \`rules\` 文本结算。
- **场景物件与交互**：无特殊防护的死物（黑火药桶、木路障等）通常低 AC 或近战必中；物件 HP 归 0 时移除并结算爆炸/坍塌等连锁效果；滚石、油桶可配合推挤位移。通用「交互（interact）」操作（拉动拉杆、机关开关等）默认消耗 1 BONUS_ACTION，或按物件自身规则结算。
                `.trim(),
            },
            {
                id: 'terrain_tools',
                name: '环境与物件工具使用规范',
                enabled: true,
                content: `
## 环境与物件工具使用规范

- **前置寻路**：AI 操控 NPC 常规步行前，优先在 \`execute_operations\` 外部调用 \`preview_move_path\`（可与 \`roll_dice\` 同轮调用）核对最速路径、精确 MOVE 消耗、沿途触发物与潜在借机者名单。
- **临时地表 vs 永久地皮**：火海、冰面、毒雾、废墟等可消散覆盖层用 \`set_surface_effect\` / \`remove_surface_effect\`；仅发生草丛烧尽、浅水蒸干等永久改变基底时才调用 \`set_terrain\`。
- **场景物件 vs 活体单位**：不进先攻条的静态/法术造物（油桶、滚石、冰墙、捕兽夹、拉杆）一律使用 \`spawn_prop\` / \`update_prop\` / \`remove_prop\`（连排墙体一次传入多坐标与共用 \`groupId\`）。
- **自动倒计时**：带 \`remainingRounds\` 的地表与物件由 \`advance_phase\` 自动扣减与清理（归 0 时返回 \`expiredProps\` / \`expiredSurfaces\`），AI 无需手动逐个减轮数，仅在收到过期名单或发生提前引爆/熄灭时补充旁白与连锁结算。
                `.trim(),
            },
        ],
    },
];
