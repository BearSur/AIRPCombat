import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBattleRecord, RECORD_HEADER } from './battle-record.js';

test('formats round logs, resolves unit references, and summarizes final status', () => {
    const output = formatBattleRecord({
        title: '黑森林伏击战',
        playerUnitIds: ['unit_1', 'unit_10'],
        openingUnits: [
            { id: 'unit_3', name: '哥布林斥候', teamId: 'enemy' },
            { id: 'unit_4', name: '哥布林弓手', teamId: 'enemy' },
            { id: 'unit_1', name: '艾琳', teamId: 'player' },
            { id: 'unit_10', name: '莱昂', teamId: 'player' },
        ],
        finalUnits: [
            {
                id: 'unit_1',
                name: '艾琳',
                teamId: 'player',
                resources: {
                    HP: { current: 24, max: 30 },
                    ACTION: { current: 0, max: 1 },
                    BONUS_ACTION: { current: 1, max: 1 },
                    REACTION: { current: 1, max: 1 },
                    MOVE: { current: 2, max: 6 },
                },
                buffs: [{ name: '护盾', remainingRounds: 1 }, { name: '已过期', remainingRounds: 0 }],
            },
            {
                id: 'unit_10',
                name: '莱昂',
                teamId: 'player',
                resources: {
                    HP: { current: 20, max: 20 },
                    MP: { current: 4, max: 10 },
                },
            },
            {
                id: 'unit_3',
                name: '哥布林斥候',
                teamId: 'enemy',
                resources: { HP: { current: 0, max: 15 } },
            },
            {
                id: 'unit_4',
                name: '哥布林弓手',
                teamId: 'enemy',
                resources: { HP: { current: 0, max: 18 } },
            },
        ],
        logs: [
            { round: 1, text: '[[unit_1]] 对 [[unit_3]] 使用长剑攻击，造成 9 点物理伤害。' },
            { round: 1, text: 'unit_10 施放火球术，击倒 [[unit_3]]。' },
            { round: 2, text: '[[unit_1]] 追击 [[unit_4]]，将其击倒。' },
        ],
        endReason: '[[unit_1]] 一行击败所有敌人',
    });

    assert.ok(output.startsWith(`${RECORD_HEADER}黑森林伏击战`));
    assert.match(output, /参战方：己方（艾琳、莱昂） vs 敌方（哥布林斥候、哥布林弓手）/);
    assert.match(output, /战斗经过：\n第 1 回合：\n- 艾琳对哥布林斥候使用长剑攻击，造成 9 点物理伤害。\n- 莱昂施放火球术，击倒哥布林斥候。\n第 2 回合：\n- 艾琳追击哥布林弓手，将其击倒。/);
    assert.match(output, /战斗结果：艾琳一行击败所有敌人/);
    assert.match(output, /- 艾琳：轻伤（HP 24\/30，状态：护盾（剩余1轮））/);
    assert.match(output, /- 莱昂：完好（HP 20\/20，MP 4\/10）/);
    assert.match(output, /- 哥布林斥候、哥布林弓手：已倒下/);
    assert.doesNotMatch(output, /ACTION|BONUS_ACTION|REACTION|MOVE|已过期|\[\[unit_/);
});

test('escapes SillyTavern macros and handles custom teams, injury tiers, and empty logs', () => {
    const output = formatBattleRecord({
        title: '酒馆冲突 {{user}}',
        playerUnitIds: ['hero'],
        openingUnits: [
            { id: 'hero', name: '旅人', teamId: '旅人' },
            { id: 'guard', name: '守卫', teamId: '城防军' },
        ],
        finalUnits: [
            {
                id: 'hero',
                name: '旅人',
                teamId: '旅人',
                resources: { HP: { current: 5, max: 20 } },
                buffs: [{ name: '中毒', remainingRounds: 2 }, { name: '中毒', remainingRounds: 1 }],
            },
            {
                id: 'guard',
                name: '守卫',
                teamId: '城防军',
                resources: { HP: { current: 10, max: 20 } },
            },
        ],
        logs: [],
        endReason: null,
    });

    assert.ok(output.startsWith(`${RECORD_HEADER}酒馆冲突 ｛｛user}}`));
    assert.doesNotMatch(output, /\{\{/);
    assert.match(output, /参战方：旅人（旅人） vs 城防军（守卫）/);
    assert.doesNotMatch(output, /战斗经过：/);
    assert.match(output, /战斗结果：战斗已结束/);
    assert.match(output, /- 旅人：重伤（HP 5\/20，状态：中毒（剩余2轮））/);
    assert.match(output, /- 守卫：中伤（HP 10\/20）/);
});

test('outputs remaining item counts, skips passive buffs, and keeps fallen unit MP/SP/items', () => {
    const output = formatBattleRecord({
        title: '残局回写',
        playerUnitIds: ['hero'],
        openingUnits: [{ id: 'hero', name: '主角', teamId: 'player' }],
        finalUnits: [
            {
                id: 'hero',
                name: '主角',
                teamId: 'player',
                resources: { HP: { current: 0, max: 100 }, MP: { current: 18, max: 50 }, SP: { current: 10, max: 40 } },
                buffs: [
                    { name: '生命层级：三阶', remainingRounds: null, category: 'passive' },
                    { name: '灼烧', remainingRounds: 3, category: 'debuff' },
                ],
                items: [{ name: '治疗药水', count: 2 }],
            },
        ],
        logs: [],
        endReason: '主角倒下',
    });
    assert.match(output, /- 主角：已倒下（MP 18\/50，SP 10\/40，状态：灼烧（剩余3轮），物品：治疗药水×2）/);
    assert.doesNotMatch(output, /生命层级：三阶/);
});

const speechFixture = {
    title: '交锋',
    playerUnitIds: ['hero'],
    openingUnits: [
        { id: 'hero', name: '青禾', teamId: 'player' },
        { id: 'boss', name: '赤牙', teamId: 'enemy' },
    ],
    finalUnits: [],
    logs: [{ round: 1, text: '[[hero]] 拔剑。' }],
    endReason: '撤退',
};

test('缺省或空台词均逐字保留原有战报', () => {
    const expected = [
        '【AIRPCombat 战斗已结算】交锋',
        '请沿用当前聊天的角色和文风，把下列战斗经过写成剧情并接回后续发展。以记录中的经过和最终状态为准。',
        '参战方：己方（青禾） vs 敌方（赤牙）',
        '战斗经过：\n第 1 回合：\n- 青禾拔剑。',
        '战斗结果：撤退',
    ].join('\n\n');
    assert.equal(formatBattleRecord(speechFixture), expected);
    assert.equal(formatBattleRecord({ ...speechFixture, speeches: [] }), expected);
});

test('按回合和同轮发言顺序收录台词，解析引用并优先使用发言时的姓名', () => {
    const output = formatBattleRecord({ ...speechFixture, speeches: [
        { round: 2, unitId: 'boss', text: '[[hero]]，回来！' },
        { round: 1, unitId: 'hero', unitName: '旅人', text: '谁？' },
        { round: 1, unitId: 'boss', text: '是我。' },
    ] });
    assert.ok(output.includes('【战中关键发言】\n- 第 1 轮｜旅人：「谁？」\n- 第 1 轮｜赤牙：「是我。」\n- 第 2 轮｜赤牙：「青禾，回来！」'));
});

test('12 条发言全部保留，超限时仅保留最早与最晚各 6 条', () => {
    const speeches = Array.from({ length: 14 }, (_, i) => ({ round: i + 1, unitId: 'hero', text: '出招' }));
    for (const count of [12, 13, 14]) {
        const output = formatBattleRecord({ ...speechFixture, speeches: speeches.slice(0, count).reverse() });
        const rounds = [...output.matchAll(/第 (\d+) 轮｜/g)].map(match => Number(match[1]));
        assert.deepEqual(rounds, [1, 2, 3, 4, 5, 6, count - 5, count - 4, count - 3, count - 2, count - 1, count]);
        assert.equal(output.includes(`（省略 ${count - 12} 条发言）`), count > 12);
    }
});
