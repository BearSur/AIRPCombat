import type { PortraitResolver } from '../../plugins/dynamicEntities/types.js';
import { createHumanMatcher } from './humanMatcher.js';
import { createMonsterMatcher, isMonsterTags } from './monsterMatcher.js';
import {
    buildPf2ePortraitUrl,
    type Pf2eHumanRecord,
    type Pf2eMonsterRecord,
    type Pf2ePortraitIndex,
    type PortraitTags,
} from './types.js';

interface CompiledIndex {
    readonly origin: string;
    readonly matchHuman: ReturnType<typeof createHumanMatcher>;
    readonly matchMonster: ReturnType<typeof createMonsterMatcher>;
}

const compiledCache = new WeakMap<Pf2ePortraitIndex, CompiledIndex>();

function compileIndex(index: Pf2ePortraitIndex): CompiledIndex {
    const cached = compiledCache.get(index);
    if (cached) return cached;
    const compiled: CompiledIndex = {
        origin: index.origin,
        matchHuman: createHumanMatcher(index.humans),
        matchMonster: createMonsterMatcher(index.monsters),
    };
    compiledCache.set(index, compiled);
    return compiled;
}

function normalizeTagInput(tags: PortraitTags | readonly string[] | undefined, fallbackName?: string): PortraitTags | null {
    if (!tags) return null;
    if (Array.isArray(tags)) {
        const list = tags.map(item => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
        if (!list.length && !fallbackName?.trim()) return null;
        return { 具体物种: list.length ? list : [fallbackName!.trim()], 其他外貌: list };
    }
    return tags as PortraitTags;
}

export function matchPf2ePortrait(
    index: Pf2ePortraitIndex,
    tags: PortraitTags,
    usedIds?: Set<string>,
): { record: Pf2eHumanRecord | Pf2eMonsterRecord; url: string; track: 'human' | 'monster' } | null {
    const compiled = compileIndex(index);
    if (isMonsterTags(tags)) {
        const record = compiled.matchMonster(tags, { usedIds });
        if (!record) return null;
        usedIds?.add(record.id);
        return {
            record,
            url: buildPf2ePortraitUrl(compiled.origin, record.id, record.framing),
            track: 'monster',
        };
    }

    const record = compiled.matchHuman(tags, { usedIds });
    if (!record) return null;
    usedIds?.add(record.id);
    return {
        record,
        url: buildPf2ePortraitUrl(compiled.origin, record.id, record.framing),
        track: 'human',
    };
}

/**
 * 为单场战斗创建带会话级去重池的内置 PF2E 立绘解析器（支持开局批量 + 战中召唤/变身复用）。
 */
export function createPf2ePortraitResolver(
    loadIndex: (signal?: AbortSignal) => Promise<Pf2ePortraitIndex | null>,
): PortraitResolver {
    const usedIds = new Set<string>();
    let cachedIndexPromise: Promise<Pf2ePortraitIndex | null> | undefined;

    async function ensureIndex(signal?: AbortSignal): Promise<Pf2ePortraitIndex | null> {
        if (!cachedIndexPromise) {
            cachedIndexPromise = loadIndex(signal).catch(() => {
                cachedIndexPromise = undefined;
                return null;
            });
        }
        return cachedIndexPromise;
    }

    return async (request, signal) => {
        if (signal?.aborted) return null;
        const normalized = normalizeTagInput(request.portraitTags ?? request.tags, request.name);
        if (!normalized) return null;
        const index = await ensureIndex(signal);
        if (!index || signal?.aborted) return null;
        const matched = matchPf2ePortrait(index, normalized, usedIds);
        if (!matched) return null;
        return { portraitUrl: matched.url };
    };
}
