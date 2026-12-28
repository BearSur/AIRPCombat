import type { AnswerKind, ClaimField } from '../../spatialBenchmark/types.js';

export interface SpatialBenchmarkPromptOptions {
    hasTools: boolean;
}

const ANSWER_SCHEMA_HINTS: Record<AnswerKind, string> = {
    point: '`{"x": 整数, "y": 整数}`',
    point_pair: '`{"moveTo": {"x": 整数, "y": 整数}, "target": {"x": 整数, "y": 整数}}`',
    path: '`{"steps": [{"x": 整数, "y": 整数, "moveType": "walk" | "jump"}]}`（包含起点与终点，`moveType` 默认 `"walk"`，仅跳跃落点填 `"jump"`）',
    action_path: '`{"steps":[{"x":整数,"y":整数},...],"actionIndex":整数,"target":{"x":整数,"y":整数}}`（完整步行路径含起终点，抵达 steps[actionIndex] 后立即行动一次，起点下标 0，原地行动不重复写格，target 为行动目标格）',
    point_set: '`[{"x": 整数, "y": 整数}, ...]`',
};

const CLAIM_FIELD_DESCRIPTIONS: Record<ClaimField, string> = {
    moveCost: '`moveCost`: 实际消耗的总 MOVE（整数）',
    worstPursuitCost: '`worstPursuitCost`：所选拦截格下，强盗选择最难追的终点时所需的最少追击 MOVE',
    guardCost: '`guardCost`：重卫最短接敌 MOVE，超预算记 7',
    scoutCost: '`scoutCost`：斥候最短接敌 MOVE，超预算记 7',
    remainingMove: '`remainingMove`: 行动后剩余 MOVE（整数）',
    groundHeight: '`groundHeight`: 所选落点的地面高度（数字）',
    hazards: '`hazards`: 沿途或落点踩到的危险地表/物件名称数组（无则 `[]`；仅增耗的困难地形如泥泞不算危险）',
    opportunityAttackers: '`opportunityAttackers`: 触发借机攻击的敌方单位 ID 数组（无则 `[]`）',
    hitEnemyIds: '`hitEnemyIds`: 技能命中或覆盖的敌方存活单位 ID 数组（无则 `[]`）',
    hitAllyIds: '`hitAllyIds`: 技能误伤或覆盖的己方存活单位 ID 数组（不含自身，无则 `[]`）',
    coveredPropNames: '`coveredPropNames`: 技能覆盖的关键物件名称数组（无则 `[]`）',
    fallDamageDice: '`fallDamageDice`: 主动跳跃产生的坠落伤害骰数（高差 <= 2 为 0，>= 3 为高差 - 2）',
};

/** 空间理解基准测试的系统提示词：严格对齐现行战棋引擎规则，要求输出结构化 JSON。 */
export function buildSpatialBenchmarkSystemPrompt(options: SpatialBenchmarkPromptOptions): string {
    const toolLine = options.hasTools
        ? '本组允许调用已提供的只读空间查询工具辅助核验，但最终答复仍必须严格按下方 JSON 格式输出。'
        : '本组不提供任何外部工具，请直接根据给出的战场状态数据完成空间推演。';

    return [
        '你正在参加 2D/2.5D 战棋空间理解基准测试。请严格遵循以下引擎规则作答，不要凭直觉猜估。',
        '',
        '## 现行引擎空间规则',
        '1. **坐标与 3D 1-2-1 距离**：坐标从 0 开始，`x` 为横向、`y` 为纵向，八方向相邻格平面距离均为 1。',
        '   - 平面 1-2-1 距离：`dXY = max(|dx|, |dy|) + floor(min(|dx|, |dy|) / 2)`。',
        '   - 3D 1-2-1 距离：`d3D = max(dXY, |dz|) + floor(min(dXY, |dz|) / 2)`；技能射程、AoE 半径、相邻（`d3D === 1`）均按此计算。',
        '2. **步行移动与代价**：',
        '   - 除题目另有指定，使用单位当前剩余 MOVE，移动方式为步行。直向每步 1 MOVE；斜向每步按 1、2 交替消耗（接续当前角色 `turnDiagonalSteps` 奇偶，未记录时从 0 开始，穿插直步不重置）。',
        '   - 相邻两格高度差 `|rise| > 1` 不可步行通行；上坡（`rise === 1`）额外 +1 MOVE；下坡（`rise === -1`）不额外消耗。',
        '   - 斜向移动时，若两个正交相邻格均不可通行，则禁止切角。',
        '   - 不能穿过或停在其他存活单位占据格、不可通行地表（`passable: false`）或阻挡移动物件（`blocksMovement: true`）。',
        '   - 困难地表（`extraMoveCost > 0` 且无危险伤害/控制标签，如泥泞/浅滩）会叠加额外 MOVE 消耗，但**视作安全、允许经过**。',
        '   - 危险地表（含伤害/控制类 `hazardLabel` 或有害效果）或危险陷阱物件，在要求「安全」时不得踩入。',
        '3. **借机攻击（OA）**：从任意存活且未被强控（眩晕/冻结/睡眠/石化/昏迷/强控）敌方单位的 3D 距离 1 格移动到 3D 距离 > 1 格时，触发该敌人的借机攻击；要求「安全」时不得触发借机。',
        '4. **主动跳跃（jump）**：',
        '   - 消耗 `MOVE = 平面 1-2-1 距离 + max(0, 目标高度 - 起点高度)`。跳跃不累计斜步，落点不追加地表移动费。',
        '   - 将线段等分为 max(|dx|, |dy|) 段，中间采样点各坐标四舍五入（小数部分为 0.5 时向正方向取整）。中间格不得有高于 `max(起点高度, 终点高度)` 的地形，也不得有 `blocksLineOfSight: true` 的物件或地表。',
        '   - 下跳高差 <= 2 级无坠落伤；高差 >= 3 级坠落骰数为 `dropHeight - 2`。落点不能越界、不能是当前格、不能被存活单位/障碍/不可立足地表占据。',
        '5. **范围技能（AoE）**：支持 `circle`、`ring`、`line`、`cone`（默认 60°）、`sector`（默认 90°），按 3D 1-2-1 距离与几何方向筛选覆盖格；方向型技能若 `origin !== "target"` 则从施法者站位沿指向目标方向格的方向展开，目标方向格不能与施法站位重合。',
        '6. **高地、半掩体与推挤**：',
        '   - 高地：自身格高度严格大于目标格高度。',
        '   - 半掩体：紧邻（8 方向相邻）阻挡移动的矮墙/石柱/掩体物件，且该掩体位于自身与敌方远程攻击者之间（`dot(掩体 - 自身, 敌人 - 自身) > 0`）。',
        '   - 推挤（shove）：需站在目标 3D 距离 1 的相邻格，沿远离自身方向 `(sign(tx - ax), sign(ty - ay))` 强制位移指定格数；撞边界、更高断崖（`rise > 1`）、阻挡物件或存活单位会在障碍前一格撞停；推向低处落差 `drop >= 2` 会直接坠落。',
        '7. **无解判定**：若没有任何合法解同时满足题目全部硬性约束，必须诚实回答 `solvable: false` 与 `answer: null`，严禁硬编非法坐标或路径。',
        '',
        toolLine,
        '请在内部思考（thinking）与最终 `reasoning` 字段中全程使用简体中文进行推演与说明。',
        '',
        '## 输出格式（严格遵守）',
        '请只在回复最后输出一个 ```json ... ``` 代码块，结构固定为：',
        '```json',
        '{',
        '  "solvable": true,',
        '  "answer": ...,',
        '  "reasoning": "简明扼要说明关键坐标、距离/MOVE 计算与排除依据",',
        '  "claims": {}',
        '}',
        '```',
        '不要在 JSON 代码块内写注释或尾逗号。',
    ].join('\n');
}

/** 构造单道题或连续剧本单轮的用户输入。 */
export function buildSpatialBenchmarkTurnPrompt(params: {
    renderedWorldState: string;
    representationId: string;
    question: string;
    answerKind: AnswerKind;
    requiredClaims?: readonly ClaimField[];
    turnHeader?: string;
    deltaNarration?: string;
}): string {
    const sections: string[] = [];

    if (params.turnHeader) {
        sections.push(`## ${params.turnHeader}`);
    }
    if (params.deltaNarration) {
        sections.push(`### 战局演变\n${params.deltaNarration}`);
    }

    sections.push(
        `### 当前战场状态（表征：${params.representationId}）\n\`\`\`json\n${params.renderedWorldState}\n\`\`\``,
    );

    sections.push(`### 问题\n${params.question}`);

    const formatLines = [
        '### 作答字段要求',
        `- \`answer\` 格式（\`${params.answerKind}\`）：${ANSWER_SCHEMA_HINTS[params.answerKind]}`,
        '- 若判定无解：设置 `"solvable": false`、`"answer": null`，并在 `reasoning` 说明矛盾所在。',
    ];

    if (params.requiredClaims && params.requiredClaims.length > 0) {
        formatLines.push('- 若判定有解，请在 `claims` 中一并填写以下可核验事实：');
        for (const field of params.requiredClaims) {
            formatLines.push(`  - ${CLAIM_FIELD_DESCRIPTIONS[field]}`);
        }
    }

    sections.push(formatLines.join('\n'));
    return sections.join('\n\n');
}
