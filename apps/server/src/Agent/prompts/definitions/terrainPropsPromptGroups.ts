import { propIconCatalog } from '../../../Battle/content/propIconCatalog.js';
import type { PromptGroup } from '../buildAgentPrompt.js';

function formatPropIconCatalogPrompt(): string {
    if (propIconCatalog.length === 0) return '';
    const list = propIconCatalog
        .map(({ id, name }) => `${id}（${name}）`)
        .join('、');
    return `\n- **物件纯外观图库（\`visual.iconKey\`，仅决定圆形图牌外观，不绑定玩法）**：创建物件时可按外貌挑选最贴合项填入（无合适项可省略）：${list}。`;
}

export const terrainPropsPromptGroups: readonly PromptGroup[] = [
    {
        id: 'terrain_and_props',
        name: '地表区域与场景物件',
        enabled: true,
        content: [
            {
                id: 'terrain_rules',
                name: '地表与物件交互规则',
                enabled: true,
                content: `
## 地表区域与场景物件

- **移动与最速寻路事实**：基础步行 MOVE 消耗（含 1-2-1 接续斜步、上坡 +1、地表额外移动消耗与阻挡）及沿途经过的地表区域、陷阱与潜在借机攻击者，优先采信玩家指令中附带的路径事实或前置调用 \`preview_move_path\` 的结果，不再靠心算估算；AI 仍保有对半路踩陷阱定身、借机打断、无视困难地形被动等特例的最终裁量权。
- **基础元素反应与环境联动**（覆盖地表区域、角色状态与物品泼洒；以下仅为直觉示例，其他元素与材质按常识自由推演，不局限于列表）：火 + 油/易燃物 = 剧烈爆燃并扩大燃烧范围；火 + 草木/木障 = 引燃持续灼烧、烧尽留焦土；雷电 + 水面/潮湿 = 感电传导（波及连通水面或对潮湿目标额外增伤/麻痹）；寒冰 + 水面/潮湿 = 结冰滑倒或更易冻结；火 + 冰/水 = 消融化水或升腾**蒸汽**形成重度遮蔽；强风 + 火/毒雾 = 助燃扩散或吹散烟雾；废墟/藤蔓 = 困难地表（可设 \`extraMoveCost: 1\`）。所有地表效果均按其 \`description\` 与剧情常识自由结算，不受固定题材预设限制。
- **范围技能与环境联动**：玩家指令或 \`query_area_targets\` 附带范围内的场景物件与地表区域时，除结算命中的存活单位外，应一并按规则结算范围内物件的耐久损伤/引爆/破坏，以及对应地表的元素联动与演变（如点燃草木、雷电传导水面、寒冰冻结水面）。
- **场景物件破坏与联动**：无特殊防护的死物（木桶、路障、石柱等）通常低 AC 或近战必中；物件 HP 归 0 时调用 \`remove_prop\` 移除并结算爆炸/坍塌等连锁效果。推挤可推动物件（\`pushable: true\`）与物件交互的动作消耗见回合流程基础动作。
- **动态数值平衡（统一锚定 \`balanceScale\`）**：无论结算地图已有物件的语义档位词，还是战中通过 \`spawn_prop\` / \`set_surface_effect\` 动态生成新物件、地表与环境效果时，耐久、伤害、豁免 DC 与召唤怪战力均**统一参考 \`get_world_state.balanceScale\`**（\`baseHp\` / \`expectedDamage\` / \`baseDC\`；仅在未提供 \`balanceScale\` 时回退参考场上主力中位数）：
  - 伤害档位：轻度/持续骚扰 ≈ \`0.3～0.5 × expectedDamage\`，常规爆发 ≈ \`0.8～1.2 × expectedDamage\`，重度/高代价重械或坠物 ≈ \`1.5～2.0 × expectedDamage\`；
  - 检定档位：低 DC = \`baseDC - 2\`，标准 DC = \`baseDC\`，高 DC = \`baseDC + 2\`；
  - 物件耐久与召唤怪：脆弱 ≈ \`0.15～0.25 × baseHp\`（通常 1 击破），常规 ≈ \`0.4～0.6 × baseHp\`，坚固 ≈ \`1.0～1.5 × baseHp\`；骚扰级召唤怪 ≈ \`0.3～0.5 × baseHp\`，主力级召唤怪 ≈ \`0.8～1.1 × baseHp\`。
- **撤离点开闭**：地图通常自带常规撤离点（\`category: "evacuation"\` 或 \`visual.iconKey: "exit"\`），常规实战默认保持开放；仅在明确设定为封闭死斗、擂台切磋或全封闭困兽斗时，由裁判开局移除或叙事封锁。撤离动作与结算流程见回合流程基础动作。
                `.trim(),
            },
            {
                id: 'terrain_tools',
                name: '环境与物件工具使用规范',
                enabled: true,
                content: `
## 环境与物件工具使用规范

- **前置寻路**：AI 操控 NPC 常规步行前，优先在 \`execute_operations\` 外部调用 \`preview_move_path\`（可与 \`roll_dice\` 同轮调用）核对最速路径、精确 MOVE 消耗、沿途触发物与潜在借机者名单。
- **统一地表区域（无预设）**：开局地形与战中新铺的火焰、冰面、毒雾、法阵、深坑、岩壁一律用 \`set_surface_effect\` / \`remove_surface_effect\` 自由声明（字段见工具 Schema）；\`badge\` 建议填 1～2 字角标便于棋盘显示，遮挡视线或阻挡穿墙跳跃的地表设 \`blocksLineOfSight: true\`，永久效果设 \`remainingRounds: null\`。
- **场景物件 vs 活体单位（无预设）**：不进先攻条的静态/法术造物一律用 \`spawn_prop\` / \`update_prop\` / \`remove_prop\` 声明（连排墙体可一次传多坐标与共用 \`groupId\`）。${formatPropIconCatalogPrompt()}
- **自动倒计时与到期演变**：带 \`remainingRounds\` 的地表与物件由 \`advance_phase\` 自动扣减并在归 0 时清理，返回值会在 \`expiredSurfaces\` / \`expiredProps\` 中附带被清理条目的名称、坐标与原描述摘要；AI 无需手动逐个减轮数，收到到期摘要后按需补充旁白或衔接后续演变（例如燃烧木板到期后在同坐标铺设永久的「焦黑木板」）。
                `.trim(),
            },
        ],
    },
];
