import { cellKey } from '../../../Battle/terrain/state.js';
import { getCellHeight } from '../../../Battle/World/radiusHelper.js';
import { findUnit } from '../../../Battle/World/World.js';
import { computeReachableMap, replaySubmittedPath, distance3DBetweenCells as distance } from '../../spatialSolver.js';
import { at, safeWalk } from '../extreme/shared.js';
import { approach, completeSet, minimum, rectangle, setup, vacant, walks } from './common.js';

// 实战改编。分别提取物件、海拔关系、方向与区域极值，避免引入行动选择。
export const reading = [
    completeSet(setup('R01', 'prop_locations', '竞技场·定位火药桶', 'reading', 'easy', 'P07'), world =>
        world.terrain.props.filter(p => p.name.includes('黑火药桶')).map(p => p.gridPosition)),
    completeSet(setup('R02', 'higher_units', '剑脊·仰望', 'reading', 'easy', 'P08'), world => {
        const origin = findUnit(world, 'hero_1').gridPosition;
        return world.units.map(u => u.gridPosition).filter(c =>
            getCellHeight(world.battleMap, c.x, c.y) > getCellHeight(world.battleMap, origin.x, origin.y));
    }),
    completeSet(setup('R03', 'quadrant', '狼群·东南方', 'reading', 'easy', 'S08'), world => {
        const alpha = findUnit(world, 'alpha_1');
        const from = alpha.gridPosition;
        return world.units.filter(u => u.teamId === alpha.teamId).map(u => u.gridPosition)
            .filter(c => c.x > from.x && c.y > from.y && distance(world, from, c) <= 4);
    }),
    completeSet(setup('R04', 'local_peaks', '雪墙·局部最高点', 'reading', 'easy', 'P05'), world => {
        const region = rectangle(10, 12, 12, 14);
        const heights = region.map(c => getCellHeight(world.battleMap, c.x, c.y));
        return region.filter((_, i) => heights[i] === Math.max(...heights));
    }),
];

// 实战改编。三名哨兵守同一片区域，分别查交集与恰好一次覆盖。
function sentries(count: 1 | 3) {
    const info = count === 3
        ? setup('G01', 'threat_overlap', '哨兵·交叉火力', 'distribution', 'easy', 'S08')
        : setup('G02', 'threat_exclusive', '哨兵·单重火力', 'distribution', 'medium', 'S08');
    return completeSet(info, world => {
        const origins = ['hero_1', 'hero_2', 'hero_3'].map(id => findUnit(world, id).gridPosition);
        return rectangle(8, 13, 11, 16).filter(c => vacant(world, c)
            && origins.filter((from, i) => distance(world, from, c) <= (i === 2 ? 3 : 2)).length === count);
    });
}

// 从狼群实战场面移开一名哨兵，解除狼甲起点的借机限制，保留多条会合路线。
const meeting = setup('G04', 'rendezvous', '狼群·会合点', 'distribution', 'medium', 'S08');
meeting.scene.units.find(u => u.id === 'hero_2')!.gridPosition = at(7, 15);

export const distribution = [
    sentries(3), sentries(1),
    // 逆向求圆心交集，不能只按队友之间的距离估算。
    approach(setup('G03', 'spread', '港口·分散避爆', 'distribution', 'medium', 'A07'), 'hero_1', (world, cell) => {
        const a = findUnit(world, 'ally_1').gridPosition;
        const b = findUnit(world, 'ally_2').gridPosition;
        return !rectangle(a.x - 2, a.y - 2, a.x + 2, a.y + 2)
            .some(center => [a, b, cell].every(c => distance(world, c, center) <= 2));
    }),
    minimum(meeting, world => {
        const a = computeReachableMap(world, findUnit(world, 'wolf_a'), safeWalk);
        const b = computeReachableMap(world, findUnit(world, 'wolf_c'), safeWalk);
        return rectangle(6, 11, 12, 14).flatMap(cell => {
            const left = a.get(cellKey(cell));
            const right = b.get(cellKey(cell));
            return left && right && vacant(world, cell) ? [{ cell, cost: Math.max(left.moveCost, right.moveCost) }] : [];
        });
    }),
    minimum({ ...setup('G05', 'threat_minimum', '神像·避开高台火力', 'distribution', 'medium', 'P06'),
        requiredClaims: ['moveCost'], actorId: 'crawler_1' }, world => {
        const enemies = ['hero_1', 'ally_a', 'ally_b'].map(id => findUnit(world, id).gridPosition);
        const legal = walks(world, 'crawler_1').filter(e => distance(world, enemies[0]!, e.cell) <= 4);
        const weight = findUnit(world, 'crawler_1').resources.MOVE!.current + 1;
        return legal.map(({ cell, moveCost }) => {
            const threats = enemies.filter(c => distance(world, c, cell) <= 3).length;
            return { cell, moveCost, cost: threats * weight + moveCost };
        });
    }),
];

// 实战改编。同一组信标，分开测试路径、单跳直达和瞬移三种可达集合。
const markers = [at(9, 23), at(10, 22), at(10, 21), at(12, 23), at(11, 22), at(13, 21), at(13, 24), at(14, 24)];
export const mobility = [
    completeSet(setup('V01', 'walk_markers', '神像信标·步行', 'mobility', 'easy', 'P06'), world => {
        const reachable = computeReachableMap(world, findUnit(world, 'crawler_1'), safeWalk);
        return markers.filter(c => reachable.has(cellKey(c)));
    }),
    completeSet(setup('V02', 'jump_markers', '神像信标·跳跃', 'mobility', 'medium', 'P06'), world => {
        const actor = findUnit(world, 'crawler_1');
        return markers.filter(c => replaySubmittedPath(world, actor, [actor.gridPosition, { ...c, moveType: 'jump' }],
            { ...safeWalk, allowJump: true, maxFallDamageDice: 0 }).legal);
    }),
    completeSet(setup('V03', 'blink_markers', '神像信标·瞬移', 'mobility', 'easy', 'P06'), world => {
        const from = findUnit(world, 'crawler_1').gridPosition;
        return markers.filter(c => vacant(world, c) && distance(world, from, c) <= 4);
    }),
];
