import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { createSkillTools } from './skillTools.js';

function fixture() {
    const { world } = createTestEncounter();
    const unit = world.units[0]!;
    const skill = unit.skills[0]!;
    const [tool] = createSkillTools(world);
    assert.ok(tool);
    const ids = { unitId: unit.id, skillId: skill.id };
    const update = (changes: object) => tool.execute('skill-test', { ...ids, ...changes });
    return { skill, ids, update };
}

test('update_skill_state 设置冷却和次数，返回更新前后的独立状态', async () => {
    const { skill, ids, update } = fixture();
    skill.maxUses = 2;
    const initial = await update({ remainingCooldown: 3 });
    assert.deepEqual(initial.details, {
        ...ids, beforeCooldown: null, remainingCooldown: 3, beforeUses: null, remainingUses: null,
    });
    const consumed = await update({ remainingCooldown: 0, useDelta: -1 });
    assert.deepEqual(consumed.details, {
        ...ids, beforeCooldown: 3, remainingCooldown: 0, beforeUses: null, remainingUses: 1,
    });
    assert.equal(skill.remainingCooldown, 0);
    assert.equal(skill.remainingUses, 1);
    assert.equal(initial.details.remainingUses, null);
});

test('update_skill_state 支持从 maxUses 消耗，并在越界或参数错误时保留原状态', async () => {
    const { skill, update } = fixture();
    await assert.rejects(update({ remainingCooldown: 3, useDelta: -1 }), /未设置.*无法应用 useDelta/);
    assert.equal(Object.hasOwn(skill, 'remainingCooldown'), false);
    skill.maxUses = 2;
    await update({ remainingCooldown: 1, useDelta: -2 });
    assert.equal(skill.remainingUses, 0);
    const before = skill.toJSON();
    for (const [changes, error] of [
        [{}, /至少提供 remainingCooldown、useDelta 中的一项/],
        [{ remainingUses: 0 }, /不支持的字段：remainingUses/],
        [{ remainingCooldown: 2, remainingUses: 1, useDelta: 1 }, /不支持的字段：remainingUses/],
        [{ remainingCooldown: 2, useDelta: -1 }, /非负安全整数/],
        [{ remainingCooldown: 2, useDelta: 3 }, /不能超过 maxUses/],
        [{ remainingCooldown: -1, useDelta: 1 }, /不能小于 0/],
        [{ remainingCooldown: 1.5 }, /remainingCooldown.*安全整数/],
        [{ remainingCooldown: Number.MAX_SAFE_INTEGER + 1 }, /remainingCooldown.*安全整数/],
        [{ useDelta: Number.MAX_SAFE_INTEGER + 1 }, /useDelta.*安全整数/],
        [{ useDelta: null }, /useDelta.*安全整数/],
        [{ skillId: 'missing', remainingCooldown: 2 }, /技能 ID 不存在/],
        [{ unitId: 'missing', remainingCooldown: 2 }, /单位 ID 不存在/],
    ] as const) {
        await assert.rejects(update(changes), error);
        assert.deepEqual(skill.toJSON(), before);
    }
    delete skill.maxUses;
    await update({ useDelta: Number.MAX_SAFE_INTEGER });
    await assert.rejects(update({ useDelta: 1 }), /非负安全整数/);
    assert.equal(skill.remainingUses, Number.MAX_SAFE_INTEGER);
});
