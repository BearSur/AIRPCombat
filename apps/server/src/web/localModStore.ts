import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
    availableBuiltinIds, BUILTIN_PLUGIN_DESCRIPTORS, resolveModBundle, validateModPackage,
    type ModInputEntry, type PluginRuntimeConfig,
} from '../Battle/mods/index.js';
import { WebBattleError } from './battlePageSession.js';

interface StoredConfig {
    enabledPluginIds: string[];
    modOrder: string[];
    disabledModIds: string[];
    importedMods: unknown[];
}

const defaultDirectory = fileURLToPath(new URL('../../../../mods/', import.meta.url));
const configFile = '.mod-config.json';

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function modId(raw: unknown, fallback: string): string {
    if (!record(raw) || !record(raw.manifest)) return fallback;
    const id = raw.manifest.id;
    return typeof id === 'string' && id.trim() ? id : fallback;
}

function stringList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim());
}

function parseJson(raw: string): unknown {
    try { return JSON.parse(raw); }
    catch { throw new WebBattleError(400, 'MOD JSON 格式无效'); }
}

export function parsePluginConfig(raw: unknown): PluginRuntimeConfig {
    if (!record(raw)) throw new WebBattleError(400, 'pluginConfig 必须为对象');
    const { enabledPluginIds, mods } = raw;
    if (enabledPluginIds !== undefined && !stringList(enabledPluginIds)) throw new WebBattleError(400, '插件 ID 列表无效');
    if (mods !== undefined && (!Array.isArray(mods) || !mods.every(entry =>
        record(entry) && 'package' in entry && (entry.enabled === undefined || typeof entry.enabled === 'boolean')
        && (entry.source === undefined || entry.source === 'local' || entry.source === 'imported')))) {
        throw new WebBattleError(400, 'MOD 配置列表无效');
    }
    return { enabledPluginIds, mods };
}

export class LocalModStore {
    constructor(private readonly directory = defaultDirectory) {}

    private readConfig(): StoredConfig {
        const path = join(this.directory, configFile);
        if (!existsSync(path)) return { enabledPluginIds: [], modOrder: [], disabledModIds: [], importedMods: [] };
        const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
        if (!record(raw) || !stringList(raw.enabledPluginIds) || !stringList(raw.modOrder)
            || !stringList(raw.disabledModIds) || !Array.isArray(raw.importedMods)) throw new Error('MOD 配置文件格式无效');
        return {
            enabledPluginIds: raw.enabledPluginIds, modOrder: raw.modOrder,
            disabledModIds: raw.disabledModIds, importedMods: raw.importedMods,
        };
    }

    // 同一服务内同步完成读改写，原子替换避免请求交错和半写入文件。
    private save(config: StoredConfig) {
        mkdirSync(this.directory, { recursive: true });
        const temporary = join(this.directory, randomUUID() + '.tmp');
        writeFileSync(temporary, JSON.stringify(config, null, 2));
        renameSync(temporary, join(this.directory, configFile));
        return this.getState();
    }

    private entries(config: StoredConfig) {
        const files = existsSync(this.directory) ? readdirSync(this.directory, { withFileTypes: true }) : [];
        const entries: { id: string; input: ModInputEntry }[] = [];
        for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
            if (!file.isFile() || !file.name.endsWith('.json') || file.name === configFile) continue;
            const text = readFileSync(join(this.directory, file.name), 'utf8');
            let raw: unknown;
            try { raw = JSON.parse(text); } catch { raw = null; }
            const id = modId(raw, file.name);
            entries.push({ id, input: { package: raw, source: 'local' } });
        }
        for (const [index, pkg] of config.importedMods.entries()) {
            entries.push({ id: modId(pkg, 'imported#' + index), input: { package: pkg, source: 'imported' } });
        }
        const order = new Map(config.modOrder.map((id, index) => [id, index]));
        const unordered = config.modOrder.length;
        return entries.sort((a, b) => (order.get(a.id) ?? unordered) - (order.get(b.id) ?? unordered));
    }

    getState() {
        const config = this.readConfig();
        const entries = this.entries(config);
        const bundle = resolveModBundle({ enabledPluginIds: config.enabledPluginIds, mods: entries.map(e => e.input) }, availableBuiltinIds);
        const mods = entries.map(({ id }, index) => {
            const enabled = !config.disabledModIds.includes(id);
            const summary = bundle.mods[index]!;
            if (enabled || summary.status === 'invalid') return { ...summary, id, enabled };
            return { ...summary, id, enabled, status: 'skipped' as const, reason: '已停用' };
        });
        return { builtinPlugins: BUILTIN_PLUGIN_DESCRIPTORS, mods, enabledPluginIds: bundle.enabledPluginIds };
    }

    resolveForBattle() {
        const config = this.readConfig();
        const mods = this.entries(config).map(({ id, input }) => ({ ...input, enabled: !config.disabledModIds.includes(id) }));
        return resolveModBundle({ enabledPluginIds: config.enabledPluginIds, mods }, availableBuiltinIds);
    }

    importMod(rawJson: unknown) {
        const result = validateModPackage(typeof rawJson === 'string' ? parseJson(rawJson) : rawJson);
        if (!result.ok) throw new WebBattleError(400, result.error);
        const config = this.readConfig();
        const id = result.value.manifest.id;
        if (this.entries(config).some(entry => entry.id === id)) throw new WebBattleError(400, 'MOD ID 已存在：' + id);
        config.importedMods.push(result.value);
        return this.save(config);
    }

    updateConfig(raw: unknown) {
        if (!record(raw)) throw new WebBattleError(400, '需要 MOD 配置对象');
        const config = this.readConfig();
        if (raw.enabledPluginIds !== undefined) {
            if (!stringList(raw.enabledPluginIds)) throw new WebBattleError(400, '插件 ID 列表无效');
            config.enabledPluginIds = [...new Set(raw.enabledPluginIds)].filter(id => availableBuiltinIds.includes(id));
        }
        if (raw.mods !== undefined) {
            if (!Array.isArray(raw.mods)) throw new WebBattleError(400, 'MOD 排序必须为数组');
            const known = new Set(this.entries(config).map(entry => entry.id));
            const order = new Set<string>();
            const disabled = new Set(config.disabledModIds);
            for (const mod of raw.mods) {
                if (!record(mod) || typeof mod.id !== 'string' || !known.has(mod.id) || order.has(mod.id)
                    || typeof mod.enabled !== 'boolean') throw new WebBattleError(400, 'MOD ID 或启停设置无效');
                order.add(mod.id);
                if (mod.enabled) disabled.delete(mod.id);
                else disabled.add(mod.id);
            }
            config.modOrder = [...new Set([...order, ...config.modOrder])];
            config.disabledModIds = [...disabled];
        }
        return this.save(config);
    }

    removeImportedMod(id: string) {
        const config = this.readConfig();
        const index = config.importedMods.findIndex((pkg, i) => modId(pkg, 'imported#' + i) === id);
        if (index < 0) throw new WebBattleError(404, '找不到已导入 MOD：' + id);
        config.importedMods.splice(index, 1);
        config.modOrder = config.modOrder.filter(key => key !== id);
        config.disabledModIds = config.disabledModIds.filter(key => key !== id);
        return this.save(config);
    }
}
