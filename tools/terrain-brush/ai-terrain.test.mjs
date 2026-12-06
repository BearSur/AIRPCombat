import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('CLI isolates height and layer edits and rejects invalid drafts before writing', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'terrain-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const manifest = 'apps/battle-ui/assets/maps/maps.json';
  const cli = 'tools/terrain-brush/ai-terrain.mjs';
  for (const path of [cli, 'tools/terrain-brush/cell.mjs', manifest, 'apps/server/src/Battle/World/mapCatalogSchema.ts']) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(join(root, path), join(dir, path));
  }
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'));
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const saved = () => readFile(join(dir, manifest), 'utf8');
  const original = JSON.parse(await saved());
  const valley = original.find(m => m.id === 'valley');
  const warrens = original.find(m => m.id === 'torchlit-goblin-warrens');

  const heights = Array.from({ length: valley.height }, () => '.'.repeat(valley.width));
  heights[0] = '1' + heights[0].slice(1);
  await writeFile(join(dir, 'valley.grid'), heights.join('\n'));
  run('apply', 'valley', 'valley.grid', '--no-rebuild');
  assert.deepEqual(JSON.parse(await saved()), original.map(m =>
    m === valley ? { ...valley, elevations: [{ x: 0, y: 0, height: 1 }] } : m));

  const writeLayers = layers => writeFile(join(dir, 'layers.json'), JSON.stringify(layers));
  const applyLayers = () => run('apply', 'torchlit-goblin-warrens', '--layers', 'layers.json', '--no-rebuild');
  const prop = { name: '箱 { "A" }', gridPosition: warrens.surfaces[0].cells[0], hiddenRules: { 真相: '暗藏机关' } };
  await writeLayers({ props: [prop, prop] });
  applyLayers();
  const changed = JSON.parse(run('inspect', 'torchlit-goblin-warrens'));
  assert.deepEqual(changed, { ...warrens, props: [prop, prop] });
  const { x, y } = prop.gridPosition;
  const cell = JSON.parse(run('inspect', 'torchlit-goblin-warrens', String(x), String(y)));
  assert.deepEqual(cell.props, [prop, prop]);
  assert.deepEqual(cell.surfaces[0], warrens.surfaces[0]);

  const before = await saved();
  for (const props of [
    [{ ...prop, gridPosition: { x: warrens.width, y: 0 } }],
    [{ ...prop, hp: { current: 3, max: 2 } }], [{ ...prop, pushable: 'yes' }],
  ]) {
    await writeLayers({ props });
    assert.throws(applyLayers);
    assert.equal(await saved(), before);
  }
  await writeLayers({ props: [] });
  applyLayers();
  assert.deepEqual(JSON.parse(run('inspect', 'torchlit-goblin-warrens')), { ...warrens, props: [] });

  await copyFile(join(root, 'apps/battle-ui/assets/maps/tavern.webp'), join(dir, 'new.webp'));
  const source = join(dir, 'new.webp');
  const create = () => run('apply', 'new', '--create', '--title', '新图', '--width', '1', '--height', '1',
    '--image', source, '--aspect', '1', '--layers', 'layers.json', '--no-rebuild');
  await writeLayers({ surfaces: warrens.surfaces });
  assert.throws(create);
  await assert.rejects(readFile(join(dir, dirname(manifest), 'new.webp')), { code: 'ENOENT' });
  await writeLayers({ props: [{ name: '箱', gridPosition: { x: 0, y: 0 } }] });
  create();
  assert.equal(JSON.parse(run('inspect', 'new', '0', '0')).props[0].name, '箱');
  assert.deepEqual(await readFile(join(dir, dirname(manifest), 'new.webp')), await readFile(source));
  run('validate');
});
