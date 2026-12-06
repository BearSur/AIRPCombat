import { readFileSync } from 'node:fs';
import { validateMapCatalog, type MapCatalogEntry } from './mapCatalogSchema.js';
export type { MapCatalogEntry } from './mapCatalogSchema.js';

function loadMapCatalogEntries(): readonly MapCatalogEntry[] {
    const manifestUrl = new URL('../../../../battle-ui/assets/maps/maps.json', import.meta.url);
    const parsedEntries: unknown = JSON.parse(readFileSync(manifestUrl, 'utf8'));
    validateMapCatalog(parsedEntries);
    return parsedEntries;
}

export const mapCatalogEntries = loadMapCatalogEntries();
