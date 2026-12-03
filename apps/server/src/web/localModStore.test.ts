import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, test } from '../test/testApi.js';
import { createTestEncounter } from '../test/fixtures/createTestEncounter.js';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { World } from '../Battle/World/World.js';
import { resolveModBundle } from '../Battle/mods/index.js';
import type { BattlePlugin } from '../Battle/plugins/index.js';
import { BattlePageSession, parseBattleAction, WebBattleError } from './battlePageSession.js';
import { createBattleWebServer } from './battleWebServer.js';
import { LocalModStore } from './localModStore.js';

const pkg = (id: string) => ({ manifest: { id, name: id, version: '1' }, contributes: {} });

test('本地扫描、导入校验、启停排序和删除跨实例持久化', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'airp-mods-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    assert.deepEqual(new LocalModStore(join(directory, 'absent')).getState().mods, []);
    await writeFile(join(directory, 'local.json'), JSON.stringify(pkg('local')));
    await writeFile(join(directory, 'broken.json'), '{');
    const store = new LocalModStore(directory);
    const imported = pkg('addon');
    store.importMod(JSON.stringify(imported));
    store.importMod({ ...pkg('ice'), manifest: { ...pkg('ice').manifest, requires: ['weather'] } });
    assert.throws(() => store.importMod('{}'), (e: unknown) => e instanceof WebBattleError && e.status === 400);
    store.updateConfig({ mods: [
        { id: 'addon', enabled: true }, { id: 'ice', enabled: true },
        { id: 'local', enabled: false }, { id: 'broken.json', enabled: true },
    ] });
    const reopened = new LocalModStore(directory);
    const state = reopened.getState();
    assert.deepEqual(state.mods.map(m => [m.id, m.status]), [
        ['addon', 'loaded'], ['ice', 'skipped'], ['local', 'skipped'], ['broken.json', 'invalid'],
    ]);
    assert.match(state.mods[1]!.reason!, /weather/);
    assert.equal(state.mods[2]!.enabled, false);
    assert.deepEqual(reopened.resolveForBattle().mods.map(m => m.status), ['loaded', 'skipped', 'invalid']);
    reopened.removeImportedMod('addon');
    assert.ok(!store.getState().mods.some(m => m.id === 'addon'));
    assert.throws(() => store.removeImportedMod('local'), /找不到/);
});

test('MOD HTTP 管理与建局显式覆盖只影响新对局', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'airp-mod-api-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const promptEntries: string[] = [];
    const server = createBattleWebServer({
        modsDirectory: directory,
        prepareFromDescription: async (_description, options) => {
            for (const entry of options?.setupPromptPatch?.customEntries ?? []) promptEntries.push(entry.content);
            const encounter = createTestEncounter();
            const world = new World(encounter.world.battleMap, undefined, [], options?.resolvedMods);
            world.units = encounter.world.units;
            const flow = new BattleFlow(world);
            flow.startBattle(encounter.turnOrder);
            flow.advancePhase('acting');
            return { ...encounter, world };
        },
        createRuntime: (_encounter, patch) => {
            for (const entry of patch?.customEntries ?? []) promptEntries.push(entry.content);
            return { agent: { state: {}, toolExecution: 'sequential', async prompt() {}, abort() {} } };
        },
    });
    t.after(() => server.close());
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const request = (path: string, method = 'GET', body?: unknown) => fetch('http://127.0.0.1:' + address.port + '/api/' + path,
        { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await (await request('mods')).json()).builtinPlugins.length, 2);
    assert.equal((await request('mods/import', 'POST', {})).status, 400);
    assert.equal((await request('mods/import', 'POST', pkg('one'))).status, 200);
    assert.equal((await request('mods/config', 'PUT', { mods: [{ id: 'one', enabled: true }] })).status, 200);
    const start = async (extra = {}) => {
        const response = await request('battle/start', 'POST', { description: '营地', ...extra });
        assert.equal(response.status, 200);
        return (await response.json()).battle;
    };
    assert.equal((await start()).plugins.mods[0].id, 'one');
    assert.equal((await request('mods/one', 'DELETE')).status, 200);
    assert.equal((await (await request('battle')).json()).battle.plugins.mods[0].id, 'one');
    const custom = (content: string) => ({ customEntries: [{ id: 'rule', content }] });
    const promptPatches = { setup: custom('开局覆盖'), battle: custom('战斗覆盖') };
    const explicit = await start({
        setupPromptPatch: custom('开局预设'), battlePromptPatch: custom('战斗预设'),
        pluginConfig: { mods: [{ package: { ...pkg('two'), contributes: { promptPatches } } }] },
    });
    assert.deepEqual(promptEntries, ['开局覆盖', '战斗覆盖']);
    assert.equal(explicit.plugins.mods[0].id, 'two');
    const empty = await start();
    for (const key of ['plugins', 'extensions', 'catalog']) assert.ok(!(key in empty));
});

test('世界先初始化再注入 MOD，快照按插件 ID 输出，玩家指令交给对应插件', async () => {
    const encounter = createTestEncounter();
    const bundle = resolveModBundle({ mods: [{ package: pkg('one') }] }, []);
    const plugin: BattlePlugin<string[]> = {
        id: 'probe', version: '1',
        createState: () => [],
        applyModBundle: (state, mods) => state.push(...mods.mods.map(mod => mod.id)),
        serializeCatalog: () => ({ name: '示例' }),
        serializeClientState: (_world, state) => ({ ids: [...state] }),
        handlePlayerAction: (state, { actorUnit, action, payload }) => [actorUnit.name, action, payload?.target, ...state].join('/'),
        parsePlayerAction: raw => raw === 'ping' ? { kind: 'pluginAction', pluginId: 'probe', action: 'ping' } : null,
    };
    const world = new World(encounter.world.battleMap, undefined, [plugin], bundle);
    world.units = encounter.world.units;
    const flow = new BattleFlow(world);
    flow.startBattle(encounter.turnOrder);
    flow.advancePhase('acting');
    let instruction: string | undefined;
    const session = new BattlePageSession({ ...encounter, world }, {
        recordPlayerInput: text => { instruction = text; },
        agent: { state: {}, toolExecution: 'sequential', abort() {}, async prompt() {} },
    });
    const view = session.view;
    assert.deepEqual(view.plugins, { enabled: ['probe'], mods: bundle.mods });
    assert.deepEqual(view.catalog, { probe: { name: '示例' } });
    assert.deepEqual(view.extensions, { probe: { ids: ['one'] } });
    assert.equal(world.pluginHost.parsePlayerAction('ping')?.action, 'ping');
    const action = { kind: 'pluginAction', pluginId: 'probe', action: 'inspect', payload: { target: '水' } };
    assert.throws(() => parseBattleAction({ ...action, payload: [] }), WebBattleError);
    await assert.rejects(session.act(view.revision, parseBattleAction({ ...action, pluginId: 'missing' })),
        (e: unknown) => e instanceof WebBattleError && e.status === 400);
    await session.act(view.revision, parseBattleAction(action));
    assert.equal(instruction, world.units[0]!.name + '/inspect/水/one');
});
