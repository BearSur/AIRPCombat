import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '@earendil-works/pi-schema';
import { baseEncounterSchema, createCustomEncounter, customEncounterSchema } from './createCustomEncounter.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createDynamicEntitiesPlugin } from '../plugins/dynamicEntities/index.js';

type Input = Parameters<typeof createCustomEncounter>[0];
const stats = { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10,
    armorClass: 10, speedCells: 4 };
function input(): Input {
    return { title: '守城', mapId: 'camp', units: ['旅人', '卫兵', '首领'].map((name, i) => ({
        name, unitKey: 'u' + i, teamId: i ? '守军' : '旅人', controller: i ? 'agent' : 'player',
        position: { x: i, y: 1 }, stats, hp: { max: 10 }, skills: [],
    })) };
}
const spec = { name: '赤牙', unitKeys: ['u1'] };

test('编组按键优先、唯一名称回退，清理档案并省略空字段', () => {
    const setup = input();
    setup.units[1]!.unitKey = '首领';
    setup.decisionAgents = [
        { ...spec, unitKeys: ['首领'], persona: ' 急躁 ', battleGoal: ' 守城 ',
            relationships: [' ', ' 保护首领 '], catchphrases: [' 守住！ '] },
        { name: '头领', agentKey: 'boss', unitKeys: ['u2'], battleGoal: ' ', catchphrases: [''] },
    ];
    const encounter = createCustomEncounter(setup);
    assert.deepEqual(encounter.decisionAgents, [
        { name: '赤牙', id: 'da_1', unitIds: [encounter.world.units[1]!.id],
            profile: { persona: '急躁', battleGoal: '守城', relationships: ['保护首领'], catchphrases: ['守住！'] } },
        { name: '头领', id: 'boss', unitIds: [encounter.world.units[2]!.id] },
    ]);
    setup.units[1]!.unitKey = 'u1';
    setup.decisionAgents[0]!.unitKeys = ['卫兵'];
    assert.deepEqual(createCustomEncounter(setup).decisionAgents, encounter.decisionAgents);
    assert.equal('decisionAgents' in createCustomEncounter(input()), false);
    assert.equal('decisionAgents' in createCustomEncounter({ ...input(), decisionAgents: [] }), false);
});

test('拒绝超限、玩家、重复归属、重名、未知引用与重复 AI 标识', () => {
    function rejects(groups: Input['decisionAgents'], reason: RegExp) {
        assert.throws(() => createCustomEncounter({ ...input(), decisionAgents: groups }), reason);
    }
    rejects(Array(4).fill(spec), /最多 3/);
    rejects([{ ...spec, unitKeys: ['旅人'] }], /玩家单位/);
    rejects([spec, { ...spec, unitKeys: ['卫兵'] }], /重复归属/);
    rejects([{ ...spec, unitKeys: ['u1', '卫兵'] }], /重复归属/);
    rejects([{ ...spec, unitKeys: ['路人'] }], /未知单位/);
    rejects([spec, { ...spec, agentKey: 'da_1' }], /重复的决策 AI 标识/);
    const setup = input();
    setup.units[2]!.name = '卫兵';
    assert.throws(() => createCustomEncounter({ ...setup, decisionAgents: [{ ...spec, unitKeys: ['卫兵'] }] }), /重名/);
});

test('两种开局 schema 均约束编组、标识、引用及档案列表', () => {
    const setup = input();
    for (const schema of [baseEncounterSchema, customEncounterSchema]) {
        const { check } = compile(schema);
        assert.ok(check({ ...setup, decisionAgents: [spec] }));
        for (const groups of [Array(4).fill(spec), [{ ...spec, name: ' ' }], [{ ...spec, agentKey: '' }],
            [{ ...spec, unitKeys: [] }], [{ ...spec, unitKeys: [' '] }], [{ ...spec, relationships: Array(7).fill('a') }],
            [{ ...spec, catchphrases: Array(7).fill('a') }]]) {
            assert.equal(check({ ...setup, decisionAgents: groups }), false);
        }
    }
});

test('开局 balanceScale 原样透传到世界状态与动态实体锻造器', async () => {
    const scale = { baseHp: 24, expectedDamage: 8, baseDC: 13, note: '低魔 3 级遭遇' };
    for (const schema of [baseEncounterSchema, customEncounterSchema]) {
        const { check } = compile(schema);
        assert.ok(check({ ...input(), balanceScale: scale }));
        assert.equal(check({ ...input(), balanceScale: { ...scale, expectedDamage: 0 } }), false);
    }

    let forgePrompt = '';
    const plugin = createDynamicEntitiesPlugin({
        forgeAgentFactory: (_sys, tools) => ({
            toolExecution: 'sequential',
            abort() {},
            finishTurn: () => ({ action: 'end' }),
            async prompt(message) {
                forgePrompt = String(message);
                await tools[0]!.execute('submit', {
                    units: [{
                        blueprintKey: 'mimic', name: '宝箱怪', stats, hp: { max: 22 }, skills: [],
                    }],
                });
            },
        }),
    });

    const encounter = createCustomEncounter({ ...input(), balanceScale: scale }, undefined, [plugin]);
    assert.deepEqual(encounter.world.balanceScale, scale);

    const viewText = (await createGetWorldStateTool(encounter.world).execute('gm', {})).content[0] as { text: string };
    assert.deepEqual(JSON.parse(viewText.text).balanceScale, scale);

    const forge = encounter.world.pluginHost.collectExternalTools(encounter.world).find(t => t.tool.name === 'forge_blueprints')!;
    await forge.tool.execute('forge', { requests: [{ kind: 'unit', brief: '宝箱怪', powerHint: '主力级' }] });
    const parsedForge = JSON.parse(forgePrompt);
    assert.deepEqual(parsedForge.balanceScale, scale);
    assert.equal(parsedForge.requests[0].brief, '宝箱怪');
});
