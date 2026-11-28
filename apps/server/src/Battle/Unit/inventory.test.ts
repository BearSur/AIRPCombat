import assert from 'node:assert/strict';
import test from 'node:test';
import { Item } from './item.js';
import { Equipment } from './equipment.js';
import { Unit } from './Unit.js';
import { GridPosition } from '../World/GridPosition.js';
import { BattleMap } from '../World/BattleMap.js';
import { World } from '../World/World.js';
import { createGetWorldStateTool } from '../../Agent/tools/getWorldStateTool.js';
import { createGetWorldStateToolExpanded } from '../../Agent/tools/getWorldStateToolExpanded.js';

function createUnit(id: string): Unit {
    return new Unit({
        id, name: '测试单位', resources: {}, gridPosition: new GridPosition(0, 0),
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
    });
}

test('默认数量和穿戴状态正确，省略的 Map 和单位集合各自独立', () => {
    const items = [1, 2].map(index => new Item({
        id: 'item_' + index, name: '药水', description: '测试物品',
    }));
    const equipments = [1, 2].map(index => new Equipment({
        id: 'equipment_' + index, name: '剑', type: '剑', slot: '主手', description: '测试装备',
    }));
    const maps = items.flatMap(item => [item.effect, item.specialRules]);
    maps.push(...equipments.flatMap(equipment => [equipment.effect, equipment.specialRules]));
    assert.equal(new Set(maps).size, 8);
    for (const map of maps) {
        assert.ok(map instanceof Map);
        assert.equal(map.size, 0);
    }
    for (const item of items) {
        assert.equal(item.count, 1);
        assert.deepEqual(item.toJSON().effect, {});
        assert.deepEqual(item.toJSON().specialRules, {});
    }
    for (const equipment of equipments) {
        assert.equal(equipment.isEquipped, false);
        assert.equal(equipment instanceof Item, false);
        assert.equal(Object.hasOwn(equipment, 'count'), false);
        assert.equal(Object.hasOwn(equipment, 'location'), false);
        assert.deepEqual(equipment.toJSON().effect, {});
        assert.deepEqual(equipment.toJSON().specialRules, {});
    }
    const first = createUnit('unit_1');
    const second = createUnit('unit_2');
    assert.deepEqual([first.items, first.equipments, second.items, second.equipments], [[], [], [], []]);
    assert.equal(new Set([first.items, first.equipments, second.items, second.equipments]).size, 4);
});

test('嵌套世界 JSON 和两版工具保留物品、全部装备、效果、规则与穿戴状态', async () => {
    const world = new World(new BattleMap(2, 2));
    const item = new Item({
        id: world.idGenerator.next('item'),
        name: '治疗药水',
        description: '恢复生命值。',
        count: 2,
        effect: new Map([
            ['治疗', '恢复饮用者20点HP。'],
            ['活力', '饮用后持续2轮，每轮开始恢复1点HP。'],
        ]),
        specialRules: new Map([
            ['使用方式', '自己饮用或喂给相邻单位。'],
            ['使用代价', '消耗一个动作。'],
            ['物品消耗', '使用后数量减少1。'],
        ]),
    });
    const equipmentOptions = {
        name: '烈焰剑', type: '剑', slot: '主手', description: '附有火焰力量。',
        effect: new Map([
            ['伤害', '穿戴时使用此剑命中，额外造成1d6点火焰伤害。'],
            ['照明', '穿戴期间持续照亮周围3米。'],
        ]),
        specialRules: new Map([
            ['穿戴要求', '需要军用武器熟练。'],
            ['主动代价', '激发火焰消耗一个动作和2点MP。'],
        ]),
    };
    const equipped = new Equipment({ ...equipmentOptions, id: world.idGenerator.next('equipment'), isEquipped: true });
    const spare = new Equipment({ ...equipmentOptions, id: world.idGenerator.next('equipment') });
    const unit = new Unit({
        id: world.idGenerator.next('unit'), name: '测试单位', resources: {},
        stats: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 10, speedCells: 4 },
        gridPosition: new GridPosition(0, 0), items: [item], equipments: [equipped, spare],
    });
    world.units.push(unit);
    const expectedItem = {
        id: item.id, name: '治疗药水', description: '恢复生命值。', count: 2,
        effect: { 治疗: '恢复饮用者20点HP。', 活力: '饮用后持续2轮，每轮开始恢复1点HP。' },
        specialRules: { 使用方式: '自己饮用或喂给相邻单位。', 使用代价: '消耗一个动作。', 物品消耗: '使用后数量减少1。' },
    };
    const expectedEquipment = {
        id: equipped.id, name: '烈焰剑', type: '剑', slot: '主手', description: '附有火焰力量。', isEquipped: true,
        effect: { 伤害: '穿戴时使用此剑命中，额外造成1d6点火焰伤害。', 照明: '穿戴期间持续照亮周围3米。' },
        specialRules: { 穿戴要求: '需要军用武器熟练。', 主动代价: '激发火焰消耗一个动作和2点MP。' },
    };
    const snapshot = JSON.parse(JSON.stringify(world));
    assert.deepEqual(snapshot.units[0].items, [expectedItem]);
    assert.deepEqual(snapshot.units[0].equipments, [expectedEquipment, { ...expectedEquipment, id: spare.id, isEquipped: false }]);
    assert.notEqual(equipped.id, spare.id);
    for (const createTool of [createGetWorldStateTool, createGetWorldStateToolExpanded]) {
        const result = await createTool(world).execute('inventory-test', {});
        const block = result.content[0];
        if (block?.type !== 'text') throw new Error('工具未返回文本');
        const parsed = JSON.parse(block.text);
        assert.deepEqual(parsed.battleState, snapshot.battleState);
        assert.deepEqual(parsed.units, [{ ...snapshot.units[0], groundHeight: 0 }]);
    }
    for (const entity of [item, equipped, spare]) {
        assert.ok(entity.effect instanceof Map);
        assert.ok(entity.specialRules instanceof Map);
    }
    const originalId = equipped.id;
    equipped.isEquipped = false;
    assert.equal(unit.equipments[0], equipped);
    assert.equal(equipped.id, originalId);
    assert.deepEqual(unit.items, [item]);
    assert.equal(JSON.parse(JSON.stringify(world)).units[0].equipments[0].isEquipped, false);
});
