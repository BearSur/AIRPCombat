import { readFileSync } from 'node:fs';
import { arr, compile, obj, str } from '@earendil-works/pi-schema';

const propIconSchema = arr(obj({
    id: str({ pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }),
    file: str({ pattern: '^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\\.(png|webp|jpe?g|avif)$' }),
    name: str({ pattern: '\\S' }),
    tags: arr(str({ pattern: '\\S' }), { minItems: 1 }),
}), { minItems: 0 });

export function parsePropIconCatalog(entries: unknown) {
    const validator = compile(propIconSchema);
    if (!validator.check(entries)) {
        throw new Error(`物件图标清单 props.json 格式无效：${JSON.stringify(validator.errors(entries))}`);
    }
    const ids = new Set(entries.map(({ id }) => id));
    if (ids.size !== entries.length) throw new Error('物件图标清单 props.json 有重复的物件图标 ID');
    return entries;
}

const manifest = new URL('../../../../battle-ui/assets/props/props.json', import.meta.url);
export const propIconCatalog = parsePropIconCatalog(JSON.parse(readFileSync(manifest, 'utf8')));
