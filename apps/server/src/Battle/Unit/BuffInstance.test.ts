import assert from 'node:assert/strict';
import test from 'node:test';
import { BuffInstance, buffCategories, buffSourceTypes } from './BuffInstance.js';
import type { BuffInstanceOptions } from './BuffInstance.js';
import { Unit } from './Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';

test('省略的 Map 各自独立，0 和 null 原样序列化，旧字段不再输出', () => {
    const buffs = [0, null].map((remainingRounds, index) => new BuffInstance({
        id: 'buff_' + (index + 1), name: '测试状态', description: '规则描述', remainingRounds,
    }));
    const maps = buffs.flatMap(buff => [buff.effect, buff.specialRules]);
    assert.equal(new Set(maps).size, 4);
    for (const map of maps) {
        assert.ok(map instanceof Map);
        assert.equal(map.size, 0);
    }
    for (const [index, buff] of buffs.entries()) {
        assert.deepEqual(JSON.parse(JSON.stringify(buff)), {
            id: 'buff_' + (index + 1), name: '测试状态', description: '规则描述',
            remainingRounds: index === 0 ? 0 : null, effect: {}, specialRules: {},
        });
        assert.equal('casterId' in buff, false);
        assert.equal('remaining' in buff, false);
    }
});

test('Buff 校验并序列化独立可选的叠层、上限、类别和来源', () => {
    const options = { id: 'buff_1', name: '灼烧', description: '持续伤害', remainingRounds: 2 };
    for (const category of buffCategories) {
        for (const sourceType of buffSourceTypes) {
            assert.deepEqual(new BuffInstance({ ...options, stacks: 3, maxStacks: 5, category, sourceType }).toJSON(), {
                ...options, sourceId: undefined, effect: {}, specialRules: {},
                stacks: 3, maxStacks: 5, category, sourceType,
            });
        }
    }
    assert.equal(new BuffInstance({ ...options, stacks: Number.MAX_SAFE_INTEGER }).toJSON().stacks, Number.MAX_SAFE_INTEGER);
    assert.equal(new BuffInstance({ ...options, maxStacks: 1 }).toJSON().maxStacks, 1);
    for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => new BuffInstance({ ...options, stacks: value }), /stacks/);
        assert.throws(() => new BuffInstance({ ...options, maxStacks: value }), /maxStacks/);
    }
    assert.throws(() => new BuffInstance({ ...options, stacks: 3, maxStacks: 2 }), /不能超过/);
    assert.throws(() => new BuffInstance({ ...options, category: 'unknown' } as unknown as BuffInstanceOptions), /category/);
    assert.throws(() => new BuffInstance({ ...options, sourceType: 'unknown' } as unknown as BuffInstanceOptions), /sourceType/);
});

test('世界 JSON 和两版工具完整输出 Buff 规则，保留所属集合、ID 和轮数', async () => {
    const world = new World(new BattleMap(2, 2));
    const buff = new BuffInstance({
        id: world.idGenerator.next('buff'), name: '燃烧', description: '持续受到火焰伤害。',
        sourceId: 'trap_1', remainingRounds: 3,
        effect: new Map([
            ['伤害', '触发时受到1d6点火焰伤害。'],
            ['照明', '周围3米被照亮。'],
        ]),
        specialRules: new Map([
            ['触发时机', '所属单位回合开始时触发伤害。'],
            ['轮数扣减', '所属单位回合结束时扣减1轮。'],
            ['解除条件', '到期或被水浇灭时解除。'],
            ['叠加规则', '同来源刷新轮数，不叠加伤害。'],
        ]),
    });
    const expired = new BuffInstance({
        id: world.idGenerator.next('buff'), name: '到期状态', description: '等待移除逻辑。', remainingRounds: 0,
    });
    const passive = new BuffInstance({
        id: world.idGenerator.next('buff'), name: '坚定意志', description: '持续抵抗恐惧。',
        category: 'passive', remainingRounds: null,
    });
    const unit = new Unit({
        id: world.idGenerator.next('unit'), name: '测试单位', resources: {},
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
        gridPosition: new GridPosition(0, 0), buffInstance: [buff, expired, passive],
    });
    world.units.push(unit);
    const expected = {
        id: buff.id, name: '燃烧', description: '持续受到火焰伤害。', sourceId: 'trap_1', remainingRounds: 3,
        effect: { 伤害: '触发时受到1d6点火焰伤害。', 照明: '周围3米被照亮。' },
        specialRules: {
            触发时机: '所属单位回合开始时触发伤害。', 轮数扣减: '所属单位回合结束时扣减1轮。',
            解除条件: '到期或被水浇灭时解除。', 叠加规则: '同来源刷新轮数，不叠加伤害。',
        },
    };
    assert.deepEqual(JSON.parse(JSON.stringify(buff)), expected);
    const snapshot = JSON.parse(JSON.stringify(world));
    assert.deepEqual(snapshot.units[0].buffInstance, [
        expected,
        { id: expired.id, name: expired.name, description: expired.description, remainingRounds: 0, effect: {}, specialRules: {} },
        {
            id: passive.id, name: passive.name, description: passive.description,
            category: 'passive', remainingRounds: null, effect: {}, specialRules: {},
        },
    ]);
    for (const createTool of [createGetWorldStateTool, createGetWorldStateToolExpanded]) {
        const result = await createTool(world).execute('buff-test', {});
        const block = result.content[0];
        if (block?.type !== 'text') throw new Error('工具未返回文本');
        const parsed = JSON.parse(block.text);
        assert.deepEqual(parsed.battleState, snapshot.battleState);
        assert.deepEqual(parsed.units, [{ ...snapshot.units[0], groundHeight: 0 }]);
    }
    assert.deepEqual(unit.buffInstance, [buff, expired, passive]);
    assert.deepEqual(unit.buffInstance.map(instance => instance.remainingRounds), [3, 0, null]);
    assert.ok(buff.effect instanceof Map);
    assert.ok(buff.specialRules instanceof Map);
    const restored = new BuffInstance({
        ...expected, effect: new Map(Object.entries(expected.effect)),
        specialRules: new Map(Object.entries(expected.specialRules)),
    });
    assert.equal(restored.id, buff.id);
    assert.deepEqual(JSON.parse(JSON.stringify(restored)), expected);
});
