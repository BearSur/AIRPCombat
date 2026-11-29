import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createCustomEncounter } from '../Battle/encounters/createCustomEncounter.js';
import { BattlePageSession, WebBattleError } from './battlePageSession.js';
import type { ActionTarget } from './battlePageSession.js';

type UnitInput = Parameters<typeof createCustomEncounter>[0]['units'][number];

function createEncounter(unitOverrides: Partial<UnitInput> = {}) {
    const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10,
        wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 };
    return createCustomEncounter({
        title: '战术动作测试', mapId: 'camp', units: [
            { name: '旅人', teamId: '旅人', controller: 'player', position: { x: 1, y: 1 },
                stats, hp: { max: 10 }, skills: [], ...unitOverrides },
            { name: '守卫', teamId: '守卫', controller: 'agent', position: { x: 2, y: 1 }, stats, hp: { max: 10 }, skills: [] },
        ],
    });
}

function createActionFixture(unitOverrides: Partial<UnitInput> = {}) {
    const encounter = createEncounter(unitOverrides);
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
    return { act, player, enemy, prompts, session };
}

function badRequest(message: string) {
    return (error: unknown) => error instanceof WebBattleError && error.status === 400 && error.message === message;
}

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
