"""Build a local, offline surface preview from a single-region Litematica selection."""
import argparse
import base64
import gzip
import io
import json
import struct
import sys
import tempfile
import zipfile
from collections import deque
from pathlib import Path

HERE = Path(__file__).resolve().parent
INSTANCE = HERE.parents[2] / 'Minecraft/.minecraft/versions/1.21.1-Fabric'


class NbtReader:
    def __init__(self, data):
        self.stream = io.BytesIO(data)

    def number(self, fmt):
        return struct.unpack('>' + fmt, self.stream.read(struct.calcsize('>' + fmt)))[0]

    def string(self):
        return self.stream.read(self.number('H')).decode('utf-8', errors='replace')

    def value(self, tag):
        if 1 <= tag <= 6:
            return self.number('bhiqfd'[tag - 1])
        if tag == 8:
            return self.string()
        if tag == 9:
            item_tag = self.number('B')
            return [self.value(item_tag) for _ in range(self.number('i'))]
        if tag == 10:
            result = {}
            while (child := self.number('B')):
                key = self.string()
                result[key] = self.value(child)
            return result
        if tag in (7, 11, 12):
            size = self.number('i')
            fmt = {7: 'B', 11: 'i', 12: 'Q'}[tag]
            return struct.unpack(f'>{size}{fmt}', self.stream.read(size * struct.calcsize('>' + fmt)))
        raise ValueError(f'不支持的 NBT 标签 {tag}')


def load_region(path):
    reader = NbtReader(gzip.decompress(path.read_bytes()))
    if reader.number('B') != 10:
        raise ValueError('缺少 NBT 根节点')
    reader.string()
    regions = reader.value(10)['Regions']
    if len(regions) != 1:
        raise ValueError('此地表预览支持单选区文件')
    region = next(iter(regions.values()))
    size = [abs(region['Size'][axis]) for axis in 'xyz']
    palette = region['BlockStatePalette']
    bits = max(2, (len(palette) - 1).bit_length())
    words = region['BlockStates']
    cells = []
    for i in range(size[0] * size[1] * size[2]):
        word, offset = divmod(i * bits, 64)
        value = words[word] >> offset
        if offset + bits > 64:
            value |= words[word + 1] << (64 - offset)
        cells.append(value & ((1 << bits) - 1))
    # Entity positions are relative to the first selection corner. Block arrays
    # start at the minimum corner, including when an axis was selected backwards.
    shift = [max(0, -region['Size'][axis] - 1) for axis in 'xyz']
    zombies = []
    for entity in region.get('Entities', []):
        if entity.get('id') == 'minecraft:zombie':
            zombies.append(dict(position=[n + delta for n, delta in zip(entity['Pos'], shift)],
                                rotation=entity.get('Rotation', [0, 0]), baby=bool(entity.get('IsBaby'))))
    # Block entities already use minimum-corner coordinates in the block array.
    spawners = [
        dict(position=[tile[k] for k in 'xyz'], mob=tile.get('SpawnData', {}).get('entity', {}).get('id'))
        for tile in region.get('TileEntities', []) if tile.get('id') == 'minecraft:mob_spawner'
    ]
    return size, palette, cells, zombies, spawners


def lighting(size, names, cells):
    w, h, d = size
    layer = w * d
    sky = bytearray(len(cells))
    emitted = bytearray(len(cells))
    transparent = {'air', 'cave_air', 'void_air', 'water', 'short_grass', 'poppy',
                   'oak_leaves', 'glow_lichen', 'nether_portal', 'pointed_dripstone', 'spawner'}
    costs = [2 if name in ('water', 'oak_leaves') else 1 for name in names]
    for column in range(layer):
        level = 15
        for y in reversed(range(h)):
            i = y * layer + column
            name = names[cells[i]]
            if name not in transparent:
                level = 0
            elif costs[cells[i]] == 2:
                level = max(0, level - 1)
            sky[i] = level
            emitted[i] = {'lava': 15, 'glowstone': 15, 'nether_portal': 11, 'glow_lichen': 7}.get(name, 0)
    for values in (sky, emitted):
        queue = deque(i for i, level in enumerate(values) if level > 1)
        while queue:
            i = queue.popleft()
            x, z, y = i % w, i // w % d, i // layer
            for allowed, j in ((x > 0, i-1), (x+1 < w, i+1), (z > 0, i-w),
                               (z+1 < d, i+w), (y > 0, i-layer), (y+1 < h, i+layer)):
                if allowed and names[cells[j]] in transparent:
                    level = values[i] - costs[cells[j]]
                    if level > values[j]:
                        values[j] = level
                        queue.append(j)
    return base64.b64encode(bytes((a << 4) | b for a, b in zip(sky, emitted))).decode()


def texture_paths(names, zombies, spawners):
    wanted = set(names) | {'grass_block_top', 'grass_block_side', 'oak_log_top', 'water_still',
                           'water_flow', 'lava_still', 'lava_flow', 'dirt', 'stone'}
    paths = {name: f'assets/minecraft/textures/block/{name}.png' for name in sorted(wanted)}
    if spawners:
        for sprite in ('flame', 'generic_4'):
            paths['particle/' + sprite] = f'assets/minecraft/textures/particle/{sprite}.png'
    if zombies or any(cage['mob'] == 'minecraft:zombie' for cage in spawners):
        paths['entity/zombie'] = 'assets/minecraft/textures/entity/zombie/zombie.png'
    return paths


def read_textures(source, paths):
    result = {}
    with zipfile.ZipFile(source) as archive:
        entries = set(archive.namelist())
        for name, path in paths.items():
            if path not in entries:
                continue
            meta = path + '.mcmeta'
            result[name] = {
                'png': base64.b64encode(archive.read(path)).decode(),
                'animation': json.loads(archive.read(meta)).get('animation', {}) if meta in entries else {},
            }
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sample', type=Path, default=INSTANCE / 'schematics/second.litematic')
    parser.add_argument('--jar', type=Path, default=INSTANCE / '1.21.1-Fabric.jar')
    materials = parser.add_mutually_exclusive_group()
    materials.add_argument('--resource-pack', type=Path, help='本地 Java 版资源包 ZIP')
    materials.add_argument('--vanilla', action='store_true', help='仅使用客户端自带材质')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    for path in (args.sample, args.jar):
        if not path.is_file():
            parser.error(f'找不到 {path}，可用 --sample 和 --jar 指定本机文件')
    resource_pack = args.resource_pack
    if resource_pack is not None and not resource_pack.is_file():
        parser.error(f'找不到资源包 {resource_pack}')
    size, palette, cells, zombies, spawners = load_region(args.sample)
    names = [state['Name'].removeprefix('minecraft:') for state in palette]
    paths = texture_paths(names, zombies, spawners)
    vanilla = read_textures(args.jar, paths)
    packs = [dict(name='原版材质', overrides={})]
    selected = 0
    if not args.vanilla:
        candidates = {p.resolve() for p in (args.jar.parent / 'resourcepacks').glob('*.zip')}
        if resource_pack:
            candidates.add(resource_pack.resolve())
        for candidate in sorted(candidates, key=lambda p: (p.stat().st_mtime_ns, p.name)):
            try:
                overrides = read_textures(candidate, paths)
            except (OSError, ValueError, zipfile.BadZipFile) as error:
                if resource_pack and candidate == resource_pack.resolve():
                    parser.error(str(error))
                print(f'跳过资源包 {candidate.name}（{error}）', file=sys.stderr)
                continue
            packs.append(dict(name=candidate.stem, overrides=overrides))
            if not resource_pack or candidate == resource_pack.resolve():
                selected = len(packs) - 1
    scene = dict(name=args.sample.name, size=size, palette=palette, cells=cells, zombies=zombies, spawners=spawners,
                 packs=packs, selectedPack=selected, textures=vanilla, light=lighting(size, names, cells))
    html = (HERE / 'index.html').read_text().replace('/*SCENE*/null', json.dumps(scene).replace('<', r'\u003c'))
    html = html.replace('/*VIEWER*/', (HERE / 'viewer.js').read_text())
    output = args.output or Path(tempfile.mkdtemp(prefix='airp-minecraft-')) / 'preview.html'
    output.write_text(html)
    print(output.resolve())


if __name__ == '__main__':
    main()
