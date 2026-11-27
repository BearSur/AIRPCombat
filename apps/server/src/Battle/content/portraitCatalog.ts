import { readFileSync } from 'node:fs';
import { arr, compile, obj, str } from '@earendil-works/pi-schema';

const portraitSchema = arr(obj({
    id: str({ pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }),
    file: str({ pattern: '^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\\.(png|webp|jpe?g|avif)$' }),
    name: str({ pattern: '\\S' }),
    description: str({ pattern: '\\S' }),
    tags: arr(str({ pattern: '\\S' }), { minItems: 1, uniqueItems: true }),
}), { minItems: 1 });

function loadPortraitCatalog() {
    const manifest = new URL('../../../../battle-ui/assets/portraits/portraits.json', import.meta.url);
    const entries: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
    const validator = compile(portraitSchema);
    if (!validator.check(entries)) {
        throw new Error(`头像清单 portraits.json 格式无效：${JSON.stringify(validator.errors(entries))}`);
    }
    const ids = new Set(entries.map(({ id }) => id));
    if (ids.size !== entries.length) throw new Error('头像清单 portraits.json 有重复的头像 ID');
    return entries;
}

export const portraitCatalog = loadPortraitCatalog();
