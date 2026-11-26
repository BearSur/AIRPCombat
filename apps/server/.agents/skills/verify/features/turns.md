# 回合推进与战斗结束

- **自动回合。** 用内置示例开战，点击 **结束回合**。守卫自动行动。双方仍存活时，页面应停在第二轮伊芙的行动阶段。用日志中的阶段和当前单位 ID 复查顺序。
- **终局。** 一方全员倒下时，页面应显示 **战斗结束** 和原因，并提供新的开战入口。核对 `session_end.battle.phase` 为 `finished`。
- **离线回归。** 构建后运行 `node --test apps/server/dist/Agent/operationScheduling.test.js`，核对连续 NPC 回合、玩家输入边界和倒下角色跳过。
