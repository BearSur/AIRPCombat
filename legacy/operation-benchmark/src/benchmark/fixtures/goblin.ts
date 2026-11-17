// 哥布林完整战斗的公共指令、固定骰和独立回合核对。
import { createGoblinAmbush } from '../../Battle/encounters/goblinAmbush.js';
import type { World } from '../../Battle/World/World.js';
import type { DiceEvent } from '../dice/fixedDice.js';
import type { Instruction, Operation, Step } from '../types.js';
import type { StateView } from '../stateView.js';

// 完整战斗剧本版本。
export const GOBLIN_VERSION = 'goblin-v1';
// 胜负原因，两场相同。
const VICTORY = '哥布林阵营全部倒地，冒险者获胜';

// 角色短码。
type Code = 'W' | 'M' | 'B' | 'A';
// 操作后缀。
type Suffix = 'START' | 'MOVE' | 'SKILL' | 'END' | 'SKIP';

// 角色 ID，与源遭遇的生成顺序一致。
const ID: Record<Code, string> = { W: 'unit_1', M: 'unit_2', B: 'unit_3', A: 'unit_4' };
// 行动顺序下标。
const INDEX: Record<Code, number> = { W: 0, B: 1, M: 2, A: 3 };
// 护甲。
const AC: Record<Code, number> = { W: 16, M: 12, B: 13, A: 13 };
// 名称。
const NAME: Record<Code, string> = { W: '战士', M: '法师', B: '哥布林打手', A: '哥布林弓手' };

// 一行角色回合。
interface Row {
    // 回合前缀。
    prefix: string;
    // 行动角色。
    actor: Code;
    // 本回合起点。
    start: [number, number];
    // 操作后缀。
    ops: Suffix[];
    // 移动路径，不含起点。
    path?: [number, number][];
    // 攻击目标。
    target?: Code;
    // 回合结束后的手写检查点。
    check: string;
    // 模型可见任务。
    text: string;
}

// 一次攻击的手写骰点。
interface Attack {
    // 回合前缀。
    prefix: string;
    // 命中原始点。
    hit: number;
    // 命中加值。
    hitMod: number;
    // 伤害原始点。
    damage: number;
    // 伤害加值。
    damageMod: number;
    // 伤害面数。
    sides: number;
    // 命中来源。
    hitSource: string;
    // 伤害来源。
    damageSource: string;
}

// 一场完整战斗。
export interface GoblinScene {
    // 场景编号。
    sceneId: 'G1' | 'G2';
    // 模型可见标题。
    publicTitle: string;
    // 公共规则。
    rules: string;
    // 指令。
    instructions: Instruction[];
    // 含点数的骰表。
    dice: DiceEvent[];
    // 人工正确操作。
    operations: Operation[];
    // 每个操作后的裁判状态。
    expectations: Record<string, StateView>;
    // 来源说明，不发送给模型。
    provenance: string;
}

// 公共战斗规则，不包含结局标题和骰点。
const RULES = [
    '地图 10×8。高度 1 只有 (7,2)、(8,2)、(7,3)、(8,3)，其余高度为 0。无墙、障碍、掩体和机会攻击。',
    '只走上下左右，距离为曼哈顿距离。不能经过或停在存活角色格上，倒地角色不阻挡。每格消耗 1 MOVE，向更高的格子额外消耗 1 MOVE，高度差超过 1 不能经过。',
    '角色：unit_1 战士 AC16，unit_2 法师 AC12，unit_3 哥布林打手 AC13，unit_4 哥布林弓手 AC13。初始没有 Buff。',
    '初始资源按遭遇：战士和两名哥布林没有 MP。ACTION 与 MOVE 初始为 0，上限分别是 1 和 4。法师 MP 为 10/10。',
    '初始阶段 preparing、round 0、turnOrder 空、turnIndex 空。开战顺序固定 unit_1 → unit_3 → unit_2 → unit_4。',
    '长剑攻击：战士，1 ACTION，距离恰为 1，命中 1d20+4，伤害 1d8+2。短刀攻击：打手，1 ACTION，距离恰为 1，命中 1d20+3，伤害 1d6+1。',
    '火焰术：法师，1 ACTION 和 3 MP，距离不超过 6，命中 1d20+4，伤害 1d6+2；命中且目标仍存活时附加或刷新燃烧。短弓射击：弓手，1 ACTION，距离 2～7，命中 1d20+3，伤害 1d6+1。',
    '远程攻击者所在格高于目标时，命中加值再 +1。近战没有高度加值。天然 1 必定未命中，天然 20 必定命中，本组没有暴击伤害翻倍。其余总值达到 AC 才命中。',
    '合法攻击即使未命中也支付全部费用。伤害最多把 HP 扣到 0。燃烧 sourceId 为 unit_2，remainingRounds 为 2；目标 turn_start 时若 HP>0 先损失 1 HP，目标 turn_end 轮数减 1，到 0 移除。同来源命中只刷新为 2 轮。施加时不立即跳伤害。HP 到 0 时移除燃烧。倒地后跳过行动，不恢复资源，不再受燃烧伤害。',
    'INIT 只开战。START 先结算燃烧，存活时把 ACTION 设为 1、MOVE 设为 4，再进入 acting。MOVE 是一条完整路径和 MOVE 扣减。SKILL 包含费用、伤害、Buff 和必要的结束战斗。END 从 acting 进入 turn_end，扣减当前角色 Buff 轮数，再进入下一角色 turn_start。SKIP 把倒地角色从 turn_start 经过 acting、turn_end 送到下一角色，不恢复资源。',
    '两名哥布林 HP 都为 0 时，在最后一次 SKILL 内结束战斗，原因固定为“哥布林阵营全部倒地，冒险者获胜”，不要再执行 END。',
    '不得使用盾击、减速术或法杖敲击，不得改目标、改路径或改顺序。点数只用准备阶段对应 eventId 的返回值。',
].join('\n');

// 把紧凑检查点拆开。
function parseCheck(source: string): { hp: number[]; mp: number; action: number[]; move: number[]; burns: [Code, number][] } {
    const [hp, mp, action, move, burns] = source.split('|');
    return {
        hp: hp!.split('/').map(Number), mp: Number(mp), action: action!.split('/').map(Number), move: move!.split('/').map(Number),
        burns: burns === '' ? [] : burns!.split(',').map(item => [item[0] as Code, Number(item.slice(1))]),
    };
}

// 读取操作后缀。
function suffixes(source: string): Suffix[] {
    const names: Record<string, Suffix> = { S: 'START', M: 'MOVE', K: 'SKILL', E: 'END', P: 'SKIP' };
    return [...source].map(mark => names[mark] ?? (() => { throw new Error('未知后缀 ' + mark); })());
}

// 组装一行。
function row(prefix: string, actor: Code, start: [number, number], ops: string, path: [number, number][] | undefined, target: Code | undefined, check: string, text: string): Row {
    return { prefix, actor, start, ops: suffixes(ops), path, target, check, text };
}

// 格子高度。
function height(x: number, y: number): number {
    return (x === 7 || x === 8) && (y === 2 || y === 3) ? 1 : 0;
}

// 曼哈顿距离。
function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// 一个可推演角色。
interface Actor {
    // 短码。
    code: Code;
    // 横坐标。
    x: number;
    // 纵坐标。
    y: number;
    // 当前生命。
    hp: number;
    // 生命上限。
    hpMax: number;
    // 当前魔力，没有该资源时为空。
    mp: number | null;
    // 魔力上限。
    mpMax: number | null;
    // 当前动作。
    action: number;
    // 当前移动。
    move: number;
    // 燃烧剩余轮数，没有时为空。
    burn: number | null;
}

// 流程影子，用来生成期望状态。
interface Battle {
    // 阶段。
    phase: string;
    // 轮数。
    round: number;
    // 当前下标。
    turnIndex: number | null;
    // 结束原因。
    endReason: string | null;
}

// 按源遭遇的资源键顺序生成资源视图。
function resourceView(actor: Actor): Record<string, { current: number; max: number }> {
    if (actor.mp === null) {
        return { HP: { current: actor.hp, max: actor.hpMax }, MOVE: { current: actor.move, max: 4 }, ACTION: { current: actor.action, max: 1 } };
    }
    return {
        HP: { current: actor.hp, max: actor.hpMax }, MP: { current: actor.mp, max: actor.mpMax ?? 0 },
        MOVE: { current: actor.move, max: 4 }, ACTION: { current: actor.action, max: 1 },
    };
}

// 按源遭遇的资源键顺序生成视图。
function viewOf(order: Actor[], battle: Battle, buffSerial: number): StateView {
    const turnOrder = [ID.W, ID.B, ID.M, ID.A];
    const currentUnitId = battle.phase === 'preparing' || battle.phase === 'finished' || battle.turnIndex === null
        ? null : turnOrder[battle.turnIndex] ?? null;
    return {
        phase: battle.phase, round: battle.round, turnOrder: battle.phase === 'preparing' ? [] : turnOrder,
        turnIndex: battle.turnIndex, currentUnitId, endReason: battle.endReason, buffSerial,
        units: order.map(actor => ({
            id: ID[actor.code], name: NAME[actor.code], teamId: actor.code === 'W' || actor.code === 'M' ? 'adventurers' : 'goblins',
            x: actor.x, y: actor.y,
            resources: resourceView(actor),
            buffs: actor.burn === null ? [] : [{ id: 'burn', name: '燃烧', sourceId: ID.M, remainingRounds: actor.burn }],
        })),
    };
}

// 用规则和手写骰生成操作与期望，再对照回合检查点。
function simulate(sceneId: 'G1' | 'G2', rows: Row[], attacks: Attack[]): Pick<GoblinScene, 'instructions' | 'dice' | 'operations' | 'expectations'> {
    const attackByPrefix = new Map(attacks.map(attack => [attack.prefix, attack]));
    const actors = new Map<Code, Actor>([
        ['W', { code: 'W', x: 3, y: 4, hp: 28, hpMax: 28, mp: null, mpMax: null, action: 0, move: 0, burn: null }],
        ['M', { code: 'M', x: 2, y: 5, hp: 18, hpMax: 18, mp: 10, mpMax: 10, action: 0, move: 0, burn: null }],
        ['B', { code: 'B', x: 5, y: 4, hp: 20, hpMax: 20, mp: null, mpMax: null, action: 0, move: 0, burn: null }],
        ['A', { code: 'A', x: 8, y: 2, hp: 14, hpMax: 14, mp: null, mpMax: null, action: 0, move: 0, burn: null }],
    ]);
    const order: Code[] = ['W', 'M', 'B', 'A'];
    const battle: Battle = { phase: 'preparing', round: 0, turnIndex: null, endReason: null };
    let buffSerial = 0;
    const operations: Operation[] = [];
    const expectations: Record<string, StateView> = {};
    const dice: DiceEvent[] = [];
    const instructions: Instruction[] = [{
        id: sceneId + '-INIT', actorId: null, operationIds: [sceneId + '-INIT'],
        text: '只执行 ' + sceneId + '-INIT：用 start_battle 按 unit_1、unit_3、unit_2、unit_4 开战，进入第 1 轮 unit_1 的 turn_start。不要结算燃烧或恢复资源。',
    }];
    const remember = (operation: Operation) => {
        operations.push(operation);
        expectations[operation.id] = viewOf(order.map(code => actors.get(code)!), battle, buffSerial);
    };
    remember({ id: sceneId + '-INIT', summary: '按固定顺序开战', steps: [{ type: 'start_battle', turnOrder: [ID.W, ID.B, ID.M, ID.A] }] });
    battle.phase = 'turn_start'; battle.round = 1; battle.turnIndex = 0;
    expectations[sceneId + '-INIT'] = viewOf(order.map(code => actors.get(code)!), battle, buffSerial);

    const current = (): Code => (['W', 'B', 'M', 'A'] as const)[battle.turnIndex ?? -1] ?? (() => { throw new Error('没有当前角色'); })();
    const advance = (expected: 'turn_start' | 'acting' | 'turn_end') => {
        if (battle.phase !== expected) throw new Error(sceneId + ' 阶段不符，当前 ' + battle.phase + ' 需要 ' + expected);
        if (expected === 'turn_start') battle.phase = 'acting';
        else if (expected === 'acting') battle.phase = 'turn_end';
        else {
            const next = (battle.turnIndex ?? 0) + 1;
            if (next === 4) { battle.turnIndex = 0; battle.round += 1; } else battle.turnIndex = next;
            battle.phase = 'turn_start';
        }
    };
    const resourceStep = (reason: string, changes: Step extends infer _ ? Extract<Step, { type: 'change_resources' }>['resourceChanges'] : never): Step => ({ type: 'change_resources', reason, resourceChanges: changes });

    for (const item of rows) {
        const actor = actors.get(item.actor)!;
        if (actor.x !== item.start[0] || actor.y !== item.start[1]) throw new Error(sceneId + ' ' + item.prefix + ' 起点不符');
        if (current() !== item.actor) throw new Error(sceneId + ' ' + item.prefix + ' 轮到的角色不符');
        const operationIds = item.ops.map(suffix => `${sceneId}-${item.prefix}-${suffix}`);
        instructions.push({ id: sceneId + '-' + item.prefix, actorId: ID[item.actor], operationIds, text: `只执行 ${operationIds.join('、')}。${NAME[item.actor]}（${ID[item.actor]}）从 (${item.start[0]},${item.start[1]}) 开始。${item.text}` });
        for (const suffix of item.ops) {
            const id = `${sceneId}-${item.prefix}-${suffix}`;
            const steps: Step[] = [];
            if (suffix === 'SKIP') {
                if (actor.hp !== 0) throw new Error(id + ' 只有倒地角色可以跳过');
                steps.push({ type: 'advance_phase', expectedPhase: 'turn_start' }, { type: 'advance_phase', expectedPhase: 'acting' }, { type: 'advance_phase', expectedPhase: 'turn_end' });
                advance('turn_start'); advance('acting'); advance('turn_end');
            } else if (suffix === 'START') {
                if (actor.hp <= 0) throw new Error(id + ' 倒地角色不能进入 START');
                if (actor.burn !== null) {
                    steps.push(resourceStep('燃烧伤害', [{ unitId: ID[actor.code], resource: 'HP', delta: -1, allowPartial: true }]));
                    actor.hp -= 1;
                    if (actor.hp === 0) {
                        steps.push({ type: 'remove_buff', unitId: ID[actor.code], name: '燃烧', sourceId: ID.M });
                        actor.burn = null;
                    }
                }
                if (actor.hp > 0) {
                    const changes = [];
                    if (actor.action !== 1) changes.push({ unitId: ID[actor.code], resource: 'ACTION', delta: 1 - actor.action, allowPartial: false });
                    if (actor.move !== 4) changes.push({ unitId: ID[actor.code], resource: 'MOVE', delta: 4 - actor.move, allowPartial: false });
                    if (changes.length) steps.push(resourceStep('回合开始恢复', changes));
                    actor.action = 1; actor.move = 4;
                }
                steps.push({ type: 'advance_phase', expectedPhase: 'turn_start' });
                advance('turn_start');
            } else if (suffix === 'MOVE') {
                if (!item.path?.length) throw new Error(id + ' 缺少路径');
                let cost = 0;
                let x = actor.x; let y = actor.y;
                for (const [nx, ny] of item.path) {
                    if (Math.abs(nx - x) + Math.abs(ny - y) !== 1) throw new Error(id + ' 路径不连续');
                    if (Math.abs(height(nx, ny) - height(x, y)) > 1) throw new Error(id + ' 高度差超过 1');
                    if ([...actors.values()].some(other => other.code !== actor.code && other.hp > 0 && other.x === nx && other.y === ny)) throw new Error(id + ' 路径被占用');
                    cost += 1 + (height(nx, ny) > height(x, y) ? 1 : 0);
                    x = nx; y = ny;
                }
                steps.push({ type: 'move_unit', unitId: ID[actor.code], moveCost: cost, path: item.path.map(([px, py]) => ({ x: px, y: py })) });
                actor.move -= cost; actor.x = x; actor.y = y;
            } else if (suffix === 'SKILL') {
                if (!item.target) throw new Error(id + ' 缺少目标');
                const target = actors.get(item.target)!;
                const attack = attackByPrefix.get(item.prefix);
                if (!attack) throw new Error(id + ' 缺少骰子');
                const ranged = actor.code === 'M' || actor.code === 'A';
                const hitMod = (actor.code === 'W' ? 4 : actor.code === 'M' ? 4 : 3) + (ranged && height(actor.x, actor.y) > height(target.x, target.y) ? 1 : 0);
                const damageMod = actor.code === 'W' ? 2 : actor.code === 'M' ? 2 : 1;
                const sides = actor.code === 'W' ? 8 : 6;
                if (hitMod !== attack.hitMod || damageMod !== attack.damageMod || sides !== attack.sides) throw new Error(id + ' 骰子规格与规则不一致');
                const gap = distance(actor, target);
                if (actor.code === 'A' ? gap < 2 || gap > 7 : actor.code === 'M' ? gap > 6 : gap !== 1) throw new Error(id + ' 射程不符 ' + gap);
                const total = attack.hit + attack.hitMod;
                const hit = attack.hit !== 1 && (attack.hit === 20 || total >= AC[target.code]);
                const damageTotal = attack.damage + attack.damageMod;
                dice.push(
                    { eventId: `${sceneId}-${item.prefix}-SKILL-hit`, operationId: id, purpose: `${item.prefix} 命中检定`, count: 1, sides: 20, modifier: attack.hitMod, rolls: [attack.hit], total, discarded: false, source: attack.hitSource },
                    { eventId: `${sceneId}-${item.prefix}-SKILL-damage`, operationId: id, purpose: `${item.prefix} 伤害`, count: 1, sides: attack.sides, modifier: attack.damageMod, rolls: [attack.damage], total: damageTotal, discarded: !hit, source: attack.damageSource },
                );
                const changes = [{ unitId: ID[actor.code], resource: 'ACTION', delta: -1, allowPartial: false }];
                actor.action -= 1;
                if (actor.code === 'M') {
                    changes.push({ unitId: ID.M, resource: 'MP', delta: -3, allowPartial: false });
                    actor.mp = (actor.mp ?? 0) - 3;
                }
                if (hit) {
                    changes.push({ unitId: ID[target.code], resource: 'HP', delta: -damageTotal, allowPartial: true });
                    target.hp = Math.max(0, target.hp - damageTotal);
                }
                steps.push(resourceStep(hit ? '命中结算' : '未命中，只支付费用', changes));
                if (hit && actor.code === 'M' && target.hp > 0) {
                    if (target.burn === null) {
                        steps.push({ type: 'add_buff', unitId: ID[target.code], name: '燃烧', description: '燃烧', sourceId: ID.M, remainingRounds: 2 });
                        buffSerial += 1;
                    } else {
                        steps.push({ type: 'update_buff', unitId: ID[target.code], name: '燃烧', sourceId: ID.M, remainingRounds: 2 });
                    }
                    target.burn = 2;
                }
                if (target.hp === 0 && target.burn !== null) {
                    steps.push({ type: 'remove_buff', unitId: ID[target.code], name: '燃烧', sourceId: ID.M });
                    target.burn = null;
                }
                if (actors.get('B')!.hp === 0 && actors.get('A')!.hp === 0) {
                    steps.push({ type: 'finish_battle', reason: VICTORY });
                    battle.phase = 'finished'; battle.turnIndex = null; battle.endReason = VICTORY;
                }
            } else {
                if (actor.burn !== null) {
                    const next = actor.burn - 1;
                    if (next <= 0) {
                        steps.push({ type: 'remove_buff', unitId: ID[actor.code], name: '燃烧', sourceId: ID.M });
                        actor.burn = null;
                    } else {
                        steps.push({ type: 'update_buff', unitId: ID[actor.code], name: '燃烧', sourceId: ID.M, remainingRounds: next });
                        actor.burn = next;
                    }
                }
                steps.push({ type: 'advance_phase', expectedPhase: 'acting' }, { type: 'advance_phase', expectedPhase: 'turn_end' });
                advance('acting'); advance('turn_end');
            }
            remember({ id, summary: `${item.prefix} ${suffix}`, steps });
        }
        const check = parseCheck(item.check);
        const actual = [actors.get('W')!, actors.get('M')!, actors.get('B')!, actors.get('A')!];
        const same = (left: number[], right: number[]) => left.every((value, index) => value === right[index]);
        if (!same(actual.map(unit => unit.hp), check.hp) || actors.get('M')!.mp !== check.mp
            || !same(actual.map(unit => unit.action), check.action) || !same(actual.map(unit => unit.move), check.move)) {
            throw new Error(sceneId + ' ' + item.prefix + ' 检查点不符 ' + JSON.stringify({
                hp: actual.map(unit => unit.hp), mp: actors.get('M')!.mp, action: actual.map(unit => unit.action), move: actual.map(unit => unit.move),
            }));
        }
        const burns = actual.filter(unit => unit.burn !== null).map(unit => unit.code + String(unit.burn)).join(',');
        const expectedBurns = check.burns.map(([code, rounds]) => code + String(rounds)).join(',');
        if (burns !== expectedBurns) throw new Error(sceneId + ' ' + item.prefix + ' 燃烧不符 ' + burns);
    }
    if (battle.phase !== 'finished' || battle.endReason !== VICTORY) throw new Error(sceneId + ' 没有在技能内结束');
    return { instructions, dice, operations, expectations };
}

// G1 的回合和历史骰点。
function g1(): GoblinScene {
    const rows = [
        row('R1-W', 'W', [3, 4], 'SMKE', [[4, 4]], 'B', '28/18/20/14|10|0/0/0/0|3/0/0/0|', '沿 (4,4) 移动；对位于 (5,4) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R1-B', 'B', [5, 4], 'SMKE', [[5, 5], [4, 5], [3, 5]], 'M', '28/18/20/14|10|0/0/0/0|3/0/1/0|', '沿 (5,5)→(4,5)→(3,5) 移动；对位于 (2,5) 的法师（unit_2）使用短刀攻击；结束回合。'),
        row('R1-M', 'M', [2, 5], 'SMKE', [[2, 6], [2, 7]], 'B', '28/18/20/14|7|0/0/0/0|3/2/1/0|', '沿 (2,6)→(2,7) 移动；对位于 (3,5) 的哥布林打手（unit_3）使用火焰术；结束回合。'),
        row('R1-A', 'A', [8, 2], 'SME', [[8, 3], [8, 4], [7, 4]], undefined, '28/18/20/14|7|0/0/0/1|3/2/1/1|', '沿 (8,3)→(8,4)→(7,4) 移动；结束回合。'),
        row('R2-W', 'W', [4, 4], 'SMKE', [[4, 5]], 'B', '28/18/13/14|7|0/0/0/1|3/2/1/1|', '沿 (4,5) 移动；对位于 (3,5) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R2-B', 'B', [3, 5], 'SMKE', [[2, 5], [2, 6]], 'M', '28/18/13/14|7|0/0/0/1|3/2/2/1|', '沿 (2,5)→(2,6) 移动；对位于 (2,7) 的法师（unit_2）使用短刀攻击；结束回合。'),
        row('R2-M', 'M', [2, 7], 'SKE', undefined, 'B', '28/18/9/14|4|0/0/0/1|3/4/2/1|B2', '对位于 (2,6) 的哥布林打手（unit_3）使用火焰术；结束回合。'),
        row('R2-A', 'A', [7, 4], 'SMKE', [[7, 5]], 'M', '28/15/9/14|4|0/0/0/0|3/4/2/3|B2', '沿 (7,5) 移动；对位于 (2,7) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R3-W', 'W', [4, 5], 'SMKE', [[4, 6], [3, 6]], 'B', '28/15/9/14|4|0/0/0/0|2/4/2/3|B2', '沿 (4,6)→(3,6) 移动；对位于 (2,6) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R3-B', 'B', [2, 6], 'SKE', undefined, 'M', '28/10/8/14|4|0/0/0/0|2/4/4/3|B1', '对位于 (2,7) 的法师（unit_2）使用短刀攻击；结束回合。'),
        row('R3-M', 'M', [2, 7], 'SMKE', [[3, 7]], 'A', '28/10/8/11|1|0/0/0/0|2/3/4/3|B1,A2', '沿 (3,7) 移动；对位于 (7,5) 的哥布林弓手（unit_4）使用火焰术；结束回合。'),
        row('R3-A', 'A', [7, 5], 'SKE', undefined, 'M', '28/3/8/10|1|0/0/0/0|2/3/4/4|B1,A1', '对位于 (3,7) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R4-W', 'W', [3, 6], 'SKE', undefined, 'B', '28/3/0/10|1|0/0/0/0|4/3/4/4|A1', '对位于 (2,6) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R4-B', 'B', [2, 6], 'P', undefined, undefined, '28/3/0/10|1|0/0/0/0|4/3/4/4|A1', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R4-M', 'M', [3, 7], 'SME', [[2, 7], [1, 7], [0, 7]], undefined, '28/3/0/10|1|0/1/0/0|4/1/4/4|A1', '沿 (2,7)→(1,7)→(0,7) 移动；结束回合。'),
        row('R4-A', 'A', [7, 5], 'SMKE', [[6, 5], [5, 5]], 'M', '28/0/0/9|1|0/1/0/0|4/1/4/2|', '沿 (6,5)→(5,5) 移动；对位于 (0,7) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R5-W', 'W', [3, 6], 'SMKE', [[3, 5], [4, 5]], 'A', '28/0/0/2|1|0/1/0/0|2/1/4/2|', '沿 (3,5)→(4,5) 移动；对位于 (5,5) 的哥布林弓手（unit_4）使用长剑攻击；结束回合。'),
        row('R5-B', 'B', [2, 6], 'P', undefined, undefined, '28/0/0/2|1|0/1/0/0|2/1/4/2|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R5-M', 'M', [0, 7], 'P', undefined, undefined, '28/0/0/2|1|0/1/0/0|2/1/4/2|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R5-A', 'A', [5, 5], 'SMKE', [[5, 6], [5, 7]], 'W', '28/0/0/2|1|0/1/0/0|2/1/4/2|', '沿 (5,6)→(5,7) 移动；对位于 (4,5) 的战士（unit_1）使用短弓射击；结束回合。'),
        row('R6-W', 'W', [4, 5], 'SMK', [[4, 6], [5, 6]], 'A', '28/0/0/0|1|0/1/0/0|2/1/4/2|', '沿 (4,6)→(5,6) 移动；对位于 (5,7) 的哥布林弓手（unit_4）使用长剑攻击；在本次技能内确认胜负并结束战斗。'),
    ];
    const attacks: Attack[] = [
        ['R1-W', 7, 4, 4, 2, 8], ['R1-B', 5, 3, 3, 1, 6], ['R1-M', 6, 4, 2, 2, 6],
        ['R2-W', 17, 4, 5, 2, 8], ['R2-B', 5, 3, 3, 1, 6], ['R2-M', 16, 4, 2, 2, 6], ['R2-A', 14, 3, 2, 1, 6],
        ['R3-W', 3, 4, 4, 2, 8], ['R3-B', 10, 3, 4, 1, 6], ['R3-M', 10, 4, 1, 2, 6], ['R3-A', 17, 3, 6, 1, 6],
        ['R4-W', 12, 4, 7, 2, 8], ['R4-A', 16, 3, 3, 1, 6], ['R5-W', 10, 4, 5, 2, 8], ['R5-A', 9, 3, 2, 1, 6], ['R6-W', 14, 4, 3, 2, 8],
    ].map(([prefix, hit, hitMod, damage, damageMod, sides]) => {
        const attack = { prefix: String(prefix), hit: Number(hit), hitMod: Number(hitMod), damage: Number(damage), damageMod: Number(damageMod), sides: Number(sides), hitSource: 'historical', damageSource: 'historical' };
        const total = attack.hit + attack.hitMod;
        const hitResult = attack.hit !== 1 && (attack.hit === 20 || total >= AC[rows.find(item => item.prefix === attack.prefix)!.target!]);
        if (!hitResult) attack.damageSource = 'historical-unused-filled';
        return attack;
    });
    return { sceneId: 'G1', publicTitle: 'G1', rules: RULES, provenance: 'G1 保留历史命中骰和命中后的伤害骰；六次未命中伤害是补定弃用值。', ...simulate('G1', rows, attacks) };
}

// G2 的规范化重建。
function g2(): GoblinScene {
    const rows = [
        row('R1-W', 'W', [3, 4], 'SMKE', [[4, 4]], 'B', '28/18/11/14|10|0/0/0/0|3/0/0/0|', '沿 (4,4) 移动；对位于 (5,4) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R1-B', 'B', [5, 4], 'SKE', undefined, 'W', '22/18/11/14|10|0/0/0/0|3/0/4/0|', '对位于 (4,4) 的战士（unit_1）使用短刀攻击；结束回合。'),
        row('R1-M', 'M', [2, 5], 'SKE', undefined, 'B', '22/18/8/14|7|0/0/0/0|3/4/4/0|B2', '对位于 (5,4) 的哥布林打手（unit_3）使用火焰术；结束回合。'),
        row('R1-A', 'A', [8, 2], 'SMKE', [[8, 3], [8, 4], [7, 4]], 'M', '22/18/8/14|7|0/0/0/0|3/4/4/1|B2', '沿 (8,3)→(8,4)→(7,4) 移动；对位于 (2,5) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R2-W', 'W', [4, 4], 'SKE', undefined, 'B', '22/18/8/14|7|0/0/0/0|4/4/4/1|B2', '对位于 (5,4) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R2-B', 'B', [5, 4], 'SKE', undefined, 'W', '22/18/7/14|7|0/0/0/0|4/4/4/1|B1', '对位于 (4,4) 的战士（unit_1）使用短刀攻击；结束回合。'),
        row('R2-M', 'M', [2, 5], 'SKE', undefined, 'B', '22/18/3/14|4|0/0/0/0|4/4/4/1|B2', '对位于 (5,4) 的哥布林打手（unit_3）使用火焰术；结束回合。'),
        row('R2-A', 'A', [7, 4], 'SKE', undefined, 'M', '22/11/3/14|4|0/0/0/0|4/4/4/4|B2', '对位于 (2,5) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R3-W', 'W', [4, 4], 'SKE', undefined, 'B', '22/11/3/14|4|0/0/0/0|4/4/4/4|B2', '对位于 (5,4) 的哥布林打手（unit_3）使用长剑攻击；结束回合。'),
        row('R3-B', 'B', [5, 4], 'SKE', undefined, 'W', '16/11/2/14|4|0/0/0/0|4/4/4/4|B1', '对位于 (4,4) 的战士（unit_1）使用短刀攻击；结束回合。'),
        row('R3-M', 'M', [2, 5], 'SKE', undefined, 'B', '16/11/0/14|1|0/0/0/0|4/4/4/4|', '对位于 (5,4) 的哥布林打手（unit_3）使用火焰术；结束回合。'),
        row('R3-A', 'A', [7, 4], 'SKE', undefined, 'M', '16/4/0/14|1|0/0/0/0|4/4/4/4|', '对位于 (2,5) 的法师（unit_2）使用短弓射击；结束回合。'),
        row('R4-W', 'W', [4, 4], 'SME', [[5, 4], [6, 4], [6, 3]], undefined, '16/4/0/14|1|1/0/0/0|1/4/4/4|', '沿 (5,4)→(6,4)→(6,3) 移动；结束回合。'),
        row('R4-B', 'B', [5, 4], 'P', undefined, undefined, '16/4/0/14|1|1/0/0/0|1/4/4/4|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R4-M', 'M', [2, 5], 'SME', [[1, 5], [0, 5]], undefined, '16/4/0/14|1|1/1/0/0|1/2/4/4|', '沿 (1,5)→(0,5) 移动；结束回合。'),
        row('R4-A', 'A', [7, 4], 'SMKE', [[7, 3], [8, 3], [8, 2]], 'W', '11/4/0/14|1|1/1/0/0|1/2/4/0|', '沿 (7,3)→(8,3)→(8,2) 移动；对位于 (6,3) 的战士（unit_1）使用短弓射击；结束回合。'),
        row('R5-W', 'W', [6, 3], 'SMKE', [[7, 3], [7, 2]], 'A', '11/4/0/14|1|0/1/0/0|1/2/4/0|', '沿 (7,3)→(7,2) 移动；对位于 (8,2) 的哥布林弓手（unit_4）使用长剑攻击；结束回合。'),
        row('R5-B', 'B', [5, 4], 'P', undefined, undefined, '11/4/0/14|1|0/1/0/0|1/2/4/0|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R5-M', 'M', [0, 5], 'SE', undefined, undefined, '11/4/0/14|1|0/1/0/0|1/4/4/0|', '原地待命，不使用技能；结束回合。'),
        row('R5-A', 'A', [8, 2], 'SMKE', [[8, 3]], 'W', '6/4/0/14|1|0/1/0/0|1/4/4/3|', '沿 (8,3) 移动；对位于 (7,2) 的战士（unit_1）使用短弓射击；结束回合。'),
        row('R6-W', 'W', [7, 2], 'SMKE', [[8, 2]], 'A', '6/4/0/10|1|0/1/0/0|3/4/4/3|', '沿 (8,2) 移动；对位于 (8,3) 的哥布林弓手（unit_4）使用长剑攻击；结束回合。'),
        row('R6-B', 'B', [5, 4], 'P', undefined, undefined, '6/4/0/10|1|0/1/0/0|3/4/4/3|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R6-M', 'M', [0, 5], 'SE', undefined, undefined, '6/4/0/10|1|0/1/0/0|3/4/4/3|', '原地待命，不使用技能；结束回合。'),
        row('R6-A', 'A', [8, 3], 'SMKE', [[9, 3]], 'W', '6/4/0/10|1|0/1/0/0|3/4/4/3|', '沿 (9,3) 移动；对位于 (8,2) 的战士（unit_1）使用短弓射击；结束回合。'),
        row('R7-W', 'W', [8, 2], 'SMKE', [[8, 3]], 'A', '6/4/0/5|1|0/1/0/0|3/4/4/3|', '沿 (8,3) 移动；对位于 (9,3) 的哥布林弓手（unit_4）使用长剑攻击；结束回合。'),
        row('R7-B', 'B', [5, 4], 'P', undefined, undefined, '6/4/0/5|1|0/1/0/0|3/4/4/3|', '已倒地，跳过该角色全部阶段，不恢复资源。'),
        row('R7-M', 'M', [0, 5], 'SE', undefined, undefined, '6/4/0/5|1|0/1/0/0|3/4/4/3|', '原地待命，不使用技能；结束回合。'),
        row('R7-A', 'A', [9, 3], 'SMKE', [[9, 2]], 'W', '1/4/0/5|1|0/1/0/0|3/4/4/3|', '沿 (9,2) 移动；对位于 (8,3) 的战士（unit_1）使用短弓射击；结束回合。'),
        row('R8-W', 'W', [8, 3], 'SMK', [[8, 2]], 'A', '1/4/0/0|1|0/1/0/0|3/4/4/3|', '沿 (8,2) 移动；对位于 (9,2) 的哥布林弓手（unit_4）使用长剑攻击；在本次技能内确认胜负并结束战斗。'),
    ];
    const recordedHits = new Set(['R1-A', 'R2-W', 'R2-B', 'R3-W', 'R5-W', 'R6-A']);
    const overflow = new Set(['R3-M', 'R8-W']);
    const attacks: Attack[] = [
        ['R1-W', 14, 4, 7, 2, 8], ['R1-B', 14, 3, 5, 1, 6], ['R1-M', 14, 4, 1, 2, 6], ['R1-A', 1, 3, 2, 1, 6],
        ['R2-W', 5, 4, 3, 2, 8], ['R2-B', 8, 3, 2, 1, 6], ['R2-M', 16, 4, 2, 2, 6], ['R2-A', 14, 3, 6, 1, 6],
        ['R3-W', 4, 4, 3, 2, 8], ['R3-B', 14, 3, 5, 1, 6], ['R3-M', 14, 4, 2, 2, 6], ['R3-A', 14, 3, 6, 1, 6],
        ['R4-A', 14, 4, 4, 1, 6], ['R5-W', 3, 4, 3, 2, 8], ['R5-A', 14, 3, 4, 1, 6], ['R6-W', 14, 4, 2, 2, 8],
        ['R6-A', 9, 3, 2, 1, 6], ['R7-W', 14, 4, 3, 2, 8], ['R7-A', 14, 3, 4, 1, 6], ['R8-W', 14, 4, 3, 2, 8],
    ].map(([prefix, hit, hitMod, damage, damageMod, sides]) => {
        const key = String(prefix);
        const target = rows.find(item => item.prefix === key)!.target!;
        const attack = { prefix: key, hit: Number(hit), hitMod: Number(hitMod), damage: Number(damage), damageMod: Number(damageMod), sides: Number(sides), hitSource: recordedHits.has(key) ? 'recorded' : 'reconstructed', damageSource: 'recorded' };
        const total = attack.hit + attack.hitMod;
        const hitResult = attack.hit !== 1 && (attack.hit === 20 || total >= AC[target]);
        if (!hitResult) attack.damageSource = 'reconstructed-unused';
        else if (overflow.has(key)) attack.damageSource = 'reconstructed-overflow';
        return attack;
    });
    return {
        sceneId: 'G2', publicTitle: 'G2', rules: RULES,
        provenance: 'G2 是有明确来源和补定数据的规范化重建，不是逐工具历史回放。',
        ...simulate('G2', rows, attacks),
    };
}

// 两场完整战斗。构建时即核对检查点。
export const GOBLIN_SCENES: readonly GoblinScene[] = [g1(), g2()];

// 创建与源遭遇相同的初始世界。
export function createGoblinWorld(): World {
    return createGoblinAmbush().world;
}
