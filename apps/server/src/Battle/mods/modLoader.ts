import { sanitizeAgentPromptPatch } from '../../Agent/prompts/promptCustomization.js';
import type { AgentPromptPatch } from '../../Agent/prompts/promptCustomization.js';
import type {
    CatalogKind, LoadedModSummary, ModContributes, ModEntryRecord, ModPackage, PluginRuntimeConfig, ResolvedModBundle,
} from './types.js';

export { composePromptPatches } from '../../Agent/prompts/composePromptPatches.js';

const catalogs: CatalogKind[] = ['terrains', 'surfaceEffects', 'propPresets', 'maps'];

function plain(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function nonempty(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

// 条目只接受 JSON 数据，避免冻结调用方对象或把可变实例带入对局。
function isJson(value: unknown, parents = new Set<object>()): boolean {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!Array.isArray(value) && !plain(value)) return false;
    if (parents.has(value)) return false;
    parents.add(value);
    const valid = Object.values(value).every(child => isJson(child, parents));
    parents.delete(value);
    return valid;
}

type Validation = { ok: true; value: ModPackage } | { ok: false; error: string };

export function validateModPackage(raw: unknown): Validation {
    if (!plain(raw) || !plain(raw.manifest)) return { ok: false, error: '缺少有效的 manifest 对象' };
    const { id, name, version, description, requires } = raw.manifest;
    if (!nonempty(id) || !/^[a-zA-Z0-9._:-]+$/.test(id)) return { ok: false, error: 'manifest.id 格式无效' };
    if (!nonempty(name) || !nonempty(version)) return { ok: false, error: '名称 name 和版本 version 必须为非空文本' };
    if (description !== undefined && typeof description !== 'string') return { ok: false, error: 'description 必须为文本' };
    if (requires !== undefined && (!Array.isArray(requires) || !requires.length || !requires.every(nonempty))) {
        return { ok: false, error: 'requires 须为非空插件 ID 数组' };
    }
    if (!plain(raw.contributes)) return { ok: false, error: 'contributes 必须为普通对象' };
    const contributes: ModContributes = {};
    for (const key of catalogs) {
        const entries = raw.contributes[key];
        if (entries === undefined) continue;
        if (!Array.isArray(entries)) return { ok: false, error: key + ' 必须为数组' };
        const records: ModEntryRecord[] = [];
        for (const entry of entries) {
            if (!plain(entry) || !nonempty(entry.id)) return { ok: false, error: key + ' 条目需要非空 id' };
            if (entry.visual !== undefined && !plain(entry.visual)) return { ok: false, error: key + ' 的 visual 必须为对象' };
            if (!isJson(entry)) return { ok: false, error: key + ' 条目必须为 JSON 数据' };
            records.push(structuredClone(entry) as ModEntryRecord);
        }
        contributes[key] = records;
    }
    const patches = raw.contributes.promptPatches;
    if (patches !== undefined) {
        if (!plain(patches)) return { ok: false, error: 'promptPatches 必须为对象' };
        contributes.promptPatches = {};
        for (const role of ['setup', 'battle'] as const) {
            if (patches[role] !== undefined) contributes.promptPatches[role] = sanitizeAgentPromptPatch(patches[role]);
        }
    }
    return { ok: true, value: { manifest: { id, name, version, description, requires }, contributes } };
}

function freeze<T>(value: T): T {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
    }
    return value;
}

// Map 自身即使冻结仍能 set。只公开读取操作，包含 forEach 的第三个参数。
function readonlyCatalog(entries: Map<string, ModEntryRecord>): ReadonlyMap<string, ModEntryRecord> {
    const view: ReadonlyMap<string, ModEntryRecord> = {
        size: entries.size,
        get: id => entries.get(id),
        has: id => entries.has(id),
        keys: () => entries.keys(),
        values: () => entries.values(),
        entries: () => entries.entries(),
        [Symbol.iterator]: () => entries.entries(),
        forEach(callback, receiver) {
            entries.forEach((value, id) => callback.call(receiver, value, id, view));
        },
    };
    return Object.freeze(view);
}

function mergeCatalog(key: CatalogKind, layers: readonly ModContributes[]) {
    const entries = new Map<string, ModEntryRecord>();
    for (const layer of layers) {
        for (const record of layer[key] ?? []) {
            const previous = entries.get(record.id);
            const merged = { ...previous, ...structuredClone(record) };
            if (record.visual) merged.visual = { ...previous?.visual, ...merged.visual };
            entries.set(record.id, freeze(merged));
        }
    }
    return readonlyCatalog(entries);
}

export function resolveModBundle(config: PluginRuntimeConfig, availablePluginIds: readonly string[], defaults: ModContributes = {}): ResolvedModBundle {
    const enabledPluginIds = [...new Set(config.enabledPluginIds)].filter(id => availablePluginIds.includes(id));
    const mods: LoadedModSummary[] = [];
    const setupPromptPatches: AgentPromptPatch[] = [];
    const battlePromptPatches: AgentPromptPatch[] = [];
    const layers = [defaults];
    for (const entry of config.mods ?? []) {
        if (entry?.enabled === false) continue;
        const source = entry?.source ?? 'local';
        const result = validateModPackage(entry?.package);
        if (!result.ok) {
            const manifest = plain(entry?.package) && plain(entry.package.manifest) ? entry.package.manifest : {};
            mods.push({ id: nonempty(manifest.id) ? manifest.id : '', name: nonempty(manifest.name) ? manifest.name : '',
                version: nonempty(manifest.version) ? manifest.version : '', source, status: 'invalid', reason: result.error });
            continue;
        }
        const { manifest, contributes } = result.value;
        const { id, name, version } = manifest;
        const missing = manifest.requires?.filter(required => !enabledPluginIds.includes(required));
        if (missing?.length) {
            mods.push({ id, name, version, source, status: 'skipped', reason: '缺少已启用插件：' + missing.join('、') });
            continue;
        }
        mods.push({ id, name, version, source, status: 'loaded' });
        layers.push(contributes);
    }
    for (const layer of layers) {
        if (layer.promptPatches?.setup) setupPromptPatches.push(structuredClone(layer.promptPatches.setup));
        if (layer.promptPatches?.battle) battlePromptPatches.push(structuredClone(layer.promptPatches.battle));
    }
    const merged = {
        terrains: mergeCatalog('terrains', layers),
        maps: mergeCatalog('maps', layers),
        propPresets: mergeCatalog('propPresets', layers),
        surfaceEffects: mergeCatalog('surfaceEffects', layers),
    };
    return freeze({ enabledPluginIds, mods, merged, setupPromptPatches, battlePromptPatches });
}
