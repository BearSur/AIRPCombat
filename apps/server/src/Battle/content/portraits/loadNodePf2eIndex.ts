import { readFile } from 'node:fs/promises';
import type { PortraitResolver } from '../../plugins/dynamicEntities/types.js';
import { createPf2ePortraitResolver } from './pf2ePortraitMatcher.js';
import type { Pf2ePortraitIndex } from './types.js';

const defaultIndexUrl = new URL('../../../../../battle-ui/assets/portraits/pf2e-index.json', import.meta.url);
let sharedNodeIndexPromise: Promise<Pf2ePortraitIndex | null> | undefined;

export function loadNodePf2ePortraitIndex(indexUrl: URL = defaultIndexUrl): Promise<Pf2ePortraitIndex | null> {
    if (indexUrl === defaultIndexUrl && sharedNodeIndexPromise) return sharedNodeIndexPromise;
    const task = readFile(indexUrl, 'utf8')
        .then(raw => JSON.parse(raw) as Pf2ePortraitIndex)
        .catch(() => null);
    if (indexUrl === defaultIndexUrl) sharedNodeIndexPromise = task;
    return task;
}

export function createNodePf2ePortraitResolver(indexUrl: URL = defaultIndexUrl): PortraitResolver {
    return createPf2ePortraitResolver(() => loadNodePf2ePortraitIndex(indexUrl));
}
