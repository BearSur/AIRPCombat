# AIRPCombat 战斗 HUD 原型

独立的 React、TypeScript、Vite、Tailwind CSS 和 Zustand 前端。页面用本地演示数据展示先攻条、队伍资源与战斗面板。

```sh
cd legacy/ui-prototype
npm ci
npm run dev
```

打开 Vite 输出的本地地址。使用 `npm run build` 检查类型并生成 `dist/`，使用 `npm run preview` 预览构建产物。

- 点击「技能」「物品」「装备」「状态」换页。页签支持方向键、Home 和 End。
- 点击条目查看说明，点击左侧队友切换角色，点击大肖像查看资源。按 Escape 可以关闭详情。
- 点击「结束回合」切换当前行动者，遍历先攻顺序后进入下一轮。页面刷新时恢复演示初始值。

角色肖像图集由内置 ImageGen 生成。提示词指定一张四列两行、无边框的原创暗黑奇幻头像图集，包含剑士、游侠、白发术士、金冠精灵、血裔斥候、精灵刺客、兜帽术士和红发骑士，使用明暗对比强烈的写实油画风格。
