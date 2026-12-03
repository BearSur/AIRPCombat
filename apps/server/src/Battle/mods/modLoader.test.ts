import { assert, test } from '../../test/testApi.js';
import { composePromptPatches, resolveModBundle, validateModPackage } from './index.js';
import type { ModContributes } from './types.js';

const manifest = { id: 'sample:land', name: '地形', version: '1' };
const pack = (contributes: ModContributes) => ({ package: { manifest, contributes } });

test('校验 MOD 的清单、贡献与条目，并清洗提示词补丁', () => {
    const valid = validateModPackage({ manifest, contributes: { promptPatches: { battle: {
        entryOverrides: { x: { enabled: 'bad', content: '正文' } },
        customEntries: [{ id: 'a' }, { id: 'a_3' }, { id: 'a' }],
    } } } });
    assert.ok(valid.ok);
    const patch = valid.value.contributes.promptPatches?.battle;
    assert.deepEqual(patch?.entryOverrides, { x: { content: '正文' } });
    assert.deepEqual(patch?.customEntries?.map(e => e.id), ['a', 'a_3', 'a_4']);
    const invalid = [
        [null, /manifest/],
        [{ manifest: { ...manifest, id: 'a b' } }, /id/],
        [{ manifest: { ...manifest, name: ' ' } }, /名称/],
        [{ manifest: { ...manifest, version: 1 } }, /版本/],
        [{ manifest: { ...manifest, requires: [''] } }, /requires/],
        [{ manifest, contributes: [] }, /contributes/],
        [{ manifest, contributes: { propPresets: 1 } }, /数组/],
        [{ manifest, contributes: { surfaceEffects: [{ id: '' }] } }, /id/],
        [{ manifest, contributes: { maps: [{ id: 'x', visual: [] }] } }, /visual/],
    ] as const;
    for (const [raw, message] of invalid) {
        const result = validateModPackage(raw);
        assert.equal(result.ok, false);
        assert.match(result.error, message);
    }
});

test('官方图鉴与两个 MOD 按顺序覆盖，嵌套逻辑字段整体替换，visual 单层合并', () => {
    const defaults = { terrains: [{ id: 'mud', cost: 1, visual: { icon: 'a', color: 'green' } }] };
    const mods = [
        pack({ terrains: [{ id: 'mud', visual: { icon: 'b' }, rule: { a: 1 } }] }),
        pack({ terrains: [{ id: 'sand' }, { id: 'mud', rule: { b: 2 }, visual: { color: 'blue' } }] }),
    ];
    const bundle = resolveModBundle({ mods }, [], defaults);
    assert.deepEqual([...bundle.merged.terrains.keys()], ['mud', 'sand']);
    assert.deepEqual(bundle.merged.terrains.get('mud'), { id: 'mud', cost: 1, rule: { b: 2 }, visual: { color: 'blue', icon: 'b' } });
});

test('过滤插件时保留顺序，缺依赖与无效包留下告警，停用的包不参与加载', () => {
    const dependency = { ...manifest, requires: ['ice'] };
    const mods = [{ package: { manifest: dependency, contributes: { maps: [{ id: 'winter' }] } } },
        { package: null }, { package: null, enabled: false }];
    const bundle = resolveModBundle({ enabledPluginIds: ['b', 'x', 'a', 'b'], mods }, ['a', 'b']);
    assert.deepEqual(bundle.enabledPluginIds, ['b', 'a']);
    assert.deepEqual(bundle.mods.map(m => m.status), ['skipped', 'invalid']);
    assert.match(bundle.mods[0]!.reason!, /缺少.*ice/);
    assert.equal(bundle.merged.maps.size, 0);
    assert.ok(resolveModBundle({ mods, enabledPluginIds: ['ice'] }, ['ice']).merged.maps.has('winter'));
});

test('按顺序覆盖提示词设置，自定义条目按 ID 更新或追加', () => {
    const entry = { id: 'a', groupId: 'g', enabled: true, name: 'a', content: '旧' };
    const base = { groupOverrides: { g: { enabled: false } }, customEntries: [entry] };
    const composed = composePromptPatches(base, [
        { entryOverrides: { e: { content: '一' } }, customEntries: [{ ...entry, id: 'b' }] },
        { groupOverrides: { g: { enabled: true } }, entryOverrides: { e: { content: '二' } }, customEntries: [{ ...entry, content: '新' }] },
    ]);
    assert.deepEqual(composed.groupOverrides, { g: { enabled: true } });
    assert.deepEqual(composed.entryOverrides, { e: { content: '二' } });
    assert.deepEqual(composed.customEntries?.map(e => [e.id, e.content]), [['a', '新'], ['b', '旧']]);
    assert.equal(entry.content, '旧');
});

test('已解析的图鉴、条目和提示词不能热改，也不冻结原始输入', () => {
    const patch = { groupOverrides: { g: { enabled: false } } };
    const record = { id: 'x', visual: { color: 'red' } };
    const bundle = resolveModBundle({ mods: [pack({ terrains: [record], promptPatches: { setup: patch, battle: patch } })] }, []);
    record.visual.color = 'green';
    patch.groupOverrides.g.enabled = true;
    for (const role of [bundle.setupPromptPatches, bundle.battlePromptPatches]) {
        assert.equal(role[0]?.groupOverrides?.g?.enabled, false);
        assert.ok(Object.isFrozen(role[0]?.groupOverrides?.g));
    }
    assert.ok(Object.isFrozen(bundle) && Object.isFrozen(bundle.mods[0]) && Object.isFrozen(bundle.merged));
    bundle.merged.terrains.forEach((entry, _id, view) => {
        assert.equal(view, bundle.merged.terrains);
        assert.equal('set' in view, false);
        assert.equal(entry.visual?.color, 'red');
        assert.throws(() => { entry.visual!.color = 'blue'; }, TypeError);
    });
});
