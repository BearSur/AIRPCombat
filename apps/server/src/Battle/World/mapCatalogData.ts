import { readFileSync } from 'node:fs';
import { arr, compile, int, num, obj, opt, str } from '@earendil-works/pi-schema';
import type { Static } from '@earendil-works/pi-schema';

import { propSeedSchema, text } from '../plugins/terrainProps/types.js';

const mapCatalogSchema = arr(obj({
    id: str({ pattern: '^[a-zA-Z0-9_-]+$' }),
    title: str({ pattern: '\\S' }),
    description: str(),
    width: int({ minimum: 1, maximum: 200 }),
    height: int({ minimum: 1, maximum: 200 }),
    image: str({ pattern: '\\S' }),
    imageAspectRatio: num({ minimum: 0.01 }),
    terrains: opt(arr(obj({ x: int({ minimum: 0 }), y: int({ minimum: 0 }), terrain: text }))),
    props: opt(arr(propSeedSchema)),
    elevations: opt(arr(obj({
        x: int({ minimum: 0 }),
        y: int({ minimum: 0 }),
        height: num(),
    }))),
}), { minItems: 1 });

export type MapCatalogEntry = Static<typeof mapCatalogSchema>[number];

function loadMapCatalogEntries(): readonly MapCatalogEntry[] {
    const manifestUrl = new URL('../../../../battle-ui/assets/maps/maps.json', import.meta.url);
    const parsedEntries: unknown = JSON.parse(readFileSync(manifestUrl, 'utf8'));
    const validator = compile(mapCatalogSchema);
    if (!validator.check(parsedEntries)) {
        throw new Error(`地图清单 maps.json 格式无效：${JSON.stringify(validator.errors(parsedEntries))}`);
    }
    const seenMapIds = new Set<string>();
    for (const entry of parsedEntries) {
        if (seenMapIds.has(entry.id)) {
            throw new Error(`地图清单 maps.json 有重复的地图 ID：${entry.id}`);
        }
        seenMapIds.add(entry.id);
    }
    return parsedEntries;
}

export const mapCatalogEntries = loadMapCatalogEntries();
