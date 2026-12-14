import { assistantSystemPromptGroups, buildAssistantRulesPrompt, buildAssistantSystemPrompt } from './assistantSystemPrompt.js';
import { buildBattleStepPrompt } from './battleStepPrompt.js';
import {
    getBuiltinPromptPresets,
    getDefaultPromptTemplates,
    isPromptAgentRole,
    compactPromptPresetOverrides,
    previewSystemPrompt,
} from './promptCustomization.js';
import { buildForgeAgentPrompt } from './forgeAgentPrompt.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { buildDecisionAgentRulesPrompt, buildDecisionAgentSystemPrompt, decisionAgentSystemPromptGroups } from './decisionAgentSystemPrompt.js';
import type { PromptAgentRole, PromptPresetOverrides } from './promptCustomization.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import type { PromptGroup } from './buildAgentPrompt.js';
import { buildBattleRulesPrompt } from './battleSystemPrompt.js';
import {
    applyPromptPatch,
    compactAgentPromptPatch,
    makePromptEntryKey,
    sanitizeAgentPromptPatch,
} from './promptCustomization.js';
import { buildSetupAgentRulesPrompt } from './setupAgentPrompt.js';

const sampleGroups: readonly PromptGroup[] = [
    {
        id: 'style',
        name: '叙述风格',
        enabled: true,
        content: [
            { id: 'narration', name: '基础叙述', enabled: true, content: '默认叙述规则' },
            { id: 'immersion', name: '沉浸感', enabled: true, content: '默认沉浸规则' },
        ],
    },
    {
        id: 'combat_rules',
        name: '战斗规则',
        enabled: true,
        content: [
            { id: 'attack_check', name: '攻击检定', enabled: true, content: '天然 20 命中，伤害不翻倍。' },
        ],
    },
];

test('applyPromptPatch 无补丁时与原版拼装完全一致', () => {
    assert.equal(
        buildAgentPrompt(applyPromptPatch(sampleGroups)),
        buildAgentPrompt(sampleGroups),
    );
});

test('applyPromptPatch 支持关闭分组、覆写条目与新增自定义条目且未改动条目保持默认', () => {
    const resolved = applyPromptPatch(sampleGroups, {
        groupOverrides: { style: { enabled: false } },
        entryOverrides: {
            [makePromptEntryKey('combat_rules', 'attack_check')]: {
                content: '天然 20 暴击，伤害骰翻倍。',
            },
        },
        customEntries: [
            {
                id: 'crit_table',
                groupId: 'combat_rules',
                name: '暴击表',
                enabled: true,
                content: '暴击时附加击退 1 格。',
            },
            {
                id: 'disabled_note',
                groupId: 'combat_rules',
                name: '禁用草稿',
                enabled: false,
                content: '不应出现',
            },
            {
                id: 'orphan_rule',
                groupId: 'unknown_group',
                name: '全局补充',
                enabled: true,
                content: '孤立自定义条目应落入兜底分组。',
            },
        ],
    });

    const rendered = buildAgentPrompt(resolved);
    assert.ok(!rendered.includes('<style>'));
    assert.ok(rendered.includes('<combat_rules>'));
    assert.ok(rendered.includes('天然 20 暴击，伤害骰翻倍。'));
    assert.ok(rendered.includes('暴击时附加击退 1 格。'));
    assert.ok(!rendered.includes('不应出现'));
    assert.ok(rendered.includes('<custom_rules>\n孤立自定义条目应落入兜底分组。\n</custom_rules>'));
});

test('compactAgentPromptPatch 会剔除与默认值相同的无效覆盖以保证版本升级兼容', () => {
    const compacted = compactAgentPromptPatch(sampleGroups, {
        groupOverrides: {
            style: { enabled: true },
            combat_rules: { enabled: false },
        },
        entryOverrides: {
            [makePromptEntryKey('style', 'narration')]: { enabled: true, content: '默认叙述规则' },
            [makePromptEntryKey('style', 'immersion')]: { enabled: false, content: '默认沉浸规则' },
        },
        customEntries: [
            { id: 'c1', groupId: 'style', name: '文风', enabled: true, content: '偏黑暗奇幻' },
        ],
    });

    assert.deepEqual(compacted.groupOverrides, { combat_rules: { enabled: false } });
    assert.deepEqual(compacted.entryOverrides, {
        [makePromptEntryKey('style', 'immersion')]: { enabled: false },
    });
    assert.equal(compacted.customEntries?.length, 1);
});

test('sanitizeAgentPromptPatch 能清洗非法输入并去重自定义条目 ID', () => {
    const sanitized = sanitizeAgentPromptPatch({
        groupOverrides: { style: { enabled: 'yes' }, combat_rules: { enabled: false } },
        entryOverrides: { 'style/narration': { enabled: false, content: 123 } },
        customEntries: [
            { id: 'dup', groupId: 'style', name: '一', enabled: true, content: 'A' },
            { id: 'dup', groupId: 'style', name: '二', enabled: true, content: 'B' },
        ],
    });

    assert.deepEqual(sanitized.groupOverrides, { combat_rules: { enabled: false } });
    assert.deepEqual(sanitized.entryOverrides, { 'style/narration': { enabled: false } });
    assert.equal(sanitized.customEntries?.length, 2);
    assert.notEqual(sanitized.customEntries?.[0]?.id, sanitized.customEntries?.[1]?.id);
});

test('Setup 与 Battle 系统规则构造器均支持差量补丁', () => {
    const setupPrompt = buildSetupAgentRulesPrompt({
        customEntries: [
            { id: 's1', groupId: 'character_setup', name: '额外设定', enabled: true, content: '全部角色默认 3 级。' },
        ],
    });
    assert.ok(setupPrompt.includes('全部角色默认 3 级。'));
    assert.ok(!setupPrompt.includes('<destiny_adapter>'));
    assert.ok(setupPrompt.includes('category="passive"'));
    assert.ok(setupPrompt.includes('食品与消耗品'));

    const presets = getBuiltinPromptPresets();
    const destinyPreset = presets.find(preset => preset.id === 'builtin_destiny');
    assert.ok(destinyPreset);
    const setupWithDestiny = buildSetupAgentRulesPrompt(destinyPreset.overrides.setup);
    assert.ok(setupWithDestiny.includes('<destiny_adapter>'));
    assert.ok(setupWithDestiny.includes('命定之诗'));
    assert.ok(setupWithDestiny.includes('1 ACTION + 1 BONUS_ACTION'));
    assert.ok(setupWithDestiny.includes('基础半径 + 生命层级'));
    assert.ok(!setupPrompt.includes('基础半径 + 生命层级'));

    const defaultForgePrompt = buildForgeAgentPrompt();
    assert.ok(!defaultForgePrompt.includes('<destiny_adapter>'));
    assert.ok(!defaultForgePrompt.includes('填写本次提交内唯一的 unitKey'));
    const destinyForgePrompt = buildForgeAgentPrompt(destinyPreset.overrides.setup);
    assert.ok(destinyForgePrompt.includes('<destiny_adapter>'));
    assert.ok(!destinyForgePrompt.includes('destiny_mvu_mapping'));

    const defaultBattlePrompt = buildBattleRulesPrompt();
    assert.ok(defaultBattlePrompt.includes('擦伤'));
    assert.ok(defaultBattlePrompt.includes('强控'));
    assert.ok(defaultBattlePrompt.includes('战意判定'));
    assert.ok(defaultBattlePrompt.includes('爽快优先'));
    assert.ok(defaultBattlePrompt.includes('有代价的成功'));
    assert.ok(!defaultBattlePrompt.includes('命定之诗战斗兼容层'));
    assert.ok(!defaultBattlePrompt.includes('先攻顺位（每轮重骰）'));
    assert.ok(defaultBattlePrompt.includes('先攻顺位（固定顺序）'));
    assert.ok(defaultBattlePrompt.includes('toPhase'));
    assert.ok(!defaultBattlePrompt.includes('definitionId=defending'));

    const destinyBattlePrompt = buildBattleRulesPrompt(destinyPreset.overrides.battle);
    assert.ok(destinyBattlePrompt.includes('命定之诗战斗兼容层'));
    assert.ok(destinyBattlePrompt.includes('7 档命中评级'));
    assert.ok(destinyBattlePrompt.includes('超暴击(2.0)'));
    assert.ok(destinyBattlePrompt.includes('属性原值(1~20) + 1d20'));
    assert.ok(destinyBattlePrompt.includes('简化 3 步伤害结算'));

    const rerollInitiativePrompt = buildBattleRulesPrompt({
        entryOverrides: {
            [makePromptEntryKey('combat_rules', 'initiative_reroll')]: { enabled: true },
            [makePromptEntryKey('combat_rules', 'initiative_fixed')]: { enabled: false },
        },
    });
    assert.ok(rerollInitiativePrompt.includes('先攻顺位（每轮重骰）'));
    assert.ok(!rerollInitiativePrompt.includes('先攻顺位（固定顺序）'));

    const battlePrompt = buildBattleRulesPrompt({
        entryOverrides: {
            [makePromptEntryKey('combat_rules', 'attack_check')]: {
                content: '自定义命中与暴击规则。',
            },
        },
    });
    assert.ok(battlePrompt.includes('自定义命中与暴击规则。'));
    assert.ok(!battlePrompt.includes('检定总值比目标 AC 低 1～2 点'));
});

test('decision_ai 补丁清洗后只保留有效改动，压缩前后规则相同', () => {
    const role: PromptAgentRole = 'decision_ai';
    const group = decisionAgentSystemPromptGroups[0]!;
    const entry = group.content[0]!;
    const key = makePromptEntryKey(group.id, entry.id);
    const overrides: PromptPresetOverrides = {
        [role]: sanitizeAgentPromptPatch({
            groupOverrides: { [group.id]: { enabled: group.enabled }, invalid: { enabled: 42 } },
            entryOverrides: { [key]: { enabled: entry.enabled, content: '等待首领的信号。' } },
        }),
    };
    const patch = overrides[role];
    assert.deepEqual(patch?.groupOverrides, { [group.id]: { enabled: group.enabled } });
    const compact = compactAgentPromptPatch(decisionAgentSystemPromptGroups, patch);
    assert.deepEqual(compact.groupOverrides, {});
    assert.deepEqual(compact.entryOverrides, { [key]: { content: '等待首领的信号。' } });
    assert.equal(buildDecisionAgentRulesPrompt(compact), buildDecisionAgentRulesPrompt(patch));
    assert.match(buildDecisionAgentRulesPrompt(compact), /等待首领的信号。/);
});

test('决策 AI 系统提示词只附加本场场景与本组档案', () => {
    const encounter = createTestEncounter();
    encounter.scene = '营门外';
    const captain = { id: 'captain', name: '队长', unitIds: ['unit_1'], profile: { persona: '沉默寡言' } };
    encounter.decisionAgents = [captain, { ...captain, id: 'spy', profile: { persona: '暗中策反' } }];
    const system = buildDecisionAgentSystemPrompt(encounter, captain);
    for (const text of [buildDecisionAgentRulesPrompt(), encounter.title, encounter.scene, '队长', '沉默寡言']) {
        assert.ok(system.includes(text));
    }
    assert.doesNotMatch(system, /暗中策反/);
});

test('玩家助手角色接受模板覆盖，附加本场遭遇标题与场景', () => {
    assert.ok(isPromptAgentRole('assistant'));
    assert.equal(isPromptAgentRole('other'), false);
    const group = assistantSystemPromptGroups[0]!;
    const key = makePromptEntryKey(group.id, group.content[0]!.id);
    const overrides: PromptPresetOverrides = { assistant: sanitizeAgentPromptPatch({
        entryOverrides: { [key]: { content: '报告队伍状态。' } },
    }) };
    const patch = compactPromptPresetOverrides(overrides).assistant;
    const template = getDefaultPromptTemplates().assistant;
    assert.equal(template.role, 'assistant');
    assert.deepEqual(template.groups[0]?.content, group.content);
    assert.ok(previewSystemPrompt('assistant', patch).startsWith(buildAssistantRulesPrompt(patch)));
    assert.match(buildAssistantRulesPrompt(patch), /报告队伍状态。/);
    const encounter = createTestEncounter();
    assert.equal(buildAssistantSystemPrompt(encounter, patch), buildAssistantRulesPrompt(patch) + '\n\n'
        + JSON.stringify({ title: encounter.title, scene: encounter.scene }));
    const defaultAssistantRules = buildAssistantRulesPrompt();
    assert.ok(defaultAssistantRules.includes('小熊副官风格'));
    assert.ok(defaultAssistantRules.includes('自然熊味'));
    assert.ok(defaultAssistantRules.includes('遇变故立刻停手汇报') || defaultAssistantRules.includes('立即停手'));
    assert.ok(defaultAssistantRules.includes('绝对隐身'));
    assert.ok(defaultAssistantRules.includes('受限零诱导'));
    const rerollOnlyPrompt = buildBattleRulesPrompt({
        entryOverrides: {
            [makePromptEntryKey('combat_rules', 'initiative_reroll')]: { enabled: true },
        },
    });
    assert.ok(rerollOnlyPrompt.includes('先攻顺位（每轮重骰）'));
    assert.ok(!rerollOnlyPrompt.includes('先攻顺位（固定顺序）'));

    const forgeFilteredPrompt = buildForgeAgentPrompt({
        entryOverrides: {
            [makePromptEntryKey('character_setup', 'initial_content')]: { content: '自定义初始物品规则。' },
        },
        customEntries: [
            { id: 'arrange_only', groupId: 'encounter_arrangement', name: '站位要求', enabled: true, content: '全部站到地图左上角。' },
            { id: 'char_extra', groupId: 'character_setup', name: '角色补充', enabled: true, content: '自定义角色补充。' },
        ],
    });
    assert.ok(forgeFilteredPrompt.includes('自定义初始物品规则。'));
    assert.ok(forgeFilteredPrompt.includes('自定义角色补充。'));
    assert.ok(!forgeFilteredPrompt.includes('全部站到地图左上角。'));
    assert.ok(!forgeFilteredPrompt.includes('<custom_rules>'));

    const previewBattle = previewSystemPrompt('battle');
    assert.ok(previewBattle.includes('set_surface_effect'));
    assert.ok(previewBattle.includes('forge_blueprints'));
    assert.ok(previewBattle.includes('同一 operation 内紧接变身'));
    assert.ok(previewBattle.includes('导致跨轮的 `remove_unit`'));
    const previewSetup = previewSystemPrompt('setup');
    assert.ok(previewSetup.includes('blueprints'));

    const godStep = buildBattleStepPrompt({
        round: 2, phase: 'finished', currentUnitId: null,
        inputSource: 'god_override', playerInput: '复活艾琳并恢复满血',
    });
    assert.ok(godStep.includes('最高优先级上帝模式改局要求'));
    assert.ok(godStep.includes('严禁擅自顺手推进后续无关回合'));
    assert.ok(!godStep.includes('按系统规则顺序处理本步及后续自动结算'));
});
