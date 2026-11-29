import { compile } from '@earendil-works/pi-schema';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter, customEncounterSchema } from '../Battle/encounters/createCustomEncounter.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import { WorldSnapshot } from '../Battle/World/WorldSnapshot.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from './battlePageSession.js';
import type { ActionTarget } from './battlePageSession.js';

type UnitInput = Parameters<typeof createCustomEncounter>[0]['units'][number];
type ExtraUnit = Pick<UnitInput, 'name' | 'position'> & Partial<Pick<UnitInput, 'hp'>>;

function encounterInput(unitOverrides: Partial<UnitInput> = {}, extraUnits: ExtraUnit[] = []): Parameters<typeof createCustomEncounter>[0] {
    const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
        wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
    return {
        title: '战术动作测试', mapId: 'camp', units: [
            { name: '旅人', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 },
                stats, hp: { max: 10 }, skills: [], ...unitOverrides },
            { name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, stats, hp: { max: 10 }, skills: [] },
            ...extraUnits.map((unit): UnitInput => ({
                teamId: '守卫', controller: 'agent', stats, hp: { max: 10 }, skills: [], ...unit,
            })),
        ],
    };
}

function createEncounter(unitOverrides: Partial<UnitInput> = {}) {
    return createCustomEncounter(encounterInput(unitOverrides));
}

function createActionFixture(unitOverrides: Partial<UnitInput> = {}, extraUnits: ExtraUnit[] = []) {
    const encounter = createCustomEncounter(encounterInput(unitOverrides, extraUnits));
    const [player, enemy] = encounter.world.units;
    assert.ok(player && enemy);
    const flow = new BattleFlow(encounter.world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('turn_start');
    const prompts: string[] = [];
    const session = new BattlePageSession(encounter, {
        agent: {
            state: {}, toolExecution: 'sequential',
            async prompt(input) { prompts.push(input); },
            abort() {},
        },
    });
    const act = (kind: 'defend' | 'focus' | 'retreat', target: ActionTarget = { kind: 'self' }) => {
        const skill = player.skills.find(skill => skill.kind === kind);
        assert.ok(skill);
        return session.act(session.view.revision, { kind: 'skill', skillId: skill.id, target });
    };
    return { act, player, enemy, prompts, session, world: encounter.world };
}

function badRequest(message: string) {
    return (error: unknown) => error instanceof WebBattleError && error.status === 400 && error.message === message;
}

test('网页解析延迟行动并生成仅调用 delay_turn 的玩家指令，状态返回独立列表', async () => {
    const { session, prompts, player, enemy, world } = createActionFixture();
    const action = parseBattleAction({ kind: 'delayTurn' });
    assert.deepEqual(action, { kind: 'delayTurn' });
    assert.deepEqual(session.view.delayedUnitIds, []);
    await session.act(session.view.revision, action);
    assert.equal(prompts.length, 1);
    const instruction = `${player.name}（${player.id}）选择延迟行动。仅通过 execute_operations 调用 delay_turn 将本角色移至本轮末尾，随后按规则继续自动结算，直到下一个需要玩家输入的回合或战斗结束。`;
    assert.ok(prompts[0]?.includes(instruction));

    new BattleFlow(world).delayCurrentTurn();
    const view = session.view;
    assert.deepEqual(view.turnOrder, [enemy.id, player.id]);
    assert.deepEqual(view.delayedUnitIds, [player.id]);
    view.delayedUnitIds.length = 0;
    assert.deepEqual(session.view.delayedUnitIds, [player.id]);
});

test('网页以 400 拒绝不符合延迟条件的请求，且不会请求 Agent', async () => {
    const { session, prompts, player, enemy, world } = createActionFixture();
    const delay = () => session.act(session.view.revision, { kind: 'delayTurn' });
    for (const key of ['ACTION', 'BONUS_ACTION', 'MOVE']) {
        const resource = player.resources[key]!;
        resource.current -= 1;
        await assert.rejects(delay(), badRequest('本回合已执行过行动或移动，无法延迟行动'));
        resource.current += 1;
    }
    enemy.resources.HP!.current = 0;
    await assert.rejects(delay(), badRequest('当前角色已是本轮最后一位可行动单位，无法继续延迟'));
    world.battleState.delayedUnitIds = [player.id];
    await assert.rejects(delay(), badRequest('当前角色本轮已经延迟过行动'));
    player.resources.HP!.current = 0;
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    player.resources.HP!.current = 1;
    world.battleState.phase = 'turn_start';
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    world.battleState.phase = 'acting';
    world.battleState.turnIndex = 1;
    enemy.resources.HP!.current = 1;
    await assert.rejects(delay(), badRequest('当前阶段不接受玩家行动'));
    assert.deepEqual(prompts, []);
});

test('开局拒绝重复资源键、标准资源冲突和超过上限的当前值', () => {
    const ammo = { key: 'ammo', name: '弹药', current: 1, max: 3 };
    assert.throws(() => createEncounter({ customResources: [ammo, ammo] }), /ammo.*重复/);
    for (const key of ['HP', 'MP', 'SP', 'MOVE', 'ACTION', 'BONUS_ACTION', 'REACTION']) {
        assert.throws(() => createEncounter({ customResources: [{ ...ammo, key }] }), /与系统资源冲突/);
    }
    assert.throws(() => createEncounter({ customResources: [{ ...ammo, current: 4 }] }), /不能超过 max/);
});

test('开局拒绝叠层超过上限的目录与自定义状态', () => {
    const invalidStacks = { remainingRounds: 1, stacks: 3, maxStacks: 2 };
    assert.throws(() => createEncounter({
        initialBuffs: [{ kind: 'catalog', definitionId: 'slowed', ...invalidStacks }],
    }), /stacks 不能超过 maxStacks/);
    assert.throws(() => createEncounter({
        initialBuffs: [{ kind: 'custom', name: '灼烧', description: '燃烧', effect: '扣血', ...invalidStacks }],
    }), /stacks 不能超过 maxStacks/);
});

for (const [kind, name] of [['defend', '防御'], ['focus', '蓄力'], ['retreat', '撤退']] as const) {
    test(`${name}拒绝其他单位和格子目标，接受两种自身目标`, async () => {
        const { act, player, enemy, prompts, session } = createActionFixture();
        const invalidTarget = badRequest(`${name}只能对自身使用`);
        await assert.rejects(act(kind, { kind: 'unit', unitId: enemy.id }), invalidTarget);
        await assert.rejects(act(kind, { kind: 'cell', x: 1, y: 1 }), invalidTarget);
        assert.equal(prompts.length, 0);

        await act(kind);
        await act(kind, { kind: 'unit', unitId: player.id });
        assert.equal(prompts.length, 2);
        assert.equal(prompts[0], prompts[1]);
        assert.match(prompts[0] ?? '', new RegExp(`${player.id}.*${name}.*kind=${kind}`));
        assert.equal(session.view.error, undefined);
        assert.equal(session.view.currentUnitId, player.id);
        assert.equal(session.view.phase, 'acting');
    });
}

test('防御和撤退校验 ACTION，并将各自的扣费和结算规则交给 Agent', async () => {
    const { act, player, prompts } = createActionFixture();
    delete player.resources.BONUS_ACTION;
    const action = player.resources.ACTION!;
    action.current = 0;
    const noAction = badRequest('本回合没有可用的动作');
    await assert.rejects(act('defend'), noAction);
    await assert.rejects(act('retreat'), noAction);
    assert.equal(prompts.length, 0);

    action.current = 1;
    await act('defend');
    await act('retreat');
    assert.match(prompts[0] ?? '', /扣除 1 ACTION.*add_buff.*definitionId=defending.*remainingRounds: 1.*turn_start.*保持当前回合/);
    assert.match(prompts[1] ?? '', /扣除 1 ACTION.*ZOC.*周围无存活敌方.*脱离战斗.*敏捷最高.*1d20 \+ 敏捷调整值.*保持当前回合.*finish_battle/);
});

test('蓄力要求附赠动作和未消耗移动，允许缺少 MOVE 的单位使用', async () => {
    const { act, player, prompts } = createActionFixture();
    delete player.resources.ACTION;
    const bonusAction = player.resources.BONUS_ACTION!;
    const move = player.resources.MOVE!;
    bonusAction.current = 0;
    await assert.rejects(act('focus'), badRequest('本回合没有可用的附赠动作'));
    bonusAction.current = 1;
    move.current = move.max - 1;
    await assert.rejects(act('focus'), badRequest('本回合已移动，无法蓄力'));
    assert.equal(prompts.length, 0);

    move.current = move.max;
    await act('focus');
    delete player.resources.MOVE;
    await act('focus');
    assert.equal(prompts.length, 2);
    for (const prompt of prompts) {
        assert.match(prompt, /扣除 1 BONUS_ACTION.*剩余 MOVE 扣至 0.*add_buff.*definitionId=focused.*remainingRounds: 1.*保持当前回合/);
    }
});

test('技能视图透出冷却和次数，冷却中与次数耗尽时拒绝施放', async () => {
    const { player, enemy, prompts, session } = createActionFixture({
        skills: [{
            name: '火焰术', type: '主动', description: '施放火焰', target: '敌人', range: '3 格', cost: '1 ACTION',
            effect: '造成火焰伤害', cooldownRounds: 3, remainingCooldown: 3, maxUses: 2, remainingUses: 1,
        }],
    });
    const skill = player.skills[0]!;
    const view = session.view.units[0]!.skills[0]!;
    const { cooldownRounds, remainingCooldown, maxUses, remainingUses } = view;
    assert.deepEqual({ cooldownRounds, remainingCooldown, maxUses, remainingUses }, {
        cooldownRounds: 3, remainingCooldown: 2, maxUses: 2, remainingUses: 1,
    });
    const cast = () => session.act(session.view.revision, {
        kind: 'skill', skillId: skill.id, target: { kind: 'unit', unitId: enemy.id },
    });
    await assert.rejects(cast(), badRequest('「火焰术」仍在冷却中（剩余 2 回合）'));
    skill.remainingCooldown = 0;
    skill.remainingUses = 0;
    await assert.rejects(cast(), badRequest('「火焰术」本场使用次数已耗尽'));
    assert.equal(prompts.length, 0);

    skill.remainingUses = 1;
    await cast();
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /使用「火焰术」.*保持当前回合。施放后请在同一 operation 中使用 update_skill_state 写入冷却并扣减剩余次数。/);
});

test('基础战术动作的指令支持只有剩余次数的技能，并保留普通技能指令', async () => {
    const { act, player, prompts } = createActionFixture();
    const defend = player.skills.find(skill => skill.kind === 'defend')!;
    defend.remainingUses = 1;
    await act('defend');
    assert.match(prompts[0]!, /扣除 1 ACTION.*add_buff.*update_skill_state 扣减剩余次数。/);
    await act('focus');
    assert.doesNotMatch(prompts[1]!, /update_skill_state/);
});

type AreaTargeting = Extract<ActionTargeting, { mode: 'area' | 'self' }>;

function areaSkill(targeting: AreaTargeting): UnitInput['skills'][number] {
    return {
        name: '范围法术', type: '主动', description: '影响覆盖区内的角色',
        target: '范围内角色', range: '格子', cost: '1 ACTION', effect: '造成伤害', targeting,
    };
}

const areaUnits = [
    { name: '前方', position: { x: 3, y: 1 } },
    { name: '斜前方', position: { x: 2, y: 2 } },
    { name: '侧方', position: { x: 1, y: 2 } },
    { name: '倒下', position: { x: 3, y: 2 }, hp: { max: 10, current: 0 } },
];

function createAreaFixture(targeting: AreaTargeting) {
    const fixture = createActionFixture({ skills: [areaSkill(targeting)] }, areaUnits);
    for (const row of fixture.world.battleMap.grids) {
        for (const grid of row) grid.height = 0;
    }
    const { player, session } = fixture;
    const skill = player.skills[0]!;
    assert.deepEqual(session.view.units[0]!.skills[0]!.targeting, targeting);
    return {
        ...fixture,
        cast: (target: ActionTarget) => session.act(session.view.revision, { kind: 'skill', skillId: skill.id, target }),
    };
}

function coveredNames(prompt: string): string[] {
    const coverage = prompt.match(/范围内的存活单位：([^。]+)。/)?.[1];
    assert.ok(coverage, prompt);
    if (coverage === '无') return [];
    return coverage.split('、').map(unit => unit.split('（')[0]!);
}

for (const { shape, origin, label, start, covered } of [
    { shape: 'line', origin: undefined, label: '直线', start: '自身出发', covered: ['守卫', '前方'] },
    { shape: 'cone', origin: 'target', label: '锥形', start: '目标点延伸', covered: ['守卫', '前方'] },
    { shape: 'sector', origin: 'self', label: '扇形', start: '自身出发', covered: ['守卫', '斜前方', '前方'] },
] as const) {
    test(`${label}拒绝自身格并将方向、起点与准确的覆盖单位交给 Agent`, async () => {
        const { cast, player, prompts } = createAreaFixture({ mode: 'area', shape, radius: 2, origin });
        const invalid = badRequest('方向型范围技能不能选择自身所在格，请指定目标方向格');
        await assert.rejects(cast({ kind: 'cell', x: 1, y: 1 }), invalid);
        await assert.rejects(cast({ kind: 'self' }), invalid);
        await assert.rejects(cast({ kind: 'unit', unitId: player.id }), invalid);
        assert.equal(prompts.length, 0);

        await cast({ kind: 'cell', x: 2, y: 1 });
        assert.equal(prompts.length, 1);
        assert.match(prompts[0]!, /以位置 \(2, 1\) 为方向格/);
        const startX = origin === 'target' ? 2 : 1;
        assert.match(prompts[0]!, new RegExp(`起点为${start}：位置 \\(${startX}, 1\\).*${label}`));
        assert.deepEqual(coveredNames(prompts[0]!), covered);
    });
}

test('自身环形只覆盖周围一圈存活单位，排除施放者', async () => {
    const { cast, prompts } = createAreaFixture({ mode: 'self', shape: 'ring', radius: 1 });
    await cast({ kind: 'self' });
    assert.match(prompts[0]!, /对自身使用.*中心位置 \(1, 1\).*内半径 1 格、外半径 1 格的环形/);
    assert.deepEqual(coveredNames(prompts[0]!), ['守卫', '斜前方', '侧方']);
});

test('点选范围中心的旧式圆形保持原有说明，环形移除圆心单位', async () => {
    const circle = createAreaFixture({ mode: 'area', radius: 1 });
    const target = { kind: 'cell', x: 2, y: 1 } as const;
    await circle.cast(target);
    assert.match(circle.prompts[0]!, /以位置 \(2, 1\) 为中心.*中心位置 \(2, 1\).*3D 1-2-1 半径 1 格范围/);
    assert.deepEqual(coveredNames(circle.prompts[0]!), ['守卫', '旅人', '前方', '斜前方', '侧方']);
    const ring = createAreaFixture({ mode: 'area', shape: 'ring', radius: 1 });
    await ring.cast(target);
    assert.match(ring.prompts[0]!, /以位置 \(2, 1\) 为中心.*内半径 1 格、外半径 1 格的环形/);
    assert.deepEqual(coveredNames(ring.prompts[0]!), ['旅人', '前方', '斜前方', '侧方']);
});

test('开局 Schema 接受所有范围配置并拒绝不合法的字段值', () => {
    const { check } = compile(customEncounterSchema);
    const accepts = (targeting: AreaTargeting) => check(encounterInput({ skills: [areaSkill(targeting)] }));
    assert.equal(accepts({ mode: 'area', radius: 1 }), true);
    assert.equal(accepts({ mode: 'self', shape: 'ring', radius: 2, innerRadius: 1 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'line', radius: 3, width: 3, origin: 'target' }), true);
    assert.equal(accepts({ mode: 'area', shape: 'cone', radius: 2, angleDegrees: 60.5 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 360 }), true);
    assert.equal(accepts({ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 0 }), false);
    assert.equal(accepts({ mode: 'area', shape: 'line', radius: 2, width: 2.5 }), false);
});

test('开局拒绝非法技能和物品范围，并说明出错字段', () => {
    for (const [targeting, message] of [
        [{ mode: 'area', shape: 'ring', radius: 2, innerRadius: 3 }, /技能「范围法术」.*innerRadius 不能超过 radius/],
        [{ mode: 'area', shape: 'ring', radius: 2, innerRadius: 0 }, /innerRadius 必须是正整数/],
        [{ mode: 'area', shape: 'line', radius: 2, width: 0 }, /width 必须是正整数/],
        [{ mode: 'area', shape: 'circle', radius: 1.5 }, /radius 必须是正整数/],
        [{ mode: 'area', shape: 'cone', radius: 2, angleDegrees: 0 }, /angleDegrees 必须大于 0/],
        [{ mode: 'area', shape: 'sector', radius: 2, angleDegrees: 361 }, /angleDegrees.*不超过 360 度/],
    ] as const) {
        assert.throws(() => createEncounter({ skills: [areaSkill(targeting)] }), message);
    }
    assert.throws(() => createEncounter({
        items: [{
            kind: 'custom', name: '环形道具', description: '影响周围单位',
            targeting: { mode: 'self', shape: 'ring', radius: 1, innerRadius: 2 },
        }],
    }), /物品「环形道具」.*innerRadius 不能超过 radius/);
});

test('WorldSnapshot 恢复技能和物品的范围配置，且运行时配置独立于开局输入', () => {
    const targeting = { mode: 'area', shape: 'line', radius: 2, width: 3, origin: 'target' } as const;
    const input = { ...targeting, radius: 2 };
    const { world } = createEncounter({
        skills: [areaSkill(input)],
        items: [{ kind: 'custom', name: '范围道具', description: '影响覆盖区', targeting: input }],
    });
    const { skills: [skill], items: [item] } = world.units[0]!;
    assert.ok(skill && item);
    const snapshot = new WorldSnapshot(world);
    assert.ok(Object.isFrozen(skill.targeting) && Object.isFrozen(item.targeting));
    input.radius = 3;
    assert.deepEqual(skill.targeting, targeting);
    assert.deepEqual(item.targeting, targeting);
    skill.targeting = { mode: 'unit' };
    delete item.targeting;
    snapshot.restore();
    assert.deepEqual(skill.targeting, targeting);
    assert.deepEqual(item.targeting, targeting);
});
