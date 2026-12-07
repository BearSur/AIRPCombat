import assert from 'node:assert/strict';
import test from 'node:test';
import { createNodePf2ePortraitResolver, loadNodePf2ePortraitIndex } from './loadNodePf2eIndex.js';
import { matchPf2ePortrait } from './pf2ePortraitMatcher.js';

test('PF2E 精简云端索引包含完整人形与怪物库且可正常加载', async () => {
    const index = await loadNodePf2ePortraitIndex();
    assert.ok(index);
    assert.equal(index.version, 1);
    assert.equal(index.origin, 'https://portraits.superdogg.workers.dev');
    assert.ok(index.humans.length >= 1100, `人形立绘数量异常：${index.humans.length}`);
    assert.ok(index.monsters.length >= 2300, `怪物立绘数量异常：${index.monsters.length}`);
});

test('人形匹配器容错缺失年龄、支持奇幻种族同义词与战斗定位加权', async () => {
    const index = await loadNodePf2ePortraitIndex();
    assert.ok(index);

    const elfRanger = matchPf2ePortrait(index, {
        对象类型: '人形',
        外表种族: '精灵',
        外表性别: '女性',
        外表年龄: '青年',
        战斗定位: ['游侠射手'],
        衣服着装: ['轻甲'],
    });
    assert.ok(elfRanger);
    assert.equal(elfRanger.track, 'human');
    assert.match(elfRanger.url, /^https:\/\/portraits\.superdogg\.workers\.dev\/token2\/portraits\/.*\.webp#framing=(full|bust|large)$/);

    const orcWarrior = matchPf2ePortrait(index, {
        对象类型: '人形',
        外表种族: '兽人',
        外表性别: '男性',
        战斗定位: ['战士'],
    });
    assert.ok(orcWarrior);
    assert.equal(orcWarrior.track, 'human');
    assert.equal((orcWarrior.record as { race?: string }).race, '绿皮人');

    const helmetedKnight = matchPf2ePortrait(index, {
        对象类型: '人形',
        外表种族: '人类',
        外表性别: '男性',
        衣服着装: ['重甲'],
        战斗定位: ['骑士'],
        其他外貌: ['全覆头盔'],
    });
    assert.ok(helmetedKnight);
    assert.equal(helmetedKnight.track, 'human');
});

test('怪物匹配器遵守四层漏斗类型隔离与同场杂兵去重', async () => {
    const index = await loadNodePf2ePortraitIndex();
    assert.ok(index);

    const resolver = createNodePf2ePortraitResolver();
    const urls: string[] = [];
    for (let i = 1; i <= 3; i++) {
        const res = await resolver({
            name: `哥布林打手${i}`,
            kind: 'unit',
            portraitTags: {
                对象类型: '怪物',
                怪物大类: '亚人怪物',
                身体形态: '人形',
                具体物种: ['哥布林打手', '哥布林'],
                战斗定位: ['战士'],
                体型: '小型',
            },
        });
        assert.ok(res?.portraitUrl);
        urls.push(res.portraitUrl);
    }
    assert.equal(new Set(urls).size, 3, '同场 3 个哥布林应去重分配不同立绘');

    const frostWolf = await resolver({
        name: '霜原白狼王',
        kind: 'unit',
        portraitTags: {
            对象类型: '怪物',
            怪物大类: '魔兽',
            身体形态: '兽形',
            具体物种: ['霜原白狼王', '狼'],
            属性元素: ['寒冰'],
            其他外貌: ['白毛', '獠牙'],
        },
    });
    assert.ok(frostWolf?.portraitUrl);

    const ironGolem = await resolver({
        name: '黑铁魔像',
        kind: 'unit',
        portraitTags: {
            对象类型: '怪物',
            怪物大类: '构装体',
            身体形态: '人形',
            具体物种: ['黑铁魔像', '魔像'],
            属性元素: ['金属'],
        },
    });
    assert.ok(ironGolem?.portraitUrl);

    // 严档红线：亡灵未指明骨/尸/灵/巫妖时宁缺毋滥返回 null
    const vagueUndead = await resolver({
        name: '无名亡灵',
        kind: 'unit',
        portraitTags: {
            对象类型: '怪物',
            怪物大类: '亡灵',
            身体形态: '人形',
            具体物种: ['不详存在'],
        },
    });
    assert.equal(vagueUndead, null);
});

test('前端 portrait() 对透明底立绘隐藏头盔并输出构图焦点属性', async () => {
    const state = await import(new URL('../../../../../battle-ui/src/state.js', import.meta.url).href) as {
        portrait: (unit: { portraitUrl?: string }) => string;
    };

    const fullHtml = state.portrait({
        portraitUrl: 'https://portraits.superdogg.workers.dev/token2/portraits/test/hero.webp#framing=full',
    });
    assert.match(fullHtml, /class="por has-portrait"/);
    assert.match(fullHtml, /data-framing="full"/);
    assert.match(fullHtml, /class="remote-portrait"/);

    const emptyHtml = state.portrait({});
    assert.match(emptyHtml, /class="por"/);
    assert.doesNotMatch(emptyHtml, /has-portrait/);
    assert.doesNotMatch(emptyHtml, /remote-portrait/);
});
