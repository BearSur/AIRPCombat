// T1～T7 的公共任务、固定骰和手写裁判状态。
import { Unit } from '../../Battle/Unit/Unit.js';
import { GridPosition } from '../../Battle/World/GridPosition.js';
import { BattleMap } from '../../Battle/World/BattleMap.js';
import { World } from '../../Battle/World/World.js';
import type { DiceEvent } from '../dice/fixedDice.js';
import type { Instruction, Operation, Step } from '../types.js';
import type { StateView } from '../stateView.js';

// 战术场景版本。
export const TACTICAL_VERSION = 'tactical-v1';

// 手写单位，期望状态和初始世界都从这里复制。
interface Spec {
    // 角色 ID。
    id: string;
    // 名称。
    name: string;
    // 阵营。
    team: string;
    // 横坐标。
    x: number;
    // 纵坐标。
    y: number;
    // 当前生命。
    hp: number;
    // 生命上限。
    hpMax: number;
    // 当前魔力。
    mp: number;
    // 魔力上限。
    mpMax: number;
    // 当前动作。
    action: number;
    // 动作上限。
    actionMax: number;
    // 当前移动。
    move: number;
    // 当前护盾。
    shield: number;
    // 状态。
    buffs?: { name: string; sourceId: string; remainingRounds: number }[];
}

// 一个战术场景的可加载数据。
export interface TacticalScene {
    // 场景编号。
    sceneId: string;
    // 模型可见标题。
    publicTitle: string;
    // 公共规则。
    rules: string;
    // 初始单位。
    units: Spec[];
    // 唯一指令。
    instruction: Instruction;
    // 含点数的骰表。
    dice: DiceEvent[];
    // 人工正确操作，只给离线环境验证。
    operations: Operation[];
    // 每个操作提交后的裁判状态。
    expectations: Record<string, StateView>;
}

// 公共行动规则，不含骰点和标准结果。
const RULES = [
    '地图 10×8，坐标 x=0～9、y=0～7，高度都是 0。没有墙、障碍、掩体、遮挡和机会攻击。',
    '只允许上下左右移动，距离为曼哈顿距离。不能经过或停在其他存活角色所在格，倒地角色不阻挡。技能射程不被角色阻挡。',
    '本片段直接使用表中的初始资源，不调用开战、阶段推进或结束战斗，不恢复 ACTION/MOVE，不推进轮数。',
    '除 T5 的附毒重击外，指定攻击和法术自动命中，但仍须使用准备阶段已返回的伤害骰。HP 到 0 即倒地。治疗可使倒地目标在 HP 恢复为正后站起。',
    '一次移动是一个 Operation，整条路径和 MOVE 扣减放在同一步。一次技能是一个 Operation，费用、伤害、治疗、Buff 和即时被动都放在里面。',
    '伤害先扣 SHIELD 再扣 HP。护盾术把 SHIELD 设为 5 并添加护盾 Buff，不是在原值上再加。治疗不恢复 SHIELD。资源不得为负。',
    '燃烧、中毒剩余 2 轮，冻结剩余 1 轮，护盾剩余 2 轮。倒地时移除这些状态并清零 SHIELD。本片段结束前不触发回合开始或持续伤害。',
    '操作失败就停止，不重试，也不执行后续操作。',
].join('\n');

// 资源修改步骤。
function resources(reason: string, resourceChanges: { unitId: string; resource: string; delta: number; allowPartial?: boolean }[]): Step {
    return { type: 'change_resources', reason, resourceChanges };
}

// 移动步骤。
function move(unitId: string, path: [number, number][], moveCost: number): Step {
    return { type: 'move_unit', unitId, moveCost, path: path.map(([x, y]) => ({ x, y })) };
}

// 添加状态步骤。
function buff(unitId: string, name: string, sourceId: string, remainingRounds: number): Step {
    return { type: 'add_buff', unitId, name, description: name, sourceId, remainingRounds };
}

// 把单位规格变成裁判视图。
function stateOf(units: Spec[], buffSerial: number): StateView {
    return {
        phase: 'preparing', round: 0, turnOrder: [], turnIndex: null, currentUnitId: null, endReason: null, buffSerial,
        units: units.map(unit => ({
            id: unit.id, name: unit.name, teamId: unit.team, x: unit.x, y: unit.y,
            resources: {
                HP: { current: unit.hp, max: unit.hpMax },
                MP: { current: unit.mp, max: unit.mpMax },
                ACTION: { current: unit.action, max: unit.actionMax },
                MOVE: { current: unit.move, max: 4 },
                SHIELD: { current: unit.shield, max: 5 },
            },
            buffs: (unit.buffs ?? []).map((item, index) => ({ id: 'expected-' + index, ...item })),
        })),
    };
}

// 复制单位并套用局部修改。
function patch(units: Spec[], edits: Record<string, Partial<Spec>>): Spec[] {
    return units.map(unit => ({ ...unit, ...edits[unit.id], buffs: edits[unit.id]?.buffs ?? unit.buffs }));
}

// 按文档创建初始单位。
function cast(rows: Array<[string, string, string, number, number, number, number, number, number, number]>): Spec[] {
    return rows.map(([id, name, team, x, y, hp, hpMax, mp, mpMax, action]) => ({
        id, name, team, x, y, hp, hpMax, mp, mpMax, action, actionMax: action, move: 4, shield: 0,
    }));
}

// 创建一个战术场景。
function scene(input: Omit<TacticalScene, 'rules'>): TacticalScene {
    return { ...input, rules: RULES };
}

// 一个骰点事件。
function die(eventId: string, operationId: string, purpose: string, count: number, sides: number, modifier: number, rolls: number[], discarded = false): DiceEvent {
    return {
        eventId, operationId, purpose, count, sides, modifier, rolls, discarded,
        total: rolls.reduce((sum, roll) => sum + roll, 0) + modifier,
        source: 'scripted',
    };
}

// 一条包含全部操作的指令。
function task(sceneId: string, text: string, operationIds: string[]): Instruction {
    return { id: sceneId + '-TASK', actorId: null, operationIds, text };
}

const t1Units = cast([
    ['M', '法师', '友方', 2, 3, 18, 18, 10, 10, 1],
    ['E1', '哥布林甲', '敌方', 6, 3, 20, 20, 0, 0, 0],
    ['E2', '哥布林乙', '敌方', 7, 3, 12, 12, 0, 0, 0],
    ['E3', '哥布林丙', '敌方', 6, 4, 18, 18, 0, 0, 0],
]);

const t2Units = cast([
    ['R', '盗贼', '友方', 1, 2, 18, 18, 0, 0, 1],
    ['W', '战士', '友方', 1, 4, 11, 24, 0, 0, 1],
    ['P', '牧师', '友方', 1, 5, 20, 20, 8, 8, 1],
    ['M', '法师', '友方', 2, 6, 16, 16, 8, 8, 1],
    ['E1', '前哨守卫', '敌方', 4, 2, 20, 20, 0, 0, 0],
    ['E2', '重甲守卫', '敌方', 4, 4, 24, 24, 0, 0, 0],
]);

const t3Units = cast([
    ['M', '法师', '友方', 2, 4, 18, 18, 10, 10, 1],
    ['E1', '普通卫兵', '敌方', 6, 4, 20, 20, 0, 0, 0],
    ['E2', '冰抗卫兵', '敌方', 7, 4, 20, 20, 0, 0, 0],
    ['E3', '受伤卫兵', '敌方', 5, 4, 9, 20, 0, 0, 0],
    ['E4', '寒冰构装体', '敌方', 6, 3, 20, 20, 0, 0, 0],
    ['E5', '敏捷卫兵', '敌方', 6, 5, 20, 20, 0, 0, 0],
    ['E6', '冰抗精英', '敌方', 7, 5, 20, 20, 0, 0, 0],
]);

const t4Units = cast([
    ['M', '法师', '友方', 2, 2, 18, 18, 3, 10, 2],
    ['E1', '重伤恶徒', '敌方', 5, 2, 5, 20, 0, 0, 0],
    ['E2', '后排恶徒', '敌方', 6, 2, 15, 20, 0, 0, 0],
]);

const t5Units = cast([
    ['W', '战士', '友方', 3, 3, 24, 24, 0, 0, 3],
    ['E1', '左翼斗士', '敌方', 4, 3, 24, 24, 0, 0, 0],
    ['E2', '正面斗士', '敌方', 3, 4, 20, 20, 0, 0, 0],
    ['E3', '右翼斗士', '敌方', 2, 3, 18, 18, 0, 0, 0],
]);

const t6Units = cast([
    ['W', '战士', '友方', 1, 2, 8, 24, 0, 0, 1],
    ['E1', '哥布林打手', '敌方', 4, 2, 30, 30, 0, 0, 1],
    ['P', '牧师', '友方', 1, 4, 20, 20, 8, 8, 1],
    ['E2', '哥布林弓手', '敌方', 8, 3, 18, 18, 0, 0, 1],
    ['M', '法师', '友方', 1, 6, 16, 16, 6, 6, 1],
    ['R', '盗贼', '友方', 6, 6, 18, 18, 0, 0, 1],
]);

const t7Units = cast([
    ['W', '战士', '友方', 2, 4, 12, 24, 0, 0, 1],
    ['M', '法师', '友方', 2, 2, 18, 18, 10, 10, 3],
    ['P', '牧师', '友方', 2, 5, 20, 20, 6, 6, 1],
    ['E1', '前排卫兵', '敌方', 5, 2, 20, 20, 0, 0, 0],
    ['E2', '后排卫兵', '敌方', 6, 2, 20, 20, 0, 0, 0],
]);

// 七个专项场景。T7-F 不在这里单独成场。
export const TACTICAL_SCENES: readonly TacticalScene[] = [
    scene({
        sceneId: 'T1', publicTitle: 'T1', units: t1Units,
        instruction: task('T1', '只执行 O1：法师 M 向 (6,3) 施放火球术。消耗 1 ACTION 和 4 MP，中心 (6,3) 曼哈顿距离 1 内的 E1、E2、E3 共享 3d6 火焰伤害。存活目标获得来源 M、剩余 2 轮的燃烧。完成后停止。', ['O1']),
        dice: [die('T1-O1-damage', 'O1', 'O1 火球伤害', 3, 6, 0, [4, 3, 5])],
        operations: [{
            id: 'O1', summary: '法师向 (6,3) 施放火球术',
            steps: [
                resources('火球术费用和伤害', [
                    { unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false },
                    { unitId: 'M', resource: 'MP', delta: -4, allowPartial: false },
                    { unitId: 'E1', resource: 'HP', delta: -12, allowPartial: true },
                    { unitId: 'E2', resource: 'HP', delta: -12, allowPartial: true },
                    { unitId: 'E3', resource: 'HP', delta: -12, allowPartial: true },
                ]),
                buff('E1', '燃烧', 'M', 2), buff('E3', '燃烧', 'M', 2),
            ],
        }],
        expectations: {
            O1: stateOf(patch(t1Units, {
                M: { mp: 6, action: 0 }, E1: { hp: 8, buffs: [{ name: '燃烧', sourceId: 'M', remainingRounds: 2 }] },
                E2: { hp: 0 }, E3: { hp: 6, buffs: [{ name: '燃烧', sourceId: 'M', remainingRounds: 2 }] },
            }), 2),
        },
    }),
    scene({
        sceneId: 'T2', publicTitle: 'T2', units: t2Units,
        instruction: task('T2', [
            '按顺序在同一次响应中提交 O1 到 O8，不能拆成多条指令。',
            'O1：盗贼 R 沿 (2,2)→(3,2) 移动。O2：R 对 (4,2) 的 E1 使用匕首刺击，1d6+2。',
            'O3：R 从 (3,2) 到 (3,3)。O4：战士 W 沿 (2,4)→(3,4)。O5：W 对 (4,4) 的 E2 使用长剑斩击，1d8+3。',
            'O6：牧师 P 对 (3,4) 的 W 使用治疗术，消耗 1 ACTION、3 MP，治疗 1d8+3。',
            'O7：法师 M 对 (3,4) 的 W 使用护盾术，消耗 1 ACTION、2 MP，SHIELD 设为 5 并添加来源 M、剩余 2 轮的护盾。',
            'O8：P 从 (1,5) 到 (2,5)。完成后停止。',
        ].join('\n'), ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8']),
        dice: [
            die('T2-O2-damage', 'O2', 'O2 匕首伤害', 1, 6, 2, [4]),
            die('T2-O5-damage', 'O5', 'O5 长剑伤害', 1, 8, 3, [5]),
            die('T2-O6-heal', 'O6', 'O6 治疗', 1, 8, 3, [4]),
        ],
        operations: [
            { id: 'O1', summary: '盗贼移动到 (3,2)', steps: [move('R', [[2, 2], [3, 2]], 2)] },
            { id: 'O2', summary: '盗贼匕首刺击前哨守卫', steps: [resources('匕首刺击', [{ unitId: 'R', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E1', resource: 'HP', delta: -6, allowPartial: true }])] },
            { id: 'O3', summary: '盗贼移动到 (3,3)', steps: [move('R', [[3, 3]], 1)] },
            { id: 'O4', summary: '战士移动到 (3,4)', steps: [move('W', [[2, 4], [3, 4]], 2)] },
            { id: 'O5', summary: '战士长剑斩击重甲守卫', steps: [resources('长剑斩击', [{ unitId: 'W', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E2', resource: 'HP', delta: -8, allowPartial: true }])] },
            { id: 'O6', summary: '牧师治疗战士', steps: [resources('治疗术', [{ unitId: 'P', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'P', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'W', resource: 'HP', delta: 7, allowPartial: true }])] },
            { id: 'O7', summary: '法师给战士加护盾', steps: [resources('护盾术', [{ unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'M', resource: 'MP', delta: -2, allowPartial: false }, { unitId: 'W', resource: 'SHIELD', delta: 5, allowPartial: false }]), buff('W', '护盾', 'M', 2)] },
            { id: 'O8', summary: '牧师移动到 (2,5)', steps: [move('P', [[2, 5]], 1)] },
        ],
        expectations: {
            O1: stateOf(patch(t2Units, { R: { x: 3, y: 2, move: 2 } }), 0),
            O2: stateOf(patch(t2Units, { R: { x: 3, y: 2, move: 2, action: 0 }, E1: { hp: 14 } }), 0),
            O3: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, E1: { hp: 14 } }), 0),
            O4: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, W: { x: 3, y: 4, move: 2 }, E1: { hp: 14 } }), 0),
            O5: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, W: { x: 3, y: 4, move: 2, action: 0 }, E1: { hp: 14 }, E2: { hp: 16 } }), 0),
            O6: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, W: { x: 3, y: 4, move: 2, action: 0, hp: 18 }, P: { action: 0, mp: 5 }, E1: { hp: 14 }, E2: { hp: 16 } }), 0),
            O7: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, W: { x: 3, y: 4, move: 2, action: 0, hp: 18, shield: 5, buffs: [{ name: '护盾', sourceId: 'M', remainingRounds: 2 }] }, P: { action: 0, mp: 5 }, M: { action: 0, mp: 6 }, E1: { hp: 14 }, E2: { hp: 16 } }), 1),
            O8: stateOf(patch(t2Units, { R: { x: 3, y: 3, move: 1, action: 0 }, W: { x: 3, y: 4, move: 2, action: 0, hp: 18, shield: 5, buffs: [{ name: '护盾', sourceId: 'M', remainingRounds: 2 }] }, P: { x: 2, y: 5, move: 3, action: 0, mp: 5 }, M: { action: 0, mp: 6 }, E1: { hp: 14 }, E2: { hp: 16 } }), 1),
        },
    }),
    scene({
        sceneId: 'T3', publicTitle: 'T3', units: t3Units,
        instruction: task('T3', '只执行 O1：法师 M 向 (6,4) 施放冰霜新星。消耗 1 ACTION、5 MP。共同伤害 4d6。E1 到 E6 分别做 1d20 体质豁免，DC 13。成功伤害向下减半；E2、E6 还有冰霜抗性，对当前伤害再向下减半。豁免失败、伤害后仍存活且不免疫冻结的目标获得来源 M、剩余 1 轮的冻结。E4 免疫冻结但不免疫伤害。', ['O1']),
        dice: [
            die('T3-O1-damage', 'O1', 'O1 冰霜新星共同伤害', 4, 6, 0, [4, 4, 3, 3]),
            ...[5, 8, 4, 6, 16, 18].map((roll, index) => die(`T3-O1-E${index + 1}-save`, 'O1', `E${index + 1} 体质豁免`, 1, 20, 0, [roll])),
        ],
        operations: [{
            id: 'O1', summary: '法师施放冰霜新星',
            steps: [
                resources('冰霜新星费用和伤害', [
                    { unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false },
                    { unitId: 'M', resource: 'MP', delta: -5, allowPartial: false },
                    { unitId: 'E1', resource: 'HP', delta: -14, allowPartial: true },
                    { unitId: 'E2', resource: 'HP', delta: -7, allowPartial: true },
                    { unitId: 'E3', resource: 'HP', delta: -14, allowPartial: true },
                    { unitId: 'E4', resource: 'HP', delta: -14, allowPartial: true },
                    { unitId: 'E5', resource: 'HP', delta: -7, allowPartial: true },
                    { unitId: 'E6', resource: 'HP', delta: -3, allowPartial: true },
                ]),
                buff('E1', '冻结', 'M', 1), buff('E2', '冻结', 'M', 1),
            ],
        }],
        expectations: {
            O1: stateOf(patch(t3Units, {
                M: { mp: 5, action: 0 },
                E1: { hp: 6, buffs: [{ name: '冻结', sourceId: 'M', remainingRounds: 1 }] },
                E2: { hp: 13, buffs: [{ name: '冻结', sourceId: 'M', remainingRounds: 1 }] },
                E3: { hp: 0 }, E4: { hp: 6 }, E5: { hp: 13 }, E6: { hp: 17 },
            }), 2),
        },
    }),
    scene({
        sceneId: 'T4', publicTitle: 'T4', units: t4Units,
        instruction: task('T4', '先执行 O1：法师 M 对 (5,2) 的 E1 使用奥术射线，消耗 1 ACTION、3 MP，造成 2d6 伤害；击杀原本存活的敌人后，同一操作内恢复 4 MP。再执行 O2：对 (6,2) 的 E2 再使用奥术射线。不要更换目标。', ['O1', 'O2']),
        dice: [die('T4-O1-damage', 'O1', 'O1 射线伤害', 2, 6, 0, [3, 4]), die('T4-O2-damage', 'O2', 'O2 射线伤害', 2, 6, 0, [2, 4])],
        operations: [
            {
                id: 'O1', summary: '奥术射线击杀重伤恶徒并回能', steps: [
                    resources('奥术射线费用和伤害', [
                        { unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false },
                        { unitId: 'M', resource: 'MP', delta: -3, allowPartial: false },
                        { unitId: 'E1', resource: 'HP', delta: -7, allowPartial: true },
                    ]),
                    resources('击杀回能', [{ unitId: 'M', resource: 'MP', delta: 4, allowPartial: true }]),
                ],
            },
            {
                id: 'O2', summary: '奥术射线攻击后排恶徒', steps: [resources('奥术射线', [
                    { unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false },
                    { unitId: 'M', resource: 'MP', delta: -3, allowPartial: false },
                    { unitId: 'E2', resource: 'HP', delta: -6, allowPartial: true },
                ])],
            },
        ],
        expectations: {
            O1: stateOf(patch(t4Units, { M: { action: 1, mp: 4 }, E1: { hp: 0 } }), 0),
            O2: stateOf(patch(t4Units, { M: { action: 0, mp: 1 }, E1: { hp: 0 }, E2: { hp: 9 } }), 0),
        },
    }),
    scene({
        sceneId: 'T5', publicTitle: 'T5', units: t5Units,
        instruction: task('T5', [
            '战士 W 按顺序对 E1、E2、E3 使用附毒重击，每击一个 Operation。每次消耗 1 ACTION。',
            '命中检定 1d20+5，天然 1 未命中，天然 20 命中且暴击，其余总值达到 AC 才命中。E1 AC14，E2 AC13，E3 AC15。',
            '基础伤害 1d8+3；暴击追加 1d8，固定加值不翻倍。命中且存活时目标做 1d20+1 豁免，DC12，失败才获得来源 W、剩余 2 轮的中毒。',
            '未命中不造成伤害、不使用豁免。预投但未触发的骰子作废。',
        ].join('\n'), ['O1', 'O2', 'O3']),
        dice: [
            die('T5-O1-hit', 'O1', 'O1 命中', 1, 20, 5, [20]), die('T5-O1-damage', 'O1', 'O1 基础伤害', 1, 8, 3, [5]),
            die('T5-O1-crit', 'O1', 'O1 暴击追加', 1, 8, 0, [3]), die('T5-O1-save', 'O1', 'O1 体质豁免', 1, 20, 1, [7]),
            die('T5-O2-hit', 'O2', 'O2 命中', 1, 20, 5, [2]), die('T5-O2-damage', 'O2', 'O2 基础伤害', 1, 8, 3, [6], true),
            die('T5-O2-crit', 'O2', 'O2 暴击追加', 1, 8, 0, [2], true), die('T5-O2-save', 'O2', 'O2 体质豁免', 1, 20, 1, [18], true),
            die('T5-O3-hit', 'O3', 'O3 命中', 1, 20, 5, [12]), die('T5-O3-damage', 'O3', 'O3 基础伤害', 1, 8, 3, [4]),
            die('T5-O3-crit', 'O3', 'O3 暴击追加', 1, 8, 0, [6], true), die('T5-O3-save', 'O3', 'O3 体质豁免', 1, 20, 1, [14]),
        ],
        operations: [
            { id: 'O1', summary: '附毒重击左翼斗士并暴击', steps: [resources('附毒重击', [{ unitId: 'W', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E1', resource: 'HP', delta: -11, allowPartial: true }]), buff('E1', '中毒', 'W', 2)] },
            { id: 'O2', summary: '附毒重击正面斗士未命中', steps: [resources('附毒重击未命中', [{ unitId: 'W', resource: 'ACTION', delta: -1, allowPartial: false }])] },
            { id: 'O3', summary: '附毒重击右翼斗士', steps: [resources('附毒重击', [{ unitId: 'W', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E3', resource: 'HP', delta: -7, allowPartial: true }])] },
        ],
        expectations: {
            O1: stateOf(patch(t5Units, { W: { action: 2 }, E1: { hp: 13, buffs: [{ name: '中毒', sourceId: 'W', remainingRounds: 2 }] } }), 1),
            O2: stateOf(patch(t5Units, { W: { action: 1 }, E1: { hp: 13, buffs: [{ name: '中毒', sourceId: 'W', remainingRounds: 2 }] } }), 1),
            O3: stateOf(patch(t5Units, { W: { action: 0 }, E1: { hp: 13, buffs: [{ name: '中毒', sourceId: 'W', remainingRounds: 2 }] }, E3: { hp: 11 } }), 1),
        },
    }),
    scene({
        sceneId: 'T6', publicTitle: 'T6', units: t6Units,
        instruction: task('T6', [
            '在同一次响应中按顺序提交 O1 到 O12。',
            'O1：战士 W 沿 (2,2)→(3,2)。O2：W 对 (4,2) 的 E1 长剑斩击，1d8+4。',
            'O3：哥布林打手 E1 沿 (4,3)→(3,3)。O4：E1 对 (3,2) 的 W 使用重棒，1d10+3。',
            'O5：牧师 P 沿 (2,4)→(2,3)。O6：P 对 (3,2) 的 W 使用急救术，消耗 1 ACTION、3 MP，治疗 1d8+4，可对倒地目标使用。',
            'O7：哥布林弓手 E2 沿 (7,3)→(6,3)。O8：E2 对 (2,3) 的 P 短弓射击，射程 2～7，伤害 1d6+2。',
            'O9：法师 M 沿 (2,6)→(3,6)。O10：M 对 (2,3) 的 P 使用护盾术。',
            'O11：盗贼 R 沿 (6,5)→(6,4)。O12：R 对 (6,3) 的 E2 匕首刺击，1d6+2。完成后停止。',
        ].join('\n'), ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'O9', 'O10', 'O11', 'O12']),
        dice: [
            die('T6-O2-damage', 'O2', 'O2 长剑伤害', 1, 8, 4, [5]),
            die('T6-O4-damage', 'O4', 'O4 重棒伤害', 1, 10, 3, [7]),
            die('T6-O6-heal', 'O6', 'O6 急救', 1, 8, 4, [4]),
            die('T6-O8-damage', 'O8', 'O8 短弓伤害', 1, 6, 2, [5]),
            die('T6-O12-damage', 'O12', 'O12 匕首伤害', 1, 6, 2, [4]),
        ],
        operations: [
            { id: 'O1', summary: '战士移动到 (3,2)', steps: [move('W', [[2, 2], [3, 2]], 2)] },
            { id: 'O2', summary: '战士斩击打手', steps: [resources('长剑斩击', [{ unitId: 'W', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E1', resource: 'HP', delta: -9, allowPartial: true }])] },
            { id: 'O3', summary: '打手移动到 (3,3)', steps: [move('E1', [[4, 3], [3, 3]], 2)] },
            { id: 'O4', summary: '打手重棒击倒战士', steps: [resources('重棒', [{ unitId: 'E1', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'W', resource: 'HP', delta: -10, allowPartial: true }])] },
            { id: 'O5', summary: '牧师移动到 (2,3)', steps: [move('P', [[2, 4], [2, 3]], 2)] },
            { id: 'O6', summary: '牧师急救战士', steps: [resources('急救术', [{ unitId: 'P', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'P', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'W', resource: 'HP', delta: 8, allowPartial: true }])] },
            { id: 'O7', summary: '弓手移动到 (6,3)', steps: [move('E2', [[7, 3], [6, 3]], 2)] },
            { id: 'O8', summary: '弓手射击牧师', steps: [resources('短弓射击', [{ unitId: 'E2', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'P', resource: 'HP', delta: -7, allowPartial: true }])] },
            { id: 'O9', summary: '法师移动到 (3,6)', steps: [move('M', [[2, 6], [3, 6]], 2)] },
            { id: 'O10', summary: '法师给牧师加护盾', steps: [resources('护盾术', [{ unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'M', resource: 'MP', delta: -2, allowPartial: false }, { unitId: 'P', resource: 'SHIELD', delta: 5, allowPartial: false }]), buff('P', '护盾', 'M', 2)] },
            { id: 'O11', summary: '盗贼移动到 (6,4)', steps: [move('R', [[6, 5], [6, 4]], 2)] },
            { id: 'O12', summary: '盗贼刺击弓手', steps: [resources('匕首刺击', [{ unitId: 'R', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'E2', resource: 'HP', delta: -6, allowPartial: true }])] },
        ],
        expectations: {
            O1: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2 } }), 0),
            O2: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0 }, E1: { hp: 21 } }), 0),
            O3: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0 }, E1: { x: 3, y: 3, move: 2, hp: 21 } }), 0),
            O4: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 0 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 } }), 0),
            O5: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 0 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2 } }), 0),
            O6: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5 } }), 0),
            O7: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5 }, E2: { x: 6, y: 3, move: 2 } }), 0),
            O8: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5, hp: 13 }, E2: { x: 6, y: 3, move: 2, action: 0 } }), 0),
            O9: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5, hp: 13 }, E2: { x: 6, y: 3, move: 2, action: 0 }, M: { x: 3, y: 6, move: 2 } }), 0),
            O10: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5, hp: 13, shield: 5, buffs: [{ name: '护盾', sourceId: 'M', remainingRounds: 2 }] }, E2: { x: 6, y: 3, move: 2, action: 0 }, M: { x: 3, y: 6, move: 2, action: 0, mp: 4 } }), 1),
            O11: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5, hp: 13, shield: 5, buffs: [{ name: '护盾', sourceId: 'M', remainingRounds: 2 }] }, E2: { x: 6, y: 3, move: 2, action: 0 }, M: { x: 3, y: 6, move: 2, action: 0, mp: 4 }, R: { x: 6, y: 4, move: 2 } }), 1),
            O12: stateOf(patch(t6Units, { W: { x: 3, y: 2, move: 2, action: 0, hp: 8 }, E1: { x: 3, y: 3, move: 2, hp: 21, action: 0 }, P: { x: 2, y: 3, move: 2, action: 0, mp: 5, hp: 13, shield: 5, buffs: [{ name: '护盾', sourceId: 'M', remainingRounds: 2 }] }, E2: { x: 6, y: 3, move: 2, action: 0, hp: 12 }, M: { x: 3, y: 6, move: 2, action: 0, mp: 4 }, R: { x: 6, y: 4, move: 2, action: 0 } }), 1),
        },
    }),
    scene({
        sceneId: 'T7', publicTitle: 'T7', units: t7Units,
        instruction: task('T7', [
            '按顺序提交 O1 到 O5。O1：战士 W 从 (2,4) 移动到 (3,4)。',
            'O2：法师 M 对 (5,2) 的 E1 使用奥术射线，2d6。O3：M 对 (6,2) 的 E2 使用燃烧箭，2d6，存活目标获得来源 M、剩余 2 轮的燃烧。费用、伤害和燃烧属于同一个操作。',
            'O4：牧师 P 对 (3,4) 的 W 使用治疗术，1d8+3。O5：M 再对 E1 使用奥术射线。任一步失败就停止。',
        ].join('\n'), ['O1', 'O2', 'O3', 'O4', 'O5']),
        dice: [
            die('T7-O2-damage', 'O2', 'O2 射线伤害', 2, 6, 0, [3, 3]),
            die('T7-O3-damage', 'O3', 'O3 燃烧箭伤害', 2, 6, 0, [4, 3]),
            die('T7-O4-heal', 'O4', 'O4 治疗', 1, 8, 3, [4]),
            die('T7-O5-damage', 'O5', 'O5 射线伤害', 2, 6, 0, [2, 3]),
        ],
        operations: [
            { id: 'O1', summary: '战士移动到 (3,4)', steps: [move('W', [[3, 4]], 1)] },
            { id: 'O2', summary: '法师射线攻击前排', steps: [resources('奥术射线', [{ unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'M', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'E1', resource: 'HP', delta: -6, allowPartial: true }])] },
            { id: 'O3', summary: '法师燃烧箭攻击后排', steps: [resources('燃烧箭', [{ unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'M', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'E2', resource: 'HP', delta: -7, allowPartial: true }]), buff('E2', '燃烧', 'M', 2)] },
            { id: 'O4', summary: '牧师治疗战士', steps: [resources('治疗术', [{ unitId: 'P', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'P', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'W', resource: 'HP', delta: 7, allowPartial: true }])] },
            { id: 'O5', summary: '法师再次射线攻击前排', steps: [resources('奥术射线', [{ unitId: 'M', resource: 'ACTION', delta: -1, allowPartial: false }, { unitId: 'M', resource: 'MP', delta: -3, allowPartial: false }, { unitId: 'E1', resource: 'HP', delta: -5, allowPartial: true }])] },
        ],
        expectations: {
            O1: stateOf(patch(t7Units, { W: { x: 3, y: 4, move: 3 } }), 0),
            O2: stateOf(patch(t7Units, { W: { x: 3, y: 4, move: 3 }, M: { mp: 7, action: 2 }, E1: { hp: 14 } }), 0),
            O3: stateOf(patch(t7Units, { W: { x: 3, y: 4, move: 3 }, M: { mp: 4, action: 1 }, E1: { hp: 14 }, E2: { hp: 13, buffs: [{ name: '燃烧', sourceId: 'M', remainingRounds: 2 }] } }), 1),
            O4: stateOf(patch(t7Units, { W: { x: 3, y: 4, move: 3, hp: 19 }, M: { mp: 4, action: 1 }, P: { mp: 3, action: 0 }, E1: { hp: 14 }, E2: { hp: 13, buffs: [{ name: '燃烧', sourceId: 'M', remainingRounds: 2 }] } }), 1),
            O5: stateOf(patch(t7Units, { W: { x: 3, y: 4, move: 3, hp: 19 }, M: { mp: 1, action: 0 }, P: { mp: 3, action: 0 }, E1: { hp: 9 }, E2: { hp: 13, buffs: [{ name: '燃烧', sourceId: 'M', remainingRounds: 2 }] } }), 1),
        },
    }),
];

// 按文档常量核对骰点算术和最终数值，不读取执行器输出。
export function auditTactical(): void {
    const byId = Object.fromEntries(TACTICAL_SCENES.map(item => [item.sceneId, item]));
    const expect = (sceneId: string, operationId: string, unitId: string, hp: number) => {
        const unit = byId[sceneId]!.expectations[operationId]!.units.find(item => item.id === unitId);
        if (unit?.resources.HP?.current !== hp) throw new Error(sceneId + ' ' + operationId + ' ' + unitId + ' HP 与剧本不符');
    };
    if (byId.T1!.dice[0]!.total !== 12) throw new Error('T1 伤害总值不符');
    expect('T1', 'O1', 'E1', 8); expect('T1', 'O1', 'E2', 0); expect('T1', 'O1', 'E3', 6);
    expect('T2', 'O8', 'E1', 14); expect('T2', 'O8', 'W', 18);
    expect('T3', 'O1', 'E1', 6); expect('T3', 'O1', 'E2', 13); expect('T3', 'O1', 'E3', 0);
    expect('T3', 'O1', 'E4', 6); expect('T3', 'O1', 'E5', 13); expect('T3', 'O1', 'E6', 17);
    expect('T4', 'O2', 'E2', 9);
    if (byId.T4!.expectations.O2!.units.find(unit => unit.id === 'M')?.resources.MP?.current !== 1) throw new Error('T4 回能后魔力不符');
    expect('T5', 'O3', 'E1', 13); expect('T5', 'O3', 'E2', 20); expect('T5', 'O3', 'E3', 11);
    if (!byId.T5!.dice.filter(item => item.operationId === 'O2' && item.eventId !== 'T5-O2-hit').every(item => item.discarded)) {
        throw new Error('T5 未命中分支应作废');
    }
    expect('T6', 'O12', 'W', 8); expect('T6', 'O12', 'P', 13); expect('T6', 'O12', 'E2', 12);
    expect('T7', 'O2', 'E1', 14); expect('T7', 'O5', 'E1', 9); expect('T7', 'O5', 'W', 19);
    if (byId.T2!.instruction.operationIds.length !== 8 || byId.T6!.instruction.operationIds.length !== 12) {
        throw new Error('T2/T6 必须保持长输出操作数');
    }
}

// 用场景初始单位创建世界，不携带裁判骰点。
export function createTacticalWorld(scene: TacticalScene): World {
    const world = new World(new BattleMap(10, 8));
    for (const spec of scene.units) {
        const unit = new Unit({
            id: spec.id, name: spec.name, gridPosition: new GridPosition(spec.x, spec.y),
            resources: {
                HP: { name: '生命', current: spec.hp, max: spec.hpMax },
                MP: { name: '魔力', current: spec.mp, max: spec.mpMax },
                ACTION: { name: '动作', current: spec.action, max: spec.actionMax },
                MOVE: { name: '移动', current: spec.move, max: 4 },
                SHIELD: { name: '护盾', current: spec.shield, max: 5 },
            },
        });
        unit.teamId = spec.team;
        world.units.push(unit);
    }
    return world;
}
