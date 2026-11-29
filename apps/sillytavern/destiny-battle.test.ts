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
                    等级: 12, 生命值: { 当前: 42, 上限: { _基础: 56, 额外: 0 } },
                    背景故事: '不能送入模型的背景',
                    背包: { 徽章: { 类型: '身份凭证', 效果: {} }, 药剂: { 类型: '消耗品', 数量: 2 } },
                },
                关系列表: {
                    乌雅娅: { 等级: 24, 好感度: 88, 技能: { 血影跃袭: { 效果: { 跃袭: '向目标跃出' } } } },
                    围观者: { 等级: 100 },
                },
            } };
        },
        readChatVariables: () => ({
            status: { externalAvatars: { partners: { 乌雅娅: { url: 'https://example.com/portrait.webp' } } } },
        }),
    }, new AbortController().signal);

    assert.ok(prepared);
    assert.deepEqual(visits, [8, 7]);
    assert.deepEqual(prepared.participants.map(person => person.name), ['主角', '乌雅娅', '蒙面刺客']);
    assert.deepEqual(prepared.participants.map(person => person.teamId), ['team-1', 'team-2', 'team-2']);
    assert.equal(prepared.participants[1]?.portraitUrl, 'https://example.com/portrait.webp');
    assert.match(prepared.description, /"当前":42/);
    assert.match(prepared.description, /向目标跃出/);
    assert.match(prepared.description, /药剂/);
    assert.doesNotMatch(prepared.description, /徽章|围观者|好感度|不能送入模型的背景|https:\/\//);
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
