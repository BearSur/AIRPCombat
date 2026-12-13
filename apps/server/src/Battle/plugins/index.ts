import { createDynamicEntitiesPlugin, type ForgeOptions } from './dynamicEntities/index.js';
import { createTerrainPropsPlugin } from './terrainProps/index.js';
import type { BattlePlugin } from './types.js';

export * from './types.js';
export * from './PluginHost.js';

export function createDefaultPlugins(forge?: ForgeOptions): BattlePlugin[] {
    return [createTerrainPropsPlugin(), createDynamicEntitiesPlugin(forge)];
}
