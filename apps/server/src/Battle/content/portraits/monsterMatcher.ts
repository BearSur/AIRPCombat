import {
    areBodyFormsCompatible,
    BUCKET_BY_ID,
    normalizeBodyFormForType,
    normalizeElements,
    normalizeMonsterType,
    normalizeRoles,
    normalizeSize,
    normalizeText,
    resolveMonsterQuery,
} from './monsterTaxonomy.js';
import type { Pf2eMonsterRecord, PortraitTags } from './types.js';

const COLOR_FAMILIES: readonly { key: string; re: RegExp }[] = [
    { key: '白', re: /白|雪|霜|银/ },
    { key: '黑', re: /黑|漆黑|暗黑|墨/ },
    { key: '灰', re: /灰|炭/ },
    { key: '红', re: /红|赤|猩|朱|绯|血红/ },
    { key: '蓝', re: /蓝|青|碧|靛|蔚/ },
    { key: '绿', re: /绿|翠|苔|橄榄/ },
    { key: '黄', re: /黄|金|琥珀/ },
    { key: '棕', re: /棕|褐|土黄|古铜|铜|黄铜/ },
    { key: '紫', re: /紫|绛/ },
    { key: '橙', re: /橙|橘/ },
    { key: '粉', re: /粉|桃/ },
];

const MATERIAL_FAMILIES: readonly { key: string; re: RegExp }[] = [
    { key: '毛皮', re: /毛|皮毛|鬃/ },
    { key: '鳞片', re: /鳞|甲片/ },
    { key: '羽毛', re: /羽|翎/ },
    { key: '骨骼', re: /骨|骸/ },
    { key: '金属', re: /金属|铁|钢|铜|黄铜|青铜|精金|重甲|板甲|铠甲|发条|机械/ },
    { key: '岩石', re: /岩|石|晶|水晶|土/ },
    { key: '黏液', re: /黏液|胶质|软泥|果冻|半透明|液体/ },
    { key: '植物', re: /木|藤|叶|花|苔|菌|蘑菇/ },
];

function toStringList(value: unknown): string[] {
    return (Array.isArray(value) ? value : [value])
        .map(normalizeText)
        .filter(Boolean);
}

function extractColorAndMaterial(texts: readonly string[]): { colors: Set<string>; materials: Set<string> } {
    const joined = texts.join(' ');
    const colors = new Set<string>();
    const materials = new Set<string>();
    for (const { key, re } of COLOR_FAMILIES) {
        if (re.test(joined)) colors.add(key);
    }
    for (const { key, re } of MATERIAL_FAMILIES) {
        if (re.test(joined)) materials.add(key);
    }
    return { colors, materials };
}

function inferQuerySize(explicitSize: unknown, species: readonly string[], features: readonly string[]): string {
    const direct = normalizeSize(explicitSize);
    if (direct) return direct;
    const text = [...species, ...features].join(' ');
    if (/幼年|幼体|雏龙|幼龙|矮小|迷你|微型|娇小/.test(text)) return '小型';
    if (/巨型|庞大|巨大|硕大|庞然|古龙|泰坦/.test(text)) return '大型';
    return '';
}

function countSetOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
    let count = 0;
    for (const item of a) {
        if (b.has(item)) count++;
    }
    return count;
}

function countKeywordMatches(queryTerms: readonly string[], candidateKeywords: ReadonlySet<string>, candidateJoined: string): number {
    let matches = 0;
    for (const term of queryTerms) {
        if (candidateKeywords.has(term)) {
            matches++;
        } else if (term.length >= 2 && candidateJoined.includes(term)) {
            matches++;
        }
    }
    return matches;
}

export function isMonsterTags(tags: PortraitTags | undefined): boolean {
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return false;
    const explicitType = normalizeText(tags.对象类型);
    if (explicitType === '怪物' || explicitType === '魔物') return true;
    if (explicitType === '人形' || explicitType === '人形角色' || explicitType === '人类') return false;
    if (normalizeText(tags.外表种族)) return false;
    return Boolean(
        toStringList(tags.具体物种).length
        || normalizeText(tags.怪物大类)
        || normalizeText(tags.身体形态),
    );
}

interface NormalizedMonsterQuery {
    readonly species: readonly string[];
    readonly category: string;
    readonly bodyForm: string;
    readonly elements: ReadonlySet<string>;
    readonly elementList: readonly string[];
    readonly roles: ReadonlySet<string>;
    readonly size: string;
    readonly temperament: string;
    readonly features: readonly string[];
    readonly colors: ReadonlySet<string>;
    readonly materials: ReadonlySet<string>;
}

function normalizeMonsterQuery(tags: PortraitTags): NormalizedMonsterQuery | null {
    const species = toStringList(tags.具体物种);
    const category = normalizeText(tags.怪物大类);
    const bodyForm = normalizeText(tags.身体形态);
    const elements = normalizeElements(tags.属性元素);
    const roles = normalizeRoles(tags.战斗定位);
    const temperament = normalizeText(tags.外表气质);
    const features = toStringList(tags.其他外貌);
    const size = inferQuerySize(tags.体型, species, features);

    if (!species.length && !category) return null;

    const { colors, materials } = extractColorAndMaterial([...features, ...species]);
    return {
        species,
        category,
        bodyForm,
        elements: new Set(elements),
        elementList: elements,
        roles: new Set(roles),
        size,
        temperament,
        features,
        colors,
        materials,
    };
}

interface PreparedMonster {
    readonly entry: Pf2eMonsterRecord;
    readonly monsterType: string;
    readonly exactNames: ReadonlySet<string>;
    readonly elements: ReadonlySet<string>;
    readonly roles: ReadonlySet<string>;
    readonly keywords: ReadonlySet<string>;
    readonly joinedText: string;
    readonly colors: ReadonlySet<string>;
    readonly materials: ReadonlySet<string>;
    readonly size: string | null;
    readonly temperament: string;
    readonly bodyForm: string;
}

function prepareEntry(entry: Pf2eMonsterRecord): PreparedMonster {
    const firstBucket = entry.buckets[0];
    const firstBucketDef = firstBucket ? BUCKET_BY_ID.get(firstBucket) : undefined;
    const monsterType = normalizeMonsterType(entry.monsterType)
        || firstBucketDef?.monsterType
        || '';
    const exactNames = new Set(toStringList([...(entry.exactNames ?? []), entry.name]));
    const elements = new Set(normalizeElements(entry.elements ?? []));
    const roles = new Set(normalizeRoles(entry.roles ?? []));
    const keywordsList = toStringList(entry.keywords ?? []);
    const keywords = new Set(keywordsList);
    const skinColor = normalizeText(entry.skinColor ?? '');
    const { colors, materials } = extractColorAndMaterial([skinColor, entry.name, ...keywordsList]);

    return {
        entry,
        monsterType,
        exactNames,
        elements,
        roles,
        keywords,
        joinedText: [entry.name, skinColor, ...keywordsList].join(' '),
        colors,
        materials,
        size: normalizeSize(entry.size) || null,
        temperament: normalizeText(entry.temperament ?? ''),
        bodyForm: normalizeBodyFormForType(monsterType, entry.bodyForm),
    };
}

function scoreCandidate(
    query: NormalizedMonsterQuery,
    candidate: PreparedMonster,
    normalizedQueryForm: string,
    usedIds?: ReadonlySet<string>,
): { visualScore: number; totalScore: number } {
    let visualScore = 0;

    // 1. 物种名贴合度
    let exactHit = false;
    const primarySpecies = query.species[0];
    if (primarySpecies) {
        if (candidate.exactNames.has(primarySpecies)) {
            visualScore += 30;
            exactHit = true;
        } else {
            for (const name of candidate.exactNames) {
                if (name.length >= 2 && (primarySpecies.includes(name) || name.includes(primarySpecies))) {
                    visualScore += 18;
                    exactHit = true;
                    break;
                }
            }
        }
    }
    if (!exactHit) {
        for (const sp of query.species.slice(1)) {
            if (candidate.exactNames.has(sp)) {
                visualScore += 6;
                break;
            }
            if (sp.length >= 2 && candidate.joinedText.includes(sp)) {
                visualScore += 15;
                break;
            }
        }
    }

    // 2. 属性元素命中（+15 / 项）
    visualScore += countSetOverlap(query.elements, candidate.elements) * 15;

    // 3. 战斗定位命中（+12 / 项）
    visualScore += countSetOverlap(query.roles, candidate.roles) * 12;

    // 4. 主色 / 体表材质命中（最高 +10）
    const colorHit = countSetOverlap(query.colors, candidate.colors) > 0;
    const materialHit = countSetOverlap(query.materials, candidate.materials) > 0;
    if (colorHit && materialHit) visualScore += 10;
    else if (colorHit) visualScore += 7;
    else if (materialHit) visualScore += 5;

    // 5. 体型软加分（命中 +8，缺失绝不扣分）
    if (query.size && candidate.size && query.size === candidate.size) {
        visualScore += 8;
    }

    // 6. 精确形态加分
    if (normalizedQueryForm && candidate.bodyForm === normalizedQueryForm) {
        visualScore += 4;
    }

    // 7. 外表气质一致（+6）
    if (query.temperament && query.temperament === candidate.temperament) {
        visualScore += 6;
    }

    // 8. 其他外貌 / keywords 重叠（+5 / 项，封顶 +25）
    const featureHits = countKeywordMatches(query.features, candidate.keywords, candidate.joinedText);
    if (featureHits > 0) {
        visualScore += Math.min(featureHits * 5, 25);
    }

    // 9. 同场杂兵去重惩罚
    const duplicatePenalty = usedIds?.has(candidate.entry.id) ? 20 : 0;

    return {
        visualScore,
        totalScore: visualScore - duplicatePenalty,
    };
}

export interface MonsterMatchOptions {
    readonly usedIds?: ReadonlySet<string>;
}

export function createMonsterMatcher(entries: readonly Pf2eMonsterRecord[]) {
    const typeIndex = new Map<string, PreparedMonster[]>();

    for (const rawEntry of entries) {
        if (!rawEntry.id) continue;
        const prepared = prepareEntry(rawEntry);
        if (prepared.monsterType) {
            const list = typeIndex.get(prepared.monsterType) ?? [];
            list.push(prepared);
            typeIndex.set(prepared.monsterType, list);
        }
    }

    return function matchMonster(requestedTags: PortraitTags, options: MonsterMatchOptions = {}): Pf2eMonsterRecord | null {
        const query = normalizeMonsterQuery(requestedTags);
        if (!query) return null;

        const resolved = resolveMonsterQuery({
            species: query.species,
            category: query.category,
            elements: query.elementList,
            features: query.features,
        });
        if (!resolved) return null;

        const { monsterType, bucketId, tier, nearGroup, fromTypeFallback } = resolved;
        const normalizedQueryForm = normalizeBodyFormForType(monsterType, query.bodyForm, query.species.join(' '));

        // 第 1 层：严格锁定怪物类型（绝不跨界）
        const typePool = typeIndex.get(monsterType) ?? [];

        // 第 2 层：身体形态过滤
        const formPool = typePool.filter(c => areBodyFormsCompatible(monsterType, bucketId, normalizedQueryForm, c.bodyForm));

        // 第 3 层：类型专属子桶（中档精确桶为空时，允许在同 monsterType + 同形态内回退 nearGroup）
        let bucketPool = formPool.filter(c => c.entry.buckets.includes(bucketId));
        if (!bucketPool.length && tier === 'medium' && nearGroup) {
            bucketPool = formPool.filter(c => c.entry.nearGroups?.includes(nearGroup));
        }
        if (!bucketPool.length) return null;

        // 第 4 层：桶内软加分排序
        const scored = bucketPool
            .map(candidate => ({
                candidate,
                ...scoreCandidate(query, candidate, normalizedQueryForm, options.usedIds),
            }))
            .sort((a, b) => b.totalScore - a.totalScore || b.visualScore - a.visualScore);

        const best = scored[0];
        if (!best) return null;
        if (fromTypeFallback && best.visualScore < 15) return null;

        return best.candidate.entry;
    };
}
