# 战斗地图浏览器与 AI CLI

> 适配版本：`v0.3.1`

双击同目录的 `打开地形刷.command`，或在项目根目录运行 `node tools/terrain-brush/server.mjs`，打开 http://127.0.0.1:4177 。服务只读。选图后可独立开关底图、网格、高度、地表与物件，拖动平移、滚轮缩放、点击适配窗口。原点在左上，悬停查看坐标，点击或使用方向键选格。详情显示该格的初始高度和所有地表、物件配置。

## CLI 查询

以下命令从项目根目录运行，需要项目依赖与 Node 22.19 或更高版本。生成 PNG 还需要 macOS 和 Swift。

```sh
cli=tools/terrain-brush/ai-terrain.mjs
node "$cli" list
node "$cli" inspect torchlit-goblin-warrens      # 整张地图的 JSON
node "$cli" inspect torchlit-goblin-warrens 4 5  # 单格高度、覆盖地表、物件
node "$cli" validate                     # 校验所有地图
node "$cli" grid valley                  # 编号网格 PNG
node "$cli" dump valley --out /tmp/valley.grid
```

## 制作地图

1. 为新图生成坐标底稿。例如 `node "$cli" grid ruins --image /tmp/ruins.png --width 24 --height 32`。高度矩阵每行对应一个 y，每列对应一个 x。紧凑模式允许 `.` 或 `0` 表示平地，`1–9` 为正高度，`a–i` 为 −1 到 −9。空格分隔模式支持小数及负数，两个模式都支持空行与行尾 `#` 注释。
2. 编写 JSON 图层草稿，例如将下面的内容保存为 `/tmp/ruins.layers.json`。同一格可有多个地表与物件。`surfaces` 和 `props` 分别整体替换对应数组。省略一个字段会保留已有图层，显式传入空数组会清空该图层。编辑已有地图时，可先用 `inspect` 导出原配置。
3. 预览后执行 `apply`。PNG 上的 S1、P1 等标记对应终端图例。红边表示相邻格高差大于 1，黄边表示非零且不大于 1。地图通行还受地表、物件及实际战局影响。

```json
{
  "surfaces": [{
    "name": "浅水", "description": "涉水行进", "visual": {"color": "#4295ce", "opacity": 0.45},
    "cells": [{"x": 2, "y": 3}, {"x": 3, "y": 3}], "extraMoveCost": 1
  }],
  "props": [{
    "name": "木箱", "gridPosition": {"x": 2, "y": 3}, "visual": {"iconKey": "crate"},
    "blocksMovement": true, "pushable": true, "hp": {"current": 5, "max": 5}
  }]
}
```

```sh
node "$cli" preview ruins --image /tmp/ruins.png --width 24 --height 32 \
  --grid /tmp/ruins.grid --layers /tmp/ruins.layers.json
node "$cli" apply ruins /tmp/ruins.grid --layers /tmp/ruins.layers.json \
  --create --image /tmp/ruins.png --width 24 --height 32 --title 古代遗迹
```

已有地图可单独改高度或图层。下面每条命令均可独立运行。

```sh
node "$cli" validate ruins --layers /tmp/ruins.layers.json
node "$cli" preview ruins --layers /tmp/ruins.layers.json
node "$cli" apply ruins --layers /tmp/ruins.layers.json
node "$cli" apply ruins /tmp/ruins.grid
```

`grid` 和 `preview` 的 PNG 默认在 `/tmp/airpcombat-terrain/<mapId>/`，可加 `--out <目录>`、`--slices <份数>`。写入前使用战斗引擎的地图字段校验，检查坐标边界、耐久上限及重复地图 ID。每次成功保存后默认重建酒馆产物，加 `--no-rebuild` 可跳过。CLI 写入时独占 `maps.json.lock`；若进程被强制终止，确认没有写入进程后可移除遗留锁。重建失败时地图已保存，可重新运行 `node apps/sillytavern/build.mjs`。
