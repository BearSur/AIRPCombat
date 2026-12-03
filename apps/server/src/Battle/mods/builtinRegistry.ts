import type { BattlePlugin } from '../plugins/types.js';
import type { BuiltinPluginDescriptor, ResolvedModBundle } from './types.js';

export const BUILTIN_PLUGIN_DESCRIPTORS: readonly BuiltinPluginDescriptor[] = [
    { id: 'builtin.terrain-props', name: '地形与物件', description: '格面、地表效果与棋盘物件', defaultEnabled: false, available: false },
    { id: 'builtin.dynamic-entities', name: '动态实体', description: '战斗中创建与更新的实体', defaultEnabled: false, available: false },
];

export const availableBuiltinIds = BUILTIN_PLUGIN_DESCRIPTORS.filter(plugin => plugin.available).map(plugin => plugin.id);

// Phase 2 / 3 在此按启用顺序实例化内置插件。
export function createBuiltinPlugins(_enabledIds: readonly string[], _bundle: ResolvedModBundle): BattlePlugin[] {
    return [];
}
