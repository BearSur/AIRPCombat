import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareDestinyBattle } from './destiny-battle.js';

const roster = [
    '战斗标题：仓楼伏击',
    '参战：',
    '- 主角｜玩家方｜玩家控制',
    '- 乌雅娅｜敌方｜AI控制',
    '- 蒙面刺客｜敌方｜AI控制',
    '本场情况：蒙面刺客是刚登场的持匕首敌人。',
].join('\n');

test('只将开战楼层的参战者战斗资料交给 Agent，并保留临时敌人', async () => {
    const visits: number[] = [];
    const prepared = await prepareDestinyBattle(roster, 8, {
        readMessageVariables: ({ message_id }) => {
            visits.push(message_id);
            if (message_id === 8) return {};
            assert.equal(message_id, 7);
            return { stat_data: {
                主角: {
                    姓名: '主角', 名字: '  伊澜  ', 等级: 12, 生命值: { 当前: 42, 上限: { _基础: 56, 额外: 0 } },
                    背景故事: '不能送入模型的背景',
                    背包: {
                        徽章: { 类型: '身份凭证', 效果: {} },
                        药剂: { 类型: '消耗品', 数量: 2 },
                        麦饼: { 类型: '食品', 效果: { 生命值: 0.1 } },
                        药糖: { 类型: '任务物品', 分类: '食品', 效果: '每颗 +0.1' },
                        糖丸: { 类型: '杂物', 标签: ['消耗品'], 效果: { 幸福感: 0.1 } },
                        解毒徽记: { 类型: '杂物', 描述: '使用后解毒' },
                        任务文书: { 类型: '文书道具', 效果: { 说明: '记载第 3 次宫廷会晤' } },
                        钱袋: { 类型: '货币', 描述: '内有 20 枚铜币' },
                    },
                },
                关系列表: {
                    乌雅娅: { 等级: 24, 好感度: 88, 技能: { 血影跃袭: { 效果: { 跃袭: '向目标跃出' } } } },
                    围观者: { 等级: 100 },
                },
            } };
        },
        readChatVariables: () => ({
            userName: '酒馆人设',
            status: { externalAvatars: { partners: {
                主角: { url: 'https://example.com/protagonist.webp' },
                乌雅娅: { url: 'https://example.com/portrait.webp' },
            } } },
        }),
    }, new AbortController().signal);

    assert.ok(prepared);
    assert.deepEqual(visits, [8, 7]);
    assert.deepEqual(prepared.participants.map(person => person.name), ['伊澜', '乌雅娅', '蒙面刺客']);
    assert.deepEqual(prepared.participants.map(person => person.teamId), ['team-1', 'team-2', 'team-2']);
    assert.equal(prepared.participants[0]?.portraitUrl, 'https://example.com/protagonist.webp');
    assert.equal(prepared.participants[1]?.portraitUrl, 'https://example.com/portrait.webp');
    const prefix = roster + '\n\n参战资料（命定之诗 MVU 数据）\n';
    assert.ok(prepared.description.startsWith(prefix));
    const [protagonist] = JSON.parse(prepared.description.slice(prefix.length));
    assert.equal(protagonist.姓名, '伊澜');
    assert.deepEqual(Object.keys(protagonist.战斗资料.背包), ['药剂', '麦饼', '药糖', '糖丸', '解毒徽记']);
    assert.match(prepared.description, /"当前":42/);
    assert.match(prepared.description, /向目标跃出/);
    assert.doesNotMatch(prepared.description, /每个参战者按给出的 unitKey|徽章|任务文书|钱袋|围观者|好感度|不能送入模型的背景|https:\/\//);
});

test('过滤非战斗背包类型及其斜杠子类型，保留标签标明战斗用途的物品', async () => {
    const prepared = await prepareDestinyBattle(roster, 1, {
        readMessageVariables: () => ({ stat_data: { 主角: { 背包: {
            钢笔: { 类型: '  杂物/文具  ' },
            收纳盒: { 类型: '杂物/收纳' },
            矿石: { 类型: '材料/矿石' },
            钢锭: { 类型: '铸造材料' },
            通行证: { 类型: '凭证' },
            书信: { 类型: '文书/信件' },
            委托物: { 类型: '任务/委托物' },
            布衣: { 类型: '服装' },
            斗篷: { 类型: '服装/外套' },
            礼服: { 类型: '时装' },
            面具: { 类型: '时装/饰品' },
            银币: { 类型: '货币/银币' },
            恢复糖: { 类型: '杂物', 标签: ['恢复'] },
            回复露: { 类型: '杂物', 标签: '回复' },
            护符: { 类型: '杂物', 标签: ['护盾'] },
            火焰瓶: { 类型: '杂物/投掷品', 标签: ['范围伤害'] },
            磨刀石: { 类型: '杂物', 标签: ['攻击力 +2'] },
            纪念品: { 类型: '杂物', 标签: ['消耗品', '第 2 批'] },
        } } } }),
        readChatVariables: () => ({}),
    }, new AbortController().signal);

    assert.ok(prepared);
    const [protagonist] = JSON.parse(prepared.description.split('\n').at(-1)!);
    assert.deepEqual(Object.keys(protagonist.战斗资料.背包), ['恢复糖', '回复露', '护符', '火焰瓶', '磨刀石']);
});

test('未绑定头像时按顺序读取首个有效的外貌字段', async () => {
    for (const [appearanceFields, expected] of [
        [{ 外貌: '灰发', 外貌特质: '黑发', 外貌描写: '银发', 外观形象: '金发' }, '灰发'],
        [{ 外貌特质: '黑发', 外貌描写: '银发', 外观形象: '金发' }, '黑发'],
        [{ 外貌: '  ', 外貌描写: '银发', 外观形象: '金发' }, '银发'],
        [{ 外貌特质: null, 外貌描写: '', 外观形象: '金发' }, '金发'],
    ] as const) {
        const prepared = await prepareDestinyBattle(roster, 1, {
            readMessageVariables: () => ({ stat_data: { 主角: appearanceFields } }),
            readChatVariables: () => ({}),
        }, new AbortController().signal);

        assert.ok(prepared);
        const [protagonist] = JSON.parse(prepared.description.split('\n').at(-1)!);
        assert.equal(protagonist.外貌, expected);
    }
});

test('名单直接写真名时使用主角档案，并优先读取真名头像', async () => {
    const prepared = await prepareDestinyBattle(roster.replace('- 主角｜', '- 伊澜｜'), 1, {
        readMessageVariables: () => ({ stat_data: {
            主角: { name: '伊澜', 等级: 12, 外观形象: '银发' },
            关系列表: { 伊澜: { 等级: 99 } },
        } }),
        readChatVariables: () => ({ char_info: { profiles: {
            主角: { cover_url: 'https://example.com/alias.webp' },
            伊澜: { cover_url: 'https://example.com/real.webp' },
        } } }),
    }, new AbortController().signal);
    assert.equal(prepared?.participants[0]?.name, '伊澜');
    assert.equal(prepared?.participants[0]?.portraitUrl, 'https://example.com/real.webp');
    assert.match(prepared?.description ?? '', /"姓名":"伊澜".*"战斗资料":\{"等级":12\}/);
    assert.doesNotMatch(prepared?.description ?? '', /"等级":99|"外貌"/);
});

test('主角档案缺少姓名时依次使用聊天变量、人设名和原名单名', async () => {
    for (const [chat, userName, expected] of [
        [{ userName: '  聊天姓名  ' }, '人设名', '聊天姓名'],
        [{ userName: '主角' }, '  人设名  ', '人设名'],
        [{}, undefined, '主角'],
    ] as const) {
        const prepared = await prepareDestinyBattle(roster, 1, {
            readMessageVariables: () => ({ stat_data: { 主角: { 名称: '  ', 等级: 12 } } }),
            readChatVariables: () => chat,
            userName,
        }, new AbortController().signal);
        assert.equal(prepared?.participants[0]?.name, expected);
        assert.ok(prepared?.description.includes(`"姓名":"${expected}"`));
    }
});

test('头像缺失时读取远程图库的缩略图，对异常协议回退到静态相册', async t => {
    const remote = t.mock.method(globalThis, 'fetch', async (url: URL | RequestInfo) => Response.json(
        url === 'https://example.com/a.json'
            ? { format: 'char-info-gallery-pack', version: 1, avatarThumbnail: 'https://example.com/thumb.webp' }
            : { version: 2 },
    ));
    const prepared = await prepareDestinyBattle(roster, 0, {
        readMessageVariables: () => undefined,
        readChatVariables: () => ({ char_info: { profiles: {
            主角: { gallery_pack_url: 'https://example.com/a.json' },
            乌雅娅: {
                gallery_pack_url: 'https://example.com/b.json',
                gallery: [{ sources: ['https://example.com/video.mp4', 'https://example.com/still.webp'] }],
            },
        } } }),
    }, new AbortController().signal);
    assert.equal(remote.mock.callCount(), 2);
    assert.deepEqual(prepared?.participants.map(person => person.portraitUrl), [
        'https://example.com/thumb.webp', 'https://example.com/still.webp', undefined,
    ]);
});

test('沿用旧开战格式时不读取变量，明确使用新格式时拒绝重名', async () => {
    const variables = {
        readMessageVariables: () => assert.fail('旧流程不读取变量'),
        readChatVariables: () => assert.fail('旧流程不读取变量'),
    };
    const signal = new AbortController().signal;
    assert.equal(await prepareDestinyBattle('参战单位：主角、刺客', 12, variables, signal), undefined);
    await assert.rejects(prepareDestinyBattle(
        '参战：\n- 主角｜玩家方｜玩家控制\n- 主角｜敌方｜AI控制',
        12, variables, signal,
    ), /重名/);
});
