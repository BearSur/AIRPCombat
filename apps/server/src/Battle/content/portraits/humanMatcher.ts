import { normalizeRoles, normalizeText } from './monsterTaxonomy.js';
import type { Pf2eHumanRecord, PortraitTags } from './types.js';

interface RaceResolution {
    readonly canonicalRace: string;
    readonly bonusFeatures: readonly string[];
    readonly fallbackRaces: readonly string[];
}

const RACE_ALIASES: ReadonlyMap<string, RaceResolution> = new Map([
    ['人类', { canonicalRace: '人类', bonusFeatures: [], fallbackRaces: [] }],
    ['人族', { canonicalRace: '人类', bonusFeatures: [], fallbackRaces: [] }],
    ['精灵', { canonicalRace: '人类', bonusFeatures: ['尖耳'], fallbackRaces: ['黑暗精灵'] }],
    ['高精灵', { canonicalRace: '人类', bonusFeatures: ['尖耳'], fallbackRaces: [] }],
    ['木精灵', { canonicalRace: '人类', bonusFeatures: ['尖耳'], fallbackRaces: [] }],
    ['半精灵', { canonicalRace: '人类', bonusFeatures: ['尖耳'], fallbackRaces: [] }],
    ['黑暗精灵', { canonicalRace: '黑暗精灵', bonusFeatures: ['尖耳'], fallbackRaces: ['人类'] }],
    ['暗精灵', { canonicalRace: '黑暗精灵', bonusFeatures: ['尖耳'], fallbackRaces: ['人类'] }],
    ['卓尔', { canonicalRace: '黑暗精灵', bonusFeatures: ['尖耳'], fallbackRaces: ['人类'] }],
    ['矮人', { canonicalRace: '矮人', bonusFeatures: [], fallbackRaces: ['人类'] }],
    ['半身人', { canonicalRace: '矮人', bonusFeatures: [], fallbackRaces: ['人类'] }],
    ['侏儒', { canonicalRace: '矮人', bonusFeatures: [], fallbackRaces: ['人类'] }],
    ['地精人', { canonicalRace: '绿皮人', bonusFeatures: [], fallbackRaces: [] }],
    ['绿皮人', { canonicalRace: '绿皮人', bonusFeatures: [], fallbackRaces: [] }],
    ['兽人', { canonicalRace: '绿皮人', bonusFeatures: ['獠牙'], fallbackRaces: [] }],
    ['半兽人', { canonicalRace: '绿皮人', bonusFeatures: ['獠牙'], fallbackRaces: ['人类'] }],
    ['动物人', { canonicalRace: '动物人', bonusFeatures: [], fallbackRaces: [] }],
    ['兽人族', { canonicalRace: '动物人', bonusFeatures: [], fallbackRaces: [] }],
    ['亚人兽耳', { canonicalRace: '动物人', bonusFeatures: [], fallbackRaces: ['人类'] }],
    ['猫人', { canonicalRace: '动物人', bonusFeatures: ['猫耳', '猫尾'], fallbackRaces: [] }],
    ['狼人', { canonicalRace: '动物人', bonusFeatures: ['狼耳', '兽耳'], fallbackRaces: [] }],
    ['狐人', { canonicalRace: '动物人', bonusFeatures: ['狐耳', '狐尾'], fallbackRaces: [] }],
    ['鼠人', { canonicalRace: '动物人', bonusFeatures: ['鼠耳'], fallbackRaces: [] }],
    ['蜥蜴人', { canonicalRace: '动物人', bonusFeatures: ['鳞片'], fallbackRaces: [] }],
    ['龙裔', { canonicalRace: '动物人', bonusFeatures: ['鳞片', '龙角'], fallbackRaces: ['魔族'] }],
    ['魔族', { canonicalRace: '魔族', bonusFeatures: ['角'], fallbackRaces: ['人类'] }],
    ['提夫林', { canonicalRace: '魔族', bonusFeatures: ['角'], fallbackRaces: ['人类'] }],
    ['恶魔裔', { canonicalRace: '魔族', bonusFeatures: ['角'], fallbackRaces: ['人类'] }],
    ['翼民', { canonicalRace: '翼民', bonusFeatures: ['翅膀', '羽翼'], fallbackRaces: ['人类'] }],
    ['天狗', { canonicalRace: '翼民', bonusFeatures: ['羽翼', '鸟喙'], fallbackRaces: ['动物人'] }],
    ['天使裔', { canonicalRace: '翼民', bonusFeatures: ['羽翼'], fallbackRaces: ['人类'] }],
    ['阿斯莫', { canonicalRace: '翼民', bonusFeatures: ['羽翼'], fallbackRaces: ['人类'] }],
    ['吸血鬼', { canonicalRace: '吸血鬼', bonusFeatures: ['苍白皮肤'], fallbackRaces: ['人类'] }],
    ['血族', { canonicalRace: '吸血鬼', bonusFeatures: ['苍白皮肤'], fallbackRaces: ['人类'] }],
    ['鱼人', { canonicalRace: '鱼人', bonusFeatures: [], fallbackRaces: ['动物人'] }],
    ['人鱼', { canonicalRace: '鱼人', bonusFeatures: [], fallbackRaces: ['动物人'] }],
    ['半人马', { canonicalRace: '半人马', bonusFeatures: [], fallbackRaces: [] }],
]);

const CLOTHING_SYNONYMS: ReadonlyMap<string, string> = new Map([
    ['重甲', '重甲'], ['板甲', '重甲'], ['铠甲', '重甲'], ['全甲', '重甲'], ['重装', '重甲'],
    ['轻甲', '轻甲'], ['皮甲', '轻甲'], ['锁甲', '轻甲'], ['链甲', '轻甲'], ['胸甲', '轻甲'],
    ['罩袍', '罩袍'], ['法袍', '罩袍'], ['长袍', '罩袍'], ['道袍', '罩袍'], ['斗篷', '罩袍'], ['披风', '罩袍'],
    ['无甲', '无甲'], ['布衣', '无甲'], ['常服', '无甲'], ['礼服', '无甲'], ['劲装', '无甲'], ['便服', '无甲'],
    ['裸露', '裸露'], ['赤膊', '裸露'],
]);

const GENDER_SYNONYMS: ReadonlyMap<string, string> = new Map([
    ['男', '男性'], ['男性', '男性'],
    ['女', '女性'], ['女性', '女性'],
    ['中性', '中性'], ['未知', ''], ['不详', ''],
]);

const AGE_SYNONYMS: ReadonlyMap<string, string> = new Map([
    ['少年', '少年'], ['少女', '少年'], ['儿童', '少年'], ['幼年', '少年'],
    ['青年', '青年'], ['年轻', '青年'], ['成年', '青年'],
    ['中年', '中年'], ['壮年', '中年'],
    ['老年', '老年'], ['年长', '老年'], ['老者', '老年'],
]);

function toStringList(value: unknown): string[] {
    return (Array.isArray(value) ? value : [value])
        .map(normalizeText)
        .filter(Boolean);
}

function normalizeClothing(values: unknown): Set<string> {
    const out = new Set<string>();
    for (const item of toStringList(values)) {
        const mapped = CLOTHING_SYNONYMS.get(item);
        if (mapped) out.add(mapped);
    }
    return out;
}

function normalizeHumanRoles(values: unknown): Set<string> {
    const out = new Set<string>();
    for (const item of toStringList(values)) {
        const canonical = normalizeRoles([item])[0];
        if (canonical) {
            out.add(canonical);
        } else if (item === '工匠学者' || item === '工匠' || item === '学者' || item === '炼金术士') {
            out.add('工匠学者');
        } else if (item === '贵族官员' || item === '贵族' || item === '官员' || item === '领主') {
            out.add('贵族官员');
        } else if (item === '商人平民' || item === '商人' || item === '平民' || item === '村民') {
            out.add('商人平民');
        } else {
            out.add(item);
        }
    }
    return out;
}

function resolveRace(rawRace: string): RaceResolution | null {
    const cleaned = normalizeText(rawRace);
    if (!cleaned) return null;
    const direct = RACE_ALIASES.get(cleaned);
    if (direct) return direct;
    if (/精灵/.test(cleaned)) return { canonicalRace: '人类', bonusFeatures: ['尖耳'], fallbackRaces: ['黑暗精灵'] };
    if (/兽人|半兽/.test(cleaned)) return { canonicalRace: '绿皮人', bonusFeatures: ['獠牙'], fallbackRaces: [] };
    if (/猫|狼|狐|虎|狮|熊|兔|鼠|鸟|鹰|蜥|蛙/.test(cleaned)) return { canonicalRace: '动物人', bonusFeatures: [cleaned], fallbackRaces: [] };
    if (/魔|恶魔|提夫林/.test(cleaned)) return { canonicalRace: '魔族', bonusFeatures: ['角'], fallbackRaces: ['人类'] };
    if (/翼|天使|羽/.test(cleaned)) return { canonicalRace: '翼民', bonusFeatures: ['羽翼'], fallbackRaces: ['人类'] };
    return { canonicalRace: cleaned, bonusFeatures: [], fallbackRaces: ['人类'] };
}

interface PreparedHuman {
    readonly entry: Pf2eHumanRecord;
    readonly race: string;
    readonly gender: string;
    readonly age: string;
    readonly temperament: string;
    readonly hairstyle: ReadonlySet<string>;
    readonly hairColor: string;
    readonly clothing: ReadonlySet<string>;
    readonly roles: ReadonlySet<string>;
    readonly features: ReadonlySet<string>;
    readonly joinedFeatures: string;
    readonly isMaskedOrHelmeted: boolean;
}

interface NormalizedHumanQuery {
    readonly raceInfo: RaceResolution | null;
    readonly gender: string;
    readonly age: string;
    readonly temperament: string;
    readonly hairstyle: ReadonlySet<string>;
    readonly hairColor: string;
    readonly clothing: ReadonlySet<string>;
    readonly roles: ReadonlySet<string>;
    readonly features: readonly string[];
    readonly wantsMaskedOrHelmeted: boolean;
}

function prepareHuman(entry: Pf2eHumanRecord): PreparedHuman {
    const features = toStringList(entry.features ?? []);
    const joinedFeatures = [entry.name, ...features].join(' ');
    return {
        entry,
        race: normalizeText(entry.race ?? ''),
        gender: GENDER_SYNONYMS.get(normalizeText(entry.gender ?? '')) ?? normalizeText(entry.gender ?? ''),
        age: AGE_SYNONYMS.get(normalizeText(entry.age ?? '')) ?? normalizeText(entry.age ?? ''),
        temperament: normalizeText(entry.temperament ?? ''),
        hairstyle: new Set(toStringList(entry.hairstyle ?? [])),
        hairColor: normalizeText(entry.hairColor ?? ''),
        clothing: normalizeClothing(entry.clothing ?? []),
        roles: normalizeHumanRoles(entry.roles ?? []),
        features: new Set(features),
        joinedFeatures,
        isMaskedOrHelmeted: /头盔|面具|蒙面|覆面|遮面|全覆/.test(joinedFeatures) || (!entry.race && !entry.gender),
    };
}

function normalizeHumanQuery(tags: PortraitTags): NormalizedHumanQuery | null {
    const raceInfo = resolveRace(tags.外表种族 ?? '');
    const gender = GENDER_SYNONYMS.get(normalizeText(tags.外表性别 ?? '')) ?? '';
    const age = AGE_SYNONYMS.get(normalizeText(tags.外表年龄 ?? '')) ?? '';
    const temperament = normalizeText(tags.外表气质 ?? '');
    const hairstyle = new Set(toStringList(tags.发型 ?? []));
    const hairColor = normalizeText(tags.发色 ?? '');
    const clothing = normalizeClothing(tags.衣服着装 ?? []);
    const roles = normalizeHumanRoles(tags.战斗定位 ?? []);
    const rawFeatures = toStringList(tags.其他外貌 ?? []);
    const features = [...new Set([...(raceInfo?.bonusFeatures ?? []), ...rawFeatures])];
    const wantsMaskedOrHelmeted = features.some(f => /头盔|面具|蒙面|覆面|遮面|全覆/.test(f))
        || (clothing.has('重甲') && !hairColor && hairstyle.size === 0);

    if (!raceInfo && !gender && roles.size === 0 && clothing.size === 0 && features.length === 0) {
        return null;
    }

    return {
        raceInfo,
        gender,
        age,
        temperament,
        hairstyle,
        hairColor,
        clothing,
        roles,
        features,
        wantsMaskedOrHelmeted,
    };
}

function countOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
    let count = 0;
    for (const item of a) {
        if (b.has(item)) count++;
    }
    return count;
}

function countFeatureHits(queryFeatures: readonly string[], candidate: PreparedHuman): number {
    let count = 0;
    for (const term of queryFeatures) {
        if (candidate.features.has(term) || (term.length >= 2 && candidate.joinedFeatures.includes(term))) {
            count++;
        }
    }
    return count;
}

function scoreHumanCandidate(query: NormalizedHumanQuery, candidate: PreparedHuman, usedIds?: ReadonlySet<string>): number {
    let score = 0;

    // 1. 种族匹配（精确最高，缺失/蒙面次之，回退种族再次）
    if (query.raceInfo) {
        if (candidate.race === query.raceInfo.canonicalRace) {
            score += 45;
        } else if (!candidate.race) {
            score += candidate.isMaskedOrHelmeted && query.wantsMaskedOrHelmeted ? 36 : 18;
        } else if (query.raceInfo.fallbackRaces.includes(candidate.race)) {
            score += 12;
        } else {
            return -1000; // 种族明确冲突直接排除
        }
    }

    // 2. 性别匹配（明确冲突直接排除；缺失时容忍蒙面/无性别图）
    if (query.gender && query.gender !== '中性') {
        if (candidate.gender === query.gender) {
            score += 40;
        } else if (!candidate.gender) {
            score += candidate.isMaskedOrHelmeted && query.wantsMaskedOrHelmeted ? 30 : 10;
        } else {
            return -1000;
        }
    } else if (query.gender === '中性') {
        if (!candidate.gender || candidate.gender === '中性') score += 20;
    }

    // 3. 年龄分级打分（不再因为 PF2E 缺年龄而一刀切丢弃 1,063 张人形！）
    if (query.age) {
        if (candidate.age === query.age) {
            score += 18;
        } else if (!candidate.age) {
            // PF2E 大多数成年/青年人形未填 age，给予温和中性分；老年请求时稍微偏好显式老年
            score += query.age === '老年' || query.age === '少年' ? 4 : 11;
        } else {
            // 明确年龄不符（如请求青年但图是老年）温和扣分但不硬拒
            score -= (query.age === '少年' && candidate.age === '老年') || (query.age === '老年' && candidate.age === '少年') ? 22 : 8;
        }
    }

    // 4. 职业 / 战斗定位（PF2E 强项，战棋辨识度核心）
    const roleHits = countOverlap(query.roles, candidate.roles);
    if (roleHits > 0) score += Math.min(roleHits * 20, 30);

    // 5. 衣服着装（重甲/轻甲/罩袍/无甲）
    const clothingHits = countOverlap(query.clothing, candidate.clothing);
    if (clothingHits > 0) score += Math.min(clothingHits * 14, 24);

    // 6. 外表气质
    if (query.temperament && candidate.temperament === query.temperament) score += 12;

    // 7. 发型与发色
    const hairstyleHits = countOverlap(query.hairstyle, candidate.hairstyle);
    if (hairstyleHits > 0) score += Math.min(hairstyleHits * 8, 14);
    if (query.hairColor && candidate.hairColor === query.hairColor) score += 10;

    // 8. 其他外貌特征（含尖耳/獠牙/武器/蒙面等）
    const featureHits = countFeatureHits(query.features, candidate);
    if (featureHits > 0) score += Math.min(featureHits * 8, 28);

    // 9. 同场去重惩罚
    if (usedIds?.has(candidate.entry.id)) score -= 35;

    return score;
}

export interface HumanMatchOptions {
    readonly usedIds?: ReadonlySet<string>;
}

export function createHumanMatcher(entries: readonly Pf2eHumanRecord[]) {
    const prepared = entries.map(prepareHuman);

    return function matchHuman(tags: PortraitTags, options: HumanMatchOptions = {}): Pf2eHumanRecord | null {
        const query = normalizeHumanQuery(tags);
        if (!query || prepared.length === 0) return null;

        let best: PreparedHuman | null = null;
        let bestScore = -Infinity;

        for (const candidate of prepared) {
            const candidateScore = scoreHumanCandidate(query, candidate, options.usedIds);
            if (candidateScore > bestScore) {
                bestScore = candidateScore;
                best = candidate;
            }
        }

        if (!best || bestScore <= 0) return null;
        return best.entry;
    };
}
