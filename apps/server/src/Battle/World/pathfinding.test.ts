import assert from 'node:assert/strict';
import test from 'node:test';
import { MoveUnitTool, type MoveStyle } from '../../Agent/tools/MoveUnitTool.js';
import { createTestEncounter } from '../../test/fixtures/createTestEncounter.js';
import { BuffInstance } from '../Unit/BuffInstance.js';
import type { BattlePlugin } from '../plugins/index.js';
import { BattleMap } from './BattleMap.js';
import { World } from './World.js';
import { WorldSnapshot } from './WorldSnapshot.js';
import { findFastestPath } from './pathfinding.js';

function fixture(width: number, height: number, plugins: BattlePlugin[] = []) {
    const world = new World(new BattleMap(width, height), undefined, plugins);
    const [unit] = createTestEncounter().world.units;
    assert.ok(unit);
    Object.assign(unit.gridPosition, { x: 0, y: 0 });
    world.units.push(unit);
    return { world, unit, preview: (x: number, y: number) => findFastestPath(world, unit, { x, y }) };
}

test('对角线按 1-2-1 计费，分段步行保留奇偶并原地回滚', async () => {
    const { world, unit, preview } = fixture(5, 5);
    const move = new MoveUnitTool(world);
    const before = new WorldSnapshot(world);
    assert.equal(preview(3, 3).moveCost, 4);
    const walk = (x: number, y: number) => move.execute('walk', { unitId: unit.id, x, y });
    const first = await walk(1, 1);
    assert.deepEqual(first.details.path, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    const counts = world.battleState.turnDiagonalSteps;
    assert.equal(counts?.[unit.id], 1);
    const during = new WorldSnapshot(world);
    const second = preview(2, 2);
    assert.equal(second.moveCost, 2);
    assert.equal(second.diagonalStepsAdded, 1);
    assert.equal(second.endDiagonalSteps, 2);
    await walk(2, 2);
    assert.equal(counts?.[unit.id], 2);
    during.restore();
    assert.equal(counts, world.battleState.turnDiagonalSteps);
    assert.equal(counts?.[unit.id], 1);
    assert.deepEqual({ ...unit.gridPosition }, { x: 1, y: 1 });
    before.restore();
    assert.equal(world.battleState.turnDiagonalSteps, undefined);
    assert.deepEqual({ ...unit.gridPosition }, { x: 0, y: 0 });
});

test('上坡加耗，高墙可绕行；越界、封闭墙角和活人占格不可通行', () => {
    const { world, unit, preview } = fixture(3, 2);
    const grid = world.battleMap.grids;
    grid[0]![1]!.height = 1;
    assert.equal(preview(1, 0).moveCost, 2);
    grid[0]![1]!.height = 3;
    assert.equal(preview(2, 0).moveCost, 3);
    assert.equal(preview(1, 0).reachable, false);
    assert.equal(preview(3, 0).reachable, false);
    const blocker = createTestEncounter().world.units[1]!;
    Object.assign(blocker.gridPosition, { x: 0, y: 1 });
    world.units.push(blocker);
    assert.equal(preview(0, 1).reachable, false);
    assert.equal(preview(1, 1).moveCost, Infinity);
    blocker.resources.HP!.current = 0;
    assert.equal(preview(1, 1).moveCost, 1);
    assert.deepEqual(preview(0, 0).path, [{ ...unit.gridPosition }]);
});

test('插件叠加移动消耗，阻挡参与切角，最短路线保留沿途和终点危险', () => {
    const hazard = { kind: 'fire', label: '火焰' };
    const fire: BattlePlugin = {
        id: 'fire', version: '1',
        evaluateMoveStep: (_, { to }) => to.y === 1 ? { hazards: [hazard] } : undefined,
    };
    const toll: BattlePlugin = {
        id: 'toll', version: '1',
        evaluateMoveStep: (_, { to }) => ({ extraMoveCost: to.x === 2 ? 1 : 0 }),
    };
    const { unit, preview } = fixture(3, 3, [fire, toll, { ...toll, id: 'second-toll' }]);
    unit.gridPosition.y = 1;
    const route = preview(2, 1);
    assert.equal(route.moveCost, 4);
    assert.deepEqual(route.hazards, [
        { x: 1, y: 1, items: [hazard] }, { x: 2, y: 1, items: [hazard] },
    ]);
    const walls = fixture(2, 2, [{ ...fire, evaluateMoveStep: (_, { to }) => ({ blocked: to.x !== to.y }) }]);
    assert.equal(walls.preview(1, 1).reachable, false);
    const invalid = fixture(2, 1, [{ ...fire, evaluateMoveStep: () => ({ extraMoveCost: -1 }) }]);
    assert.throws(() => invalid.preview(1, 0), /非负整数/);
});

test('只有离开三维相邻范围才记录借机者，排除友军、倒下和强控', () => {
    const { world, unit, preview } = fixture(5, 2);
    const [, friend, enemy, controlled] = createTestEncounter().world.units;
    assert.ok(friend && enemy && controlled);
    for (const other of [friend, enemy, controlled]) {
        Object.assign(other.gridPosition, { x: 0, y: 1 });
        world.units.push(other);
    }
    controlled.buffInstance.push(new BuffInstance({
        id: 'stun', name: '眩晕', description: '', remainingRounds: 1,
    }));
    assert.deepEqual(preview(1, 0).opportunityAttackers, []);
    assert.deepEqual(preview(4, 0).opportunityAttackers, [
        { unitId: enemy.id, unitName: enemy.name, triggerFrom: { x: 1, y: 0 } },
    ]);
    world.battleMap.grids[1]![0]!.height = 3;
    assert.deepEqual(preview(4, 0).opportunityAttackers, []);
    world.battleMap.grids[1]![0]!.height = 0;
    enemy.resources.HP!.current = 0;
    assert.deepEqual(preview(4, 0).opportunityAttackers, []);
    assert.equal(unit.gridPosition.x, 0);
});

test('特殊移动与不可达步行照常落点，钩子看到新坐标且不增加斜步', async () => {
    const events: MoveStyle[] = [];
    const { world, unit } = fixture(2, 2, [{
        id: 'observer', version: '1', evaluateMoveStep: () => ({ blocked: true }),
        onUnitMoved(_, input) {
            assert.deepEqual({ ...input.world.units[0]!.gridPosition }, input.to);
            assert.equal(input.path, undefined);
            events.push(input.style as MoveStyle);
        },
    }]);
    world.battleState.turnDiagonalSteps = { [unit.id]: 3 };
    const snapshot = new WorldSnapshot(world);
    const tool = new MoveUnitTool(world);
    for (const style of ['jump', 'teleport', 'forced', 'walk'] as const) {
        const result = await tool.execute('move', { unitId: unit.id, x: 1, y: 1, style });
        assert.ok(!('path' in result.details));
        assert.equal(world.battleState.turnDiagonalSteps[unit.id], 3);
        snapshot.restore();
        assert.equal(unit.gridPosition.x, 0);
    }
    assert.deepEqual(events, ['jump', 'teleport', 'forced', 'walk']);
});
