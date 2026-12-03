import type { AgentPromptPatch, PromptPresetOverrides } from '../../Agent/prompts/promptCustomization.js';

export interface ModManifest {
    id: string;
    name: string;
    version: string;
    description?: string;
    requires?: string[];
}

export interface ModEntryRecord extends Record<string, unknown> {
    id: string;
    visual?: Record<string, unknown>;
}

export interface ModContributes {
    terrains?: ModEntryRecord[];
    surfaceEffects?: ModEntryRecord[];
    propPresets?: ModEntryRecord[];
    maps?: ModEntryRecord[];
    promptPatches?: PromptPresetOverrides;
}

export interface ModPackage {
    manifest: ModManifest;
    contributes: ModContributes;
}

export interface ModInputEntry {
    package: unknown;
    enabled?: boolean;
    source?: 'local' | 'imported';
}

export interface PluginRuntimeConfig {
    enabledPluginIds?: string[];
    mods?: ModInputEntry[];
}

export interface LoadedModSummary {
    id: string;
    name: string;
    version: string;
    source: 'local' | 'imported';
    status: 'loaded' | 'skipped' | 'invalid';
    reason?: string;
}

export interface BuiltinPluginDescriptor {
    id: string;
    name: string;
    description: string;
    defaultEnabled: boolean;
    available: boolean;
}

export type CatalogKind = 'terrains' | 'surfaceEffects' | 'propPresets' | 'maps';

export interface ResolvedModBundle {
    readonly enabledPluginIds: readonly string[];
    readonly mods: readonly LoadedModSummary[];
    readonly merged: Readonly<Record<CatalogKind, ReadonlyMap<string, ModEntryRecord>>>;
    readonly setupPromptPatches: readonly AgentPromptPatch[];
    readonly battlePromptPatches: readonly AgentPromptPatch[];
}
