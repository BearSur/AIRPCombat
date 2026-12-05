import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
    PROMPT_SOURCES,
    PROMPTS_DIR,
    applyUpdatesToSourceText,
    assemblePromptGroups,
    loadAllPromptSources,
    parseSymbolFromSource,
    resolveDynamicExpressions,
} from './tsPromptStore.mjs';

test('loads all 10 registered prompt sources cleanly', () => {
    const loaded = loadAllPromptSources();
    assert.equal(loaded.sources.length, 10);

    const terrain = loaded.sources.find(s => s.id === 'terrain_props_groups');
    assert.ok(terrain);
    const terrainTools = terrain.groups[0].content.find(e => e.id === 'terrain_tools');
    assert.ok(terrainTools);
    assert.deepEqual(terrainTools.dynamicExpressions, ['formatPropIconCatalogPrompt()']);
    assert.ok(terrainTools.content.includes('{{TS:formatPropIconCatalogPrompt()}}'));
});

test('assembles Battle prompt accurately with dynamic expansion', () => {
    const loaded = loadAllPromptSources();
    const byId = new Map(loaded.sources.map(s => [s.id, s]));
    const dynMap = resolveDynamicExpressions();

    const battleGroups = [
        ...byId.get('battle_agent_groups').groups,
        ...byId.get('combat_rules_groups').groups,
        ...byId.get('encounter_groups').groups,
        ...byId.get('terrain_props_groups').groups,
        ...byId.get('dynamic_entities_battle').groups,
    ];
    const battleAssembled = assemblePromptGroups(battleGroups, dynMap, { expandDynamic: true });
    assert.ok(battleAssembled.text.includes('<combat_rules>'));
    assert.ok(battleAssembled.text.includes('物件纯外观图库'));
    assert.ok(!battleAssembled.text.includes('{{TS:'));
    assert.ok(!battleAssembled.text.includes('每轮重骰'));
    assert.ok(battleAssembled.tokens > 2000);
});

test('in-memory round-trip serialization passes for all 9 real prompt files with 100% fidelity', async () => {
    const loaded = loadAllPromptSources();
    const byFile = new Map();
    for (const src of loaded.sources) {
        const meta = PROMPT_SOURCES.find(m => m.id === src.id);
        if (!byFile.has(src.file)) byFile.set(src.file, []);
        byFile.get(src.file).push({ meta, groups: src.groups });
    }

    for (const [relFile, fileUpdates] of byFile.entries()) {
        const originalText = fs.readFileSync(path.join(PROMPTS_DIR, relFile), 'utf8');
        const nextText = await applyUpdatesToSourceText(originalText, relFile, fileUpdates);

        for (const { meta, groups } of fileUpdates) {
            if (meta.kind === 'groups') {
                const reparsed = parseSymbolFromSource(nextText, meta.symbol, 'groups', relFile).data;
                assert.deepEqual(reparsed, groups, `Mismatch after round-trip for ${meta.id}`);
            } else if (meta.kind === 'single-group') {
                const reparsed = parseSymbolFromSource(nextText, meta.symbol, 'single-group', relFile).data;
                assert.deepEqual(reparsed, groups[0], `Mismatch after round-trip for ${meta.id}`);
            } else if (meta.kind === 'strings') {
                for (const sym of meta.symbol) {
                    const orig = groups[0].content.find(e => e.id === sym).content;
                    const reparsed = parseSymbolFromSource(nextText, sym, 'string', relFile).data.value;
                    assert.equal(reparsed, orig, `Mismatch after round-trip for ${sym}`);
                }
            }
        }
    }
});

test('safely escapes backticks, literal ${x}, backslashes, quotes, and preserves allowed dynamic expressions', async () => {
    const loaded = loadAllPromptSources();
    const terrainSrc = loaded.sources.find(s => s.id === 'terrain_props_groups');
    const meta = PROMPT_SOURCES.find(m => m.id === 'terrain_props_groups');
    const originalText = fs.readFileSync(path.join(PROMPTS_DIR, meta.file), 'utf8');

    const modifiedGroups = structuredClone(terrainSrc.groups);
    const trickyText = [
        '第一行含 `行内反引号` 与单引号 \'test\' 与双引号 "ok"',
        '第二行含字面量 ${notAnExpression} 与反斜杠 C:\\path\\to\\file',
        '第三行保留真实插值：{{TS:formatPropIconCatalogPrompt()}}',
        '第四行含未知插值（不得当代码执行）：{{TS:process.exit(1)}}',
    ].join('\n');
    modifiedGroups[0].content[1].content = trickyText;

    const nextText = await applyUpdatesToSourceText(originalText, meta.file, [{ meta, groups: modifiedGroups }]);

    // Ensure real interpolation was emitted as ${formatPropIconCatalogPrompt()}
    assert.ok(nextText.includes('${formatPropIconCatalogPrompt()}'));
    // Ensure disallowed expression was NOT emitted as code interpolation
    assert.ok(!nextText.includes('${process.exit(1)}'));
    // Ensure helper function above was untouched
    assert.ok(nextText.includes('function formatPropIconCatalogPrompt(): string'));

    const reparsed = parseSymbolFromSource(nextText, meta.symbol, 'groups', meta.file).data;
    assert.equal(reparsed[0].content[1].content, trickyText);
    assert.deepEqual(reparsed[0].content[1].dynamicExpressions, ['formatPropIconCatalogPrompt()']);
});
