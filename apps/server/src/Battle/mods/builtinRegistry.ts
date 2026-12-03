import { createDynamicEntitiesPlugin, type ForgeOptions } from '../plugins/dynamicEntities/index.js';
import { createTerrainPropsPlugin } from '../plugins/terrainProps/index.js';
import type { BattlePlugin } from '../plugins/types.js';
import type { BuiltinPluginDescriptor, ResolvedModBundle } from './types.js';

export const BUILTIN_PLUGIN_DESCRIPTORS: readonly BuiltinPluginDescriptor[] = [
    { id: 'builtin.terrain-props', name: '地形与物件', description: '格面、地表效果与棋盘物件', defaultEnabled: false, available: true },
    { id: 'builtin.dynamic-entities', name: '动态实体', description: '战斗中创建与更新的实体', defaultEnabled: false, available: true },
];

export const availableBuiltinIds = BUILTIN_PLUGIN_DESCRIPTORS.filter(plugin => plugin.available).map(plugin => plugin.id);

// 保留玩家启用插件的顺序。
export function createBuiltinPlugins(enabledIds: readonly string[], bundle: ResolvedModBundle, forge?: ForgeOptions): BattlePlugin[] {
    const plugins: BattlePlugin[] = [];
    for (const id of enabledIds) {
        if (id === 'builtin.terrain-props') plugins.push(createTerrainPropsPlugin(bundle));
        if (id === 'builtin.dynamic-entities') plugins.push(createDynamicEntitiesPlugin(forge));
    }
    return plugins;
}
