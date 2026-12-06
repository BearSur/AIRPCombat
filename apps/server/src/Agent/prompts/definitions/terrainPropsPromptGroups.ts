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
- **基础元素反应与环境联动**（覆盖地表区域、角色状态与物品泼洒；以下仅为直觉示例，其他元素与材质按常识自由推演，不局限于列表）：火 + 油/易燃物 = 剧烈爆燃并扩大燃烧范围；火 + 草木/木障 = 引燃持续灼烧、烧尽留焦土；雷电 + 水面/潮湿 = 感电传导（波及连通水面或对潮湿目标额外增伤/麻痹）；寒冰 + 水面/潮湿 = 结冰滑倒或更易冻结；火 + 冰/水 = 消融化水或升腾**蒸汽**形成重度遮蔽；强风 + 火/毒雾 = 助燃扩散或吹散烟雾；废墟/藤蔓 = 困难地表（可设 \`extraMoveCost: 1\`）。所有地表效果均按其 \`description\`、\`hiddenRules\` 与剧情常识自由结算，不受固定题材预设限制。
- **范围技能与环境联动**：玩家指令或 \`query_area_targets\` 附带范围内的场景物件与地表区域时，除结算命中的存活单位外，应一并按规则结算范围内物件的耐久损伤/引爆/破坏、触发其 \`hiddenRules\` 中的隐藏联动，以及对应地表的元素演变。
- **场景物件破坏、充能与触发节拍**：无特殊防护的死物通常低 AC 或近战必中；物件 HP 归 0 时调用 \`remove_prop\` 移除并结算爆炸/坍塌/孵化等连锁效果。推挤可推动物件（\`pushable: true\`）与物件交互的动作消耗见回合流程基础动作。严格区分四类时机：即时触发（交互/受击/踏入当时）、受影响单位 \`turn_start\` 持续结算、轮末环境拍（周期喷发、自动弩塔或延迟到期爆发）以及两段式充能-释放（装填/蓄能后用 \`update_prop\` 更新状态，待释放时机结算并清零）。
- **召唤怪物优先与随机检定**：凡可活化或释放生物的物件（如宝箱怪、稻草人伪装、活体铠甲、蜂巢蜂群、史莱姆玻璃缸、石棺尸鬼、蜘蛛卵囊、囚笼猛兽等），触发时优先配合 \`spawn_unit\` / \`forge_blueprints\` 召唤独立活体单位入场（未触发前保持普通物件，不提前进先攻条）。存在多种结果或潜伏真假可能时，在约定触发时机调用 \`roll_dice\` 按区间判定；真假伪装型首次判定落锤后立即用 \`update_prop\` 写死真相，不再反复变动。
- **动态数值平衡（统一锚定 \`balanceScale\`）**：无论结算地图已有物件的语义档位词，还是战中通过 \`spawn_prop\` / \`set_surface_effect\` 动态生成新物件、地表与环境效果时，耐久、伤害、豁免 DC 与召唤怪战力均**统一参考 \`get_world_state.balanceScale\`**（\`baseHp\` / \`expectedDamage\` / \`baseDC\`；仅在未提供 \`balanceScale\` 时回退参考场上主力中位数）：
  - 伤害档位：轻度/持续骚扰 ≈ \`0.3～0.5 × expectedDamage\`，常规爆发 ≈ \`0.8～1.2 × expectedDamage\`，重度/高代价重械或坠物 ≈ \`1.5～2.0 × expectedDamage\`；
  - 检定档位：低 DC = \`baseDC - 2\`，标准 DC = \`baseDC\`，高 DC = \`baseDC + 2\`；
  - 物件耐久与召唤怪：脆弱 ≈ \`0.15～0.25 × baseHp\`（通常 1 击破），常规 ≈ \`0.4～0.6 × baseHp\`，坚固 ≈ \`1.0～1.5 × baseHp\`；骚扰级召唤怪 ≈ \`0.3～0.5 × baseHp\`，主力级召唤怪 ≈ \`0.8～1.1 × baseHp\`。
- **战局边界（不发永久新道具、不跨场景传送）**：场景物件交互仅产生本场战斗内的即时效果（临时 Buff、少量恢复、临场动作打击/引燃、机关联动或本图既定撤离），**不得向玩家背包/装备栏发放新的永久物品或武器**（火把、石块、铁钎等仅作为当次交互动作或短时 Buff 结算），也**不得将角色传送至地图外的其他遗迹或新场景**。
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
- **场景物件 vs 活体单位（无预设）**：不进先攻条的静态/法术造物一律用 \`spawn_prop\` / \`update_prop\` / \`remove_prop\` 声明；物件尽量只占 1 格（大型景观或水池仅对关键交互口放 1 个或少量单格物件，连排结构可用共用 \`groupId\`）。${formatPropIconCatalogPrompt()}
- **前端简述 vs 后台 \`hiddenRules\`（防前端膨胀与防剧透）**：玩家界面会直接显示 \`description\`、\`effect\` 与 \`specialRules\`。创建或更新物件/地表时，**公开字段务必简短克制**——\`description\` 仅用 1～2 句写明可见外观与直觉交互，明面可见的**精确射程、影响范围与交互格距**（按 1-2-1 格距）简明写出，避免长篇大论导致前端气泡卡片膨胀；完整机制细则、充能/释放时机、暗骰触发区间表、魔物伪装真相（如稻草人怪、宝箱怪）等统一写入仅裁判可见的 **\`hiddenRules\`**（前端 UI、玩家助手与独立敌人 AI 均不可见）。真相在场上揭穿后，再用 \`update_prop\` 更新公开描述或移除物件并召唤单位。
- **自动倒计时与到期演变**：带 \`remainingRounds\` 的地表与物件由 \`advance_phase\` 自动扣减并在归 0 时清理，返回值会在 \`expiredSurfaces\` / \`expiredProps\` 中附带被清理条目的名称、坐标、原描述与 \`hiddenRules\` 摘要；AI 无需手动逐个减轮数，收到到期摘要后按需补充旁白或衔接后续演变（例如燃烧木板到期化为「焦黑木板」，或受损蒸馏塔到期触发隐藏爆炸）。
                `.trim(),
            },
        ],
    },
];
