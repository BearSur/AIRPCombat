# AIRPCombat · EQS 离线原型

从仓库根目录运行。下列命令都在本地求解，无需模型或密钥。首次尝试建议看 P01 的快路和避险路，然后看 T01 的卡位。

```sh
npm run spatial -- eqs
npm run spatial -- eqs --case T01 --brief
npm run spatial -- eqs --check
```

| 场景 | 看什么 | 实际结果 |
|---|---|---|
| P01 绕火 | 同一终点的风险与代价 | 穿火耗 5 MOVE，安全绕行耗 9 MOVE。检查题目时按安全要求选后者 |
| T01 酒馆 | 环境摘要与假设站位 | 摘要识别 (4,7) 为疑似窄口。搜索 39 个站位，4 个能阻止刺客在 5 MOVE 内步行贴近露娜，最省的 (4,8) 只耗 1 MOVE |
| A07 扇形 | 移动与瞄准必须配对 | 75 个站位中只找到一组合法搭配。走到 (24,39)，朝 (26,40) 释放，覆盖两只鸟并避开友军和副冷凝罐 |
| P11 续步 | 为什么到不了 | 已用一次斜步，最省需要 5 MOVE，当前只剩 4 |

## 先用预设，再改具体条件

`eqs_tactic` 把常见意图展开成普通 `eqs_search` 查询。复制结果里的 `query` 就可以增删条件。预设只作安全步行的空间估算。模型自己决定是否执行。

```sh
npm run spatial -- eqs --case T01 --tactic '{"unitId":"tank_1","intent":{"kind":"guard","enemyId":"assassin_1","protectId":"healer_1","budget":5,"range":1}}'
npm run spatial -- eqs --case T01 --query '{"unitId":"tank_1","approach":{"enemyId":"assassin_1","targetId":"healer_1","budget":5,"range":1},"orderBy":["delay","move"],"limit":3}'
npm run spatial -- eqs --case P01 --query '{"unitId":"hero_1","destinations":[{"x":6,"y":4}],"risk":"compare"}'
npm run spatial -- eqs --case A07 --query '{"unitId":"hero_1","area":{"shape":"sector","range":3,"radius":3,"angleDegrees":90,"include":["bird_a","bird_b"],"excludeProps":["副冷凝罐"],"avoidAllies":true}}'
```

| 预设 | 意图参数 | 展开语义 |
|---|---|---|
| close | targetId、within | 找进入指定距离的省步站位 |
| retreat | enemyId、atLeast | 达到最小安全间隔，优先离得最远，再省步 |
| kite | enemyId、budget、range、myRange | 自己够得到对方，对方按给定步行预算和射程够不到自己 |
| guard | enemyId、budget、range、protectId | 同样检查对方能否接近被保护者，要求预算内无法接近 |
| blast | targetId、range、radius | 移动后圆形覆盖目标，不碰自己或友军，先多覆盖敌人再省步 |

## 组合查询

[参数契约](../../Agent/prompts/eqs.ts)与[题面翻译样例](examples.ts)给出完整字段。默认在自身本轮剩余 MOVE 内安全步行，可原地。未指定战术偏好时按 MOVE 从小到大展示。

- **找点与路径。** `destinations` 是终点白名单，`avoidSteps` 禁止踏入，`minHeight` 限制高度。`distances` 中各条同时生效，`to` 用单位 ID 或格子，`min/max` 含边界。默认 3D 1-2-1，可选平面和最低高差。`movement` 支持原地、步行或步行加至多一次无伤跳跃。`maxMove` 只能收紧当前预算。
- **安全。** `safe` 避开已知危险和所有潜在借机，纯加费泥地可走。`fast` 允许两种风险。`avoidTerrain` 允许借机。`compare` 分别算最快和安全路线。各策略各终点保留一条最低代价路线，输出路径、消耗、剩余 MOVE、斜步进度、危险与借机来源。跳跃仅核验空间条件，不检查附赠动作。
- **范围。** `area` 支持 circle、ring、line、cone、sector、aura。默认先找可达站位，需原地时显式使用 `movement=stay`。圆环选中心，方向技能从自身展开，光环以自身为中心。分别检查射程、覆盖单位 ID、物件名和禁区，`aimAt` 可固定方向或中心。只算直接覆盖。`directionBox` 只供明确以两轴偏移限定方向格的题面。
- **卡位。** `approach` 先算原局面，再逐个假设站位，腾空旧格。假定对手新回合从零斜步开始，只按给定预算步行，不躲地表。`moveCost` 和 `avoidingActorCost` 分别允许所有借机、只避开行动者的借机，空值表示给定预算内没有路线。`require` 可指定 `blocked` 或 `forcesMyOA`。后者要求确有普通路线且不能绕开此人，实际是否发动或命中另判。
- **推挤。** `shove` 假定相邻推人成功，返回施力者站位、被推者、起落位置、累积坠落高度、碰撞和经过的危险。可限制落点、危险、最小累计落差、与被推者敌人的最小距离。没有滚石碾压或连锁伤害。推移逻辑沿用离线判题器。
- **精简。** 每次查询最多选择 area、approach、shove 中的一项。先验整组硬条件，按 `orderBy` 顺序比较，最后比较 MOVE。保留第一名，比较风险时优先补一条安全路线，随后补具有不同影响对象、风险或后果的方案，再补不同站位。默认最多 4 条，`limit` 上限 12。不会自动给伤害、安全和移动力定兑换比例。

`feasible` 是本次保留路线与瞄准等条件下的可行组合数。`omitted` 是精简时未展示的数量。输出不是全路径枚举。`noneWithinConstraints` 只说明当前条件内没有找到合法选择。单一目标步行失败时，`routeIssue` 最多多查 6 MOVE，在总上限内报告差额或不符合风险要求的近路。步行预算上限 32，含跳跃上限 12；超限抛错，不返回无解。算法适用当前已知地图与可计算的空间规则。未模拟未知技能、未来状态到期、行动中断或多步对抗。

## 环境感知与对照实验

`eqs_brief` 从每次查询前的战场生成快照。保留存活单位、位置、高度、近邻、物件和地表样本。在单位周围四格内寻找两侧受阻的疑似窄口及至少两级的正交落差，各展示至多六处。可用 `get_map_region` 复核。地形线索不保证实际可达或构成唯一通道。连续题按脚本更新。阵营视图隐藏对方精确资源及隐藏规则。摘要未包含完整高度、角色卡或所有地表坐标，不适用于替代正式战斗上下文。

`eqs --check` 真正执行 47 个独立题和 9 个连续回合的查询。每个样例由人依据题面提供条件，判题器在搜索完成后检查首选是否最优、备选是否满足硬约束、无解与事实。求解与判题共用部分几何和寻路实现，可用反例测试交叉核查。其他 46 题没有配置自动翻译，仍可用 `--case` 和 `--query` 试查。连续题短号示例为 `C01_T3`。`dry-run` 使用标准答案，仅检查实验流程。

四组均可用以下命令离线演练。`--suite eqs` 固定选取有样例的 47 道独立题，模型只会收到原题与所选工具，不会收到样例参数。连续回合另测完整剧本，避免跳过中间状态。

```sh
npm run spatial -- dry-run --suite eqs --repr compact_world_state --assist none
npm run spatial -- dry-run --suite eqs --repr compact_world_state --assist engine_tools
npm run spatial -- dry-run --suite eqs --repr compact_world_state --assist eqs
npm run spatial -- dry-run --suite eqs --repr eqs_brief --assist eqs
npm run spatial -- eqs-compare --base <基线报告目录> --variant <实验报告目录>
```

获得授权后再将 `dry-run` 换成会调用 API 的 `run`，明确使用相同模型、思考档位、超时、并发和题库版本。比较第二与第三组看搜索工具的增量影响，第三与第四组看改用摘要的影响。建议同时记录未使用工具的题、超时、退步题和工具调用总数。

`eqs-compare` 核对题目集合、标准解说明与运行配置，用全部题统计通过和退步，仅对双方都有有效用量且无请求失败的真实调用配对汇总。推理量属于输出的一部分，请勿重复相加。P95 按每题模型请求累计耗时统计，不含完整游戏交互。模拟运行不报告用量收益。

## 工程边界

查询实现位于 [search.ts](search.ts)、[effects.ts](effects.ts) 和 [selection.ts](selection.ts)。[presets.ts](presets.ts) 只展开条件。[perception.ts](perception.ts) 从当前世界生成观察信息。注册仅在 Benchmark 工具组和表征入口生效，默认仍为无工具及原有地图。没有改动正式战斗、扣费或移动执行。未来接入时仍需确保选中路线与实际执行一致。

若历史基线还包含其他题，可在比较命令末尾显式加 `--subset`，以实验组题号为准。基线缺题、重复题、标准解说明或主要运行配置不一致时拒绝比较。工具列出战场字节数不同的题目；即使字节数相等，仍需另行核对提示词、题面和运行负载，历史比较仅作描述。
