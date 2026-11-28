# 地形高度标注工具（人工笔刷 + AI 辅助 CLI）

本目录提供两套互补的地图高度编辑方式，均直接读写项目清单 `apps/battle-ui/assets/maps/maps.json` 并自动同步酒馆产物：

1. **可视化地形刷（适合人工微调）**：双击 `打开地形刷.command` 或运行 `node tools/terrain-brush/server.mjs`，在浏览器 `http://127.0.0.1:4177` 涂刷保存。
2. **AI 地形标注 CLI（适合 AI 读图批量适配新地图）**：使用 `ai-terrain.mjs`，三步完成「生成坐标网格 → 编写字符矩阵 → 视觉核对并写入」。

---

## AI 快速适配一张新地图的标准流程

### 1. 查看现有地图或生成带坐标的读图网格

```sh
# 列出当前所有地图与高度统计
node tools/terrain-brush/ai-terrain.mjs list

# 为已登记地图生成带坐标编号的网格图（行数 >= 30 自动切分上下半张）
node tools/terrain-brush/ai-terrain.mjs grid valley

# 尚未登记的新图也可直接生成网格图
node tools/terrain-brush/ai-terrain.mjs grid ruins --image path/to/ruins.webp --width 24 --height 32
```

输出 PNG 默认放在 `/tmp/airpcombat-terrain/<mapId>/`，AI 直接读取切片图片即可逐格识别道路、坡道、高台与悬崖。

### 2. 用 ASCII 矩阵编写高度草稿并生成视觉核对图

创建文本文件（例如 `/tmp/valley.grid`），空行与 `#` 注释自动忽略：
- **紧凑字符模式**（每格 1 字符，无需空格）：
  - `.` 或 `0` = 高度 `0`（谷底/平地）
  - `1` ~ `9` = 高度 `+1` ~ `+9`
  - `a` ~ `i` = 高度 `-1` ~ `-9`（`a = -1`，`b = -2` …）
- **数值模式**（若行内含空格，则按空格拆分任意整数或小数，如 `. -1.5 0 2.5`）。

```sh
# 也可以先导出已有地图的高度矩阵作为底稿修改
node tools/terrain-brush/ai-terrain.mjs dump valley --out /tmp/valley.grid

# 把草稿高度叠加回原画，输出带崖线高亮的核对图（红边 = 不可通行陡崖 |dz|>1，黄边 = 可攀爬缓阶 |dz|=1）
node tools/terrain-brush/ai-terrain.mjs preview valley --grid /tmp/valley.grid
```

### 3. 核对无误后写入 `maps.json` 并自动重编酒馆包

```sh
# 更新已有地图高度（可选更新 --title / --description）
node tools/terrain-brush/ai-terrain.mjs apply valley /tmp/valley.grid

# 或直接登记一张新地图（自动复制图片到 apps/battle-ui/assets/maps/ 并探测宽高比）
node tools/terrain-brush/ai-terrain.mjs apply ruins /tmp/ruins.grid \
  --create --image path/to/ruins.webp --width 24 --height 32 --title "古代遗迹" --description "带断壁残垣的高低差废墟。"
```
