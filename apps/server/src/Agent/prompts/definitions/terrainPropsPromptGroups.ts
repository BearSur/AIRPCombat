import { propIconCatalog } from '../../../Battle/content/propIconCatalog.js';
import type { PromptGroup } from '../buildAgentPrompt.js';

function formatPropIconCatalogPrompt(): string {
    if (propIconCatalog.length === 0) return '';
    const list = propIconCatalog
        .map(({ id, name, tags }) => `${id}（${name}：${tags.join('/')}）`)
        .join('；');
    return `\n- **物件纯外观图库（\`visual.iconKey\`，仅决定圆形图牌外观，不绑定玩法）**：创建物件时可按外貌从下列图标中挑选最贴合项填入 \`visual.iconKey\`（无合适项可省略或留空）：${list}。`;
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
- **场景物件、推挤与交互**：无特殊防护的死物（木桶、路障、石柱等）通常低 AC 或近战必中；物件 HP 归 0 时调用 \`remove_prop\` 移除并结算爆炸/坍塌等连锁效果。相邻可推动物件（\`pushable: true\`）可使用【推挤】（1 BONUS_ACTION）推动，用 \`update_prop\` 更新位置并按方向、高差与沿途障碍结算碰撞或引爆。相邻 1 格内任意场景物件均可使用基础技能【交互】（\`kind=interact\`，默认消耗 1 BONUS_ACTION，或按物件自身描述结算）。
- **撤离点**：地图通常自带常规撤离点（\`category: "evacuation"\` 或 \`visual.iconKey: "exit"\`），常规实战默认保持开放；仅在明确设定为封闭死斗、擂台切磋或全封闭困兽斗时，由裁判开局移除或叙事封锁。角色站上撤离点后可通过【撤离】（1 ACTION + 1 BONUS_ACTION）安全离开战场，撤离离场计为脱战而非阵亡。
                `.trim(),
            },
            {
                id: 'terrain_tools',
                name: '环境与物件工具使用规范',
                enabled: true,
                content: `
## 环境与物件工具使用规范

- **前置寻路**：AI 操控 NPC 常规步行前，优先在 \`execute_operations\` 外部调用 \`preview_move_path\`（可与 \`roll_dice\` 同轮调用）核对最速路径、精确 MOVE 消耗、沿途触发物与潜在借机者名单。
- **统一地表区域（无预设）**：无论是开局自带地形还是战中新铺的火焰、冰面、毒雾、法阵、深坑、岩壁，一律使用 \`set_surface_effect\` / \`remove_surface_effect\` 自由声明（\`name\`、\`badge\`、\`cells\`、\`description\`、\`visual.color\`，按需设置 \`passable\`、\`blocksLineOfSight\`、\`extraMoveCost\`、\`hazardLabel\`、\`remainingRounds\`）；其中 \`badge\` 建议填 1～2 字简短角标（如「燃烧」「毒雾」「冰面」「岩壁」）便于棋盘直观显示，洞穴岩壁、浓烟黑幕等遮挡视线/阻挡穿墙跳跃的地表设 \`blocksLineOfSight: true\`；永久地面效果设 \`remainingRounds: null\`，临时效果填正整数轮数。
- **场景物件 vs 活体单位（无预设）**：不进先攻条的静态/法术造物一律使用 \`spawn_prop\` / \`update_prop\` / \`remove_prop\` 直接填全名称、位置、描述与所需开关（\`blocksMovement\`、\`blocksLineOfSight\`、\`pushable\`、\`hp\` 等；连排墙体一次传入多坐标与共用 \`groupId\`）。${formatPropIconCatalogPrompt()}
- **自动倒计时与到期演变**：带 \`remainingRounds\` 的地表与物件由 \`advance_phase\` 自动扣减并在归 0 时清理，返回值会在 \`expiredSurfaces\` / \`expiredProps\` 中附带被清理条目的名称、坐标与原描述摘要；AI 无需手动逐个减轮数，收到到期摘要后按需补充旁白或衔接后续演变（例如燃烧木板到期后在同坐标铺设永久的「焦黑木板」）。
                `.trim(),
            },
        ],
    },
];
