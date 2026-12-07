import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    classifyMonsterRecord,
    inferBodyFormFromVisual,
    inferElementsFromText,
    inferRolesFromText,
    inferSizeSchemeC,
    inferTemperamentFromText,
    normalizeBodyFormForType,
    normalizeElements,
    normalizeRoles,
    normalizeText,
} from '../apps/server/dist/Battle/content/portraits/monsterTaxonomy.js';

const PF2E_ORIGIN = 'https://portraits.superdogg.workers.dev';
const IMAGE_PREFIX = 'token2/portraits/';
const IMAGE_SUFFIX = '.webp';

function uniqueStrings(list) {
    const out = [];
    const seen = new Set();
    for (const raw of list) {
        const value = normalizeText(raw);
        if (!value || seen.has(value)) continue;
        seen.add(value);
        out.push(value);
    }
    return out;
}

function compactImageId(imagePath) {
    if (typeof imagePath !== 'string' || !imagePath.startsWith(IMAGE_PREFIX) || !imagePath.endsWith(IMAGE_SUFFIX)) {
        return null;
    }
    const rel = imagePath.slice(IMAGE_PREFIX.length, -IMAGE_SUFFIX.length);
    const parts = rel.split('/');
    if (!rel || parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f\x7f]/.test(part))) {
        return null;
    }
    return rel;
}

function compactFraming(row) {
    const raw = normalizeText(row.framing || '');
    if (raw === '半身肖像') return 'bust';
    if (raw === '骑乘或大型' || raw === '非生物构图') return 'large';
    if (typeof row.width === 'number' && typeof row.height === 'number' && row.width > row.height * 1.12) {
        return 'large';
    }
    return 'full';
}

function trimOptional(value) {
    const text = normalizeText(value);
    return text || undefined;
}

function omitEmpty(obj) {
    return Object.fromEntries(Object.entries(obj).filter(([, value]) => {
        if (value === undefined || value === null || value === '') return false;
        if (Array.isArray(value) && value.length === 0) return false;
        return true;
    }));
}

function buildHumanEntry(row) {
    const id = compactImageId(row.image);
    if (!id) return null;
    const tags = row.tags && typeof row.tags === 'object' ? row.tags : {};
    const features = uniqueStrings([
        ...(Array.isArray(tags.其他外貌) ? tags.其他外貌 : []),
        ...(Array.isArray(row.keywords) ? row.keywords : []),
    ]);
    const hairstyle = uniqueStrings(Array.isArray(tags.发型) ? tags.发型 : []);
    const clothing = uniqueStrings(Array.isArray(tags.衣服着装) ? tags.衣服着装 : []);
    const roles = uniqueStrings(Array.isArray(row.role_tags) ? row.role_tags : []);

    return omitEmpty({
        id,
        name: trimOptional(row.name_zh) ?? trimOptional(row.name_en) ?? id.split('/').at(-1),
        framing: compactFraming(row),
        race: trimOptional(tags.外表种族),
        gender: trimOptional(tags.外表性别),
        age: trimOptional(tags.外表年龄),
        temperament: trimOptional(tags.外表气质),
        hairstyle,
        hairColor: trimOptional(tags.发色),
        clothing,
        roles,
        features,
    });
}

function buildMonsterEntry(row) {
    const id = compactImageId(row.image);
    if (!id) return null;
    const tags = row.tags && typeof row.tags === 'object' ? row.tags : null;
    const names = uniqueStrings([
        ...(Array.isArray(tags?.具体物种) ? tags.具体物种 : []),
        row.name_zh,
    ]);
    const skinColor = normalizeText(row.skin_color || '');
    const rawElements = Array.isArray(tags?.属性元素) && tags.属性元素.length
        ? normalizeElements(tags.属性元素)
        : inferElementsFromText(`${row.visual?.['武器道具与特效'] ?? ''} ${row.visual?.['体表与着装'] ?? ''} ${(row.keywords ?? []).join(' ')}`);

    const classified = classifyMonsterRecord({
        names,
        nameEn: row.name_en,
        category: tags?.怪物大类 ?? '',
        elements: rawElements,
        keywords: row.keywords ?? [],
        visualIdentity: row.visual?.['主体与身份'] ?? '',
        description: row.description ?? '',
        skinColor,
    });
    if (!classified.monsterType || !classified.buckets.length) return null;

    const rawBodyForm = tags?.身体形态 || inferBodyFormFromVisual({
        monsterType: classified.monsterType,
        keywords: row.keywords ?? [],
        visual: row.visual ?? {},
        description: row.description ?? '',
        buckets: classified.buckets,
    });
    const bodyForm = normalizeBodyFormForType(
        classified.monsterType,
        rawBodyForm,
        `${names.join(' ')} ${row.visual?.['主体与身份'] ?? ''} ${row.description ?? ''}`,
    );
    const roles = Array.isArray(row.role_tags) && row.role_tags.length
        ? normalizeRoles(row.role_tags)
        : inferRolesFromText(`${row.name_zh ?? ''} ${row.visual?.['主体与身份'] ?? ''} ${(row.keywords ?? []).join(' ')}`);
    const temperament = tags?.外表气质 || inferTemperamentFromText(`${row.visual?.['头面与神情'] ?? ''} ${(row.keywords ?? []).join(' ')} ${row.description ?? ''}`);
    const keywords = uniqueStrings([
        ...(Array.isArray(tags?.其他外貌) ? tags.其他外貌 : []),
        ...(Array.isArray(row.keywords) ? row.keywords : []),
    ]);
    const size = inferSizeSchemeC({
        text: `${row.name_zh ?? ''} ${row.visual?.['主体与身份'] ?? ''} ${row.description ?? ''}`,
        nameEn: row.name_en ?? '',
        monsterType: classified.monsterType,
        buckets: classified.buckets,
    });

    return omitEmpty({
        id,
        name: trimOptional(row.name_zh) ?? names[0] ?? trimOptional(row.name_en) ?? id.split('/').at(-1),
        nameEn: trimOptional(row.name_en),
        framing: compactFraming(row),
        monsterType: classified.monsterType,
        tier: classified.tier,
        buckets: classified.buckets,
        nearGroups: classified.nearGroups,
        bodyForm,
        size: size || undefined,
        exactNames: names,
        elements: rawElements,
        roles,
        skinColor: skinColor || undefined,
        temperament: temperament || undefined,
        keywords,
    });
}

async function main() {
    const scriptDir = dirname(fileURLToPath(import.meta.url));
    const repoRoot = resolve(scriptDir, '..');
    const sourceArg = process.argv[2];
    const sourcePath = sourceArg
        ? resolve(sourceArg)
        : resolve(repoRoot, '../SuperDog/collections/pf2e-token-pack/PF2E识图索引.jsonl');
    const outputPath = resolve(repoRoot, 'apps/battle-ui/assets/portraits/pf2e-index.json');

    const lines = (await readFile(sourcePath, 'utf8')).split(/\r?\n/);
    const humans = [];
    const monsters = [];
    const seenIds = new Set();

    for (const line of lines) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row.usable !== '单体立绘' || !row.tags || !/^[a-f0-9]{64}$/.test(row.sha256 || '')) continue;
        if (row.subject_type === '人形角色') {
            const entry = buildHumanEntry(row);
            if (entry && !seenIds.has(entry.id)) {
                seenIds.add(entry.id);
                humans.push(entry);
            }
        } else if (row.subject_type === '怪物') {
            const entry = buildMonsterEntry(row);
            if (entry && !seenIds.has(entry.id)) {
                seenIds.add(entry.id);
                monsters.push(entry);
            }
        }
    }

    const payload = {
        version: 1,
        origin: PF2E_ORIGIN,
        humans,
        monsters,
    };
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, JSON.stringify(payload), 'utf8');
    console.log(`已生成精简 PF2E 立绘索引：${outputPath}`);
    console.log(`人形 ${humans.length} 张，怪物 ${monsters.length} 张，总计 ${humans.length + monsters.length} 张`);
}

await main();
