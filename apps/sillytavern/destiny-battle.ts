import type { SetupParticipant } from '../server/src/Agent/prepareEncounter.js';

type RecordData = Record<string, unknown>;

interface DestinyParticipant extends SetupParticipant {
    team: string;
}

type MessageVariableScope = { type: 'message'; message_id: number };

interface DestinyVariables {
    readMessageVariables(scope: MessageVariableScope): unknown;
    readChatVariables(): unknown;
    userName?: string;
}

const battleFields = [
    '等级', '生命层级', '种族', '职业', '属性', '生命值', '法力值', '体力值',
    '状态效果', '技能', '装备', '背包', '登神长阶',
];
const inventoryWithoutCombatUse = new Set([
    '货币', '材料', '身份凭证', '文书道具', '任务道具', '任务物品', '杂物', '凭证', '铸造材料', '服装', '时装',
]);
const consumableTypes = new Set(['食品', '食物', '料理', '药剂', '消耗品']);
const combatEffect = /\b(?:HP|MP|SP)\b|生命值|法力值|体力值|回血|回蓝|回体|属性|伤害|防御|治疗|增益|免疫|解毒/i;
const recoveryEffect = /(?:恢复|回复|补充)\s*(?:少量|微量|少许|些许|一点|部分|全部|\d|生命|法力|体力|精神)/;
const statEffect = /(?:攻击力|敏捷|力量|护甲|移动速度)(?:\s*[+＋-]|"\s*:\s*"?[+＋-]?\d)/;
const consumableEffect = /\d|恢复|回复|补充|治愈|提升/;

function record(value: unknown): RecordData | undefined {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as RecordData;
}

function entry(value: unknown, key: string): unknown {
    const data = record(value);
    return data && Object.hasOwn(data, key) ? data[key] : undefined;
}

function characterName(value: unknown): string | undefined {
    for (const field of ['姓名', '名字', '名称', 'name']) {
        const raw = entry(value, field);
        if (typeof raw !== 'string') continue;
        const name = raw.trim();
        if (name && name !== '主角') return name;
    }
}

function inventoryForBattle(value: unknown): unknown {
    const inventory = record(value);
    if (!inventory) return value;
    return Object.fromEntries(Object.entries(inventory).filter(([, item]) => {
        const type = entry(item, '类型');
        if (typeof type !== 'string') return true;
        const category = (type.split('/')[0] ?? '').trim();
        const isDocumentOrQuestSubtype = /^(?:文书|任务)\s*\//.test(type.trim());
        if (!inventoryWithoutCombatUse.has(category) && !isDocumentOrQuestSubtype) return true;

        const effectText = JSON.stringify(['描述', '说明', '效果'].map(field => entry(item, field)));
        const tags = entry(item, '标签');
        const tagText = JSON.stringify(tags ?? null);
        const combatText = `${effectText} ${tagText}`;
        if (combatEffect.test(combatText) || recoveryEffect.test(combatText) || statEffect.test(combatText)
            || /恢复|回复|护盾/.test(tagText)) return true;

        const categories = [entry(item, '分类'), entry(item, '类别'), ...(Array.isArray(tags) ? tags : [tags])];
        const isConsumable = categories.some(category =>
            typeof category === 'string' && consumableTypes.has(category.trim()));
        return isConsumable && consumableEffect.test(effectText);
    }));
}

function parseParticipants(description: string): DestinyParticipant[] | undefined {
    const lines = description.split(/\r?\n/);
    const start = lines.findIndex(line => /^\s*参战\s*[:：]\s*$/.test(line));
    if (start < 0) return;

    const names = new Set<string>();
    const teams = new Map<string, string>();
    const participants: DestinyParticipant[] = [];
    for (const line of lines.slice(start + 1)) {
        const text = line.trim();
        if (!text) continue;
        if (!text.startsWith('-')) break;
        const [name, team, control, extra] = text.slice(1).split(/[｜|]/).map(part => part.trim());
        if (!name || !team || extra !== undefined || (control !== '玩家控制' && control !== 'AI控制')) {
            throw new Error('参战名单格式应为「- 角色全名｜阵营｜玩家控制或AI控制」。新角色的资料放在名单后的「本场情况」里。');
        }
        if (names.has(name)) throw new Error(`参战名单里有重名角色「${name}」，请使用可区分的角色名。`);
        names.add(name);
        if (!teams.has(team)) teams.set(team, `team-${teams.size + 1}`);
        participants.push({
            key: `st-${participants.length + 1}`, name, team, teamId: teams.get(team)!,
            controller: control === '玩家控制' ? 'player' : 'agent',
        });
    }
    if (teams.size < 2 || !participants.some(person => person.controller === 'player')) {
        throw new Error('参战名单至少需要两个阵营和一名玩家控制的角色。');
    }
    return participants;
}

function httpsUrl(value: unknown): string | undefined {
    if (typeof value !== 'string') return;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {
        // 无效地址交给本地头像兜底。
    }
}

function imageUrl(value: unknown): string | undefined {
    const url = httpsUrl(value);
    if (url && !/\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url)) return url;
}

async function resolvePortrait(chat: unknown, name: string, signal: AbortSignal): Promise<string | undefined> {
    const avatars = entry(entry(entry(chat, 'status'), 'externalAvatars'), 'partners');
    const avatar = imageUrl(entry(entry(avatars, name), 'url'));
    if (avatar) return avatar;

    const profile = entry(entry(entry(chat, 'char_info'), 'profiles'), name);
    const galleryPack = httpsUrl(entry(profile, 'gallery_pack_url'));
    if (galleryPack) {
        try {
            const response = await fetch(galleryPack, {
                credentials: 'omit', referrerPolicy: 'no-referrer',
                signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
            });
            if (response.ok) {
                const pack: unknown = await response.json();
                if (entry(pack, 'format') === 'char-info-gallery-pack' && entry(pack, 'version') === 1) {
                    const thumbnail = imageUrl(entry(pack, 'avatarThumbnail'));
                    if (thumbnail) return thumbnail;
                    return galleryPortrait(pack) ?? galleryPortrait(profile);
                }
            }
        } catch {
            signal.throwIfAborted();
        }
    }
    return galleryPortrait(profile);
}

function galleryPortrait(profile: unknown): string | undefined {
    const cover = imageUrl(entry(profile, 'cover_url')) ?? imageUrl(entry(profile, 'url')) ?? imageUrl(profile);
    if (cover) return cover;
    const gallery = entry(profile, 'gallery');
    if (!Array.isArray(gallery)) return;
    for (const picture of gallery) {
        const sources = entry(picture, 'sources');
        const url = imageUrl(entry(picture, 'thumbnail')) ??
            (Array.isArray(sources) ? sources.map(imageUrl).find(Boolean) : imageUrl(entry(picture, 'url') ?? picture));
        if (url) return url;
    }
}

export async function prepareDestinyBattle(
    description: string,
    messageId: number | undefined,
    variables: DestinyVariables,
    signal: AbortSignal,
): Promise<{ description: string; participants: SetupParticipant[] } | undefined> {
    const participants = parseParticipants(description);
    if (!participants) return;

    // 新楼层还未写入 MVU 时，只回查同一聊天的较早楼层。
    let stats: RecordData | undefined;
    for (let floor = messageId ?? -1; floor >= 0 && !stats; floor--) {
        const state = variables.readMessageVariables({ type: 'message', message_id: floor });
        const candidate = record(entry(state, 'stat_data'));
        if (record(entry(candidate, '主角')) || record(entry(candidate, '关系列表'))) stats = candidate;
    }

    const relationships = entry(stats, '关系列表');
    const chat = variables.readChatVariables();
    const protagonist = entry(stats, '主角');
    const protagonistName = characterName(protagonist) ?? characterName({
        姓名: entry(chat, 'userName'), 名字: entry(chat, 'name1'), name: variables.userName,
    });
    const names = new Set<string>();
    const roster = participants.map(participant => {
        const isProtagonist = participant.name === '主角' || participant.name === protagonistName;
        const name = isProtagonist ? protagonistName ?? participant.name : participant.name;
        if (names.has(name)) throw new Error(`参战名单里有重名角色「${name}」，请使用可区分的角色名。`);
        names.add(name);
        return { ...participant, name, isProtagonist };
    });
    const records = await Promise.all(roster.map(async participant => {
        const { key, name, team, teamId, controller, isProtagonist } = participant;
        const data = record(isProtagonist ? protagonist : entry(relationships, name));
        const portraitUrl = await resolvePortrait(chat, name, signal)
            ?? (isProtagonist && name !== '主角' ? await resolvePortrait(chat, '主角', signal) : undefined);
        const combatData = data && Object.fromEntries(battleFields
            .filter(field => Object.hasOwn(data, field))
            .map(field => [field, field === '背包' ? inventoryForBattle(data[field]) : data[field]]));
        const appearance = portraitUrl ? undefined : ['外貌', '外貌特质', '外貌描写', '外观形象']
            .map(field => entry(data, field))
            .find(value => value != null && (typeof value !== 'string' || value.trim() !== ''));
        return {
            participant: { key, name, teamId, controller, portraitUrl },
            input: {
                unitKey: key, 姓名: name, 阵营: team, teamId, controller,
                战斗资料: combatData && Object.keys(combatData).length ? combatData : undefined,
                外貌: appearance, 头像: portraitUrl ? '由程序绑定' : '由内置配图器按 portraitTags 匹配',
            },
        };
    }));
    signal.throwIfAborted();
    return {
        participants: records.map(item => item.participant),
        description: [
            description,
            '',
            '参战资料（命定之诗 MVU 数据）',
            JSON.stringify(records.map(item => item.input)),
        ].join('\n'),
    };
}
