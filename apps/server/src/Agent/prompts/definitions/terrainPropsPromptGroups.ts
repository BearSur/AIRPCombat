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
- **范围技能与环境联动**：玩家指令或 \`query_area_targets\` 附带范围内的场景物件、动态地表与特殊地形时，除结算命中的存活单位外，应一并按规则结算范围内物件的耐久损伤/引爆/破坏，以及对应地形与地表的元素联动（如火焰点燃草丛或油渍、雷电传导浅水、寒冰冻结水面）。
- **场景物件、推挤与交互**：无特殊防护的死物（黑火药桶、木路障等）通常低 AC 或近战必中；物件 HP 归 0 时移除并结算爆炸/坍塌等连锁效果。相邻可推动物件（滚石、黑火药桶等）可使用【推挤】（1 BONUS_ACTION）推动，用 \`update_prop\` 更新位置并按方向、高差与沿途障碍结算滚动碾压、碰撞或引爆。通用「交互（interact）」操作（拉动拉杆、机关开关等）默认消耗 1 BONUS_ACTION，或按物件自身规则结算。
- **撤离点（evacuation_point）**：仅在突围、潜入、护送或明确存在撤退目标的战局中设置（常规切磋或纯死斗不放置）。角色站上撤离点后可通过【撤离】（1 ACTION + 1 BONUS_ACTION）安全离开战场，撤离离场计为脱战而非阵亡。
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
