# 秋林伏击 · 前端战斗原型

从仓库根目录运行 `npm ci`，再运行 `npm run web`，打开终端显示的本地地址。运行 `npm run build -w @airpcombat/web` 可在 `apps/web/dist` 生成静态页面。演示数据、移动规则与回合状态均在浏览器内。

## 交互验收

每项可从右上角「重置演示」开始。巡林客起始于第 13 列、第 22 行，移动力满 8 格。行列从左上角开始，以 1 为起点。蓝边是我方，红边是敌方；巡林客可以移动，其余棋子供查看并阻挡移动。上下左右每走一格消耗 1 点。

| 初始状态 | 操作 | 预期结果 |
| --- | --- | --- |
| 刚重置 | 点击地图上的巡林客，悬停正上方 3 格（第 13 列、第 19 行） | 可达格染蓝。鼠标下的格子显示路线和消耗 3；点击后头像进入该格，外环亮 5 格并重算可达范围。 |
| 刚重置 | 选中巡林客，点击起点正右一格的斜纹障碍，再点击正右两格（第 15 列、第 22 行） | 点障碍时位置与移动力不变；去障碍后的格子要绕行 4 步，点击后蓝环剩 4 格。 |
| 完成上一步，剩 4 格 | 移动到第 16 列、第 25 行，然后再次点击巡林客 | 外环全部变暗，可达高亮消失，提示移动力用尽。 |
| 已移动或正在显示可达范围 | 点击圆环中心「跳过回合」 | 当前位置保留，外环亮满 8 格，范围清除。再次点巡林客可继续移动。 |
| 显示可达范围 | 点击未染蓝的空格，或点击敌方头像 | 点击空格无移动反馈；点敌人可查看其状态，不能移动。点顶部头像可定位相应棋子。 |
| 任意地图位置 | 滚轮缩放，按住鼠标中键拖动 | 以指针为缩放锚点，场景等比缩放；固定 HUD 不跟随，露出的地图外区域为纯黑。 |
| 触屏，巡林客的可达范围已打开 | 从蓝格内单指拖动并松手，再双指捏合并先后松手，最后轻点一个蓝格 | 单指只平移。双指以两指中心为锚点缩放，也可平移。松手不扣移动力，最后的轻点才确认移动。 |
| 任意回合 | 切换「物品 / 效果 / 状态」，点击条目两次 | 首次选中并展开说明，再点收起。数量、属性和地图状态保持原值。 |
| 改过位置、镜头或面板 | 点击「重置演示」 | 巡林客回到起点，镜头恢复初始位置和倍率，8 格回满，清除高亮并切回「物品」。 |

## 实现入口

- `src/battle.ts` 保存固定场景和四向最短路径。路径输出包含目的地，消耗等于路径长度。
- `src/useBoardCamera.ts` 处理鼠标与多点触摸。镜头只改变地图坐标与屏幕坐标的映射。
- `src/main.tsx` 保存原型场景状态，`src/BattleHud.tsx` 渲染行动顺序、角色面板与圆环。
- 运行 `npm run test -w @airpcombat/web` 可验证三步移动、绕行、占位、预算与边界。

## 素材

秋林地图采用用户提供的图一，保留图内署名。角色头像由内置 ImageGen 生成，缩放后的四格图为 `src/assets/portraits.jpg`。

<details>
<summary>头像生成提示词</summary>

> Use case: stylized-concept. A square contact sheet for an original dark fantasy tabletop game, with exactly four tightly composed head portraits, one in the center of each equal quadrant (2x2, edge-to-edge clean panels and straight orthogonal splits, no gutters). Top left: an adult auburn-haired human woman ranger with a forest green hood, composed gaze. Top right: an adult bearded human shield bearer with dark hair and worn steel armor. Bottom left: an olive-green goblin skirmisher with long ears and weathered leathers. Bottom right: a slate-grey goblin raider with long ears and a rough red scarf. Give each face a clear silhouette, distinct colors, and keep every face within the middle 65 percent of its quadrant so it reads in a tiny circular crop. Painterly fantasy character portraits, strong warm lantern rim light, smoky near-black backdrops, expressive faces, rich earth tones. No typography, numbers, decor, outlines, interfaces or logos.

</details>
