import { cellKey } from '../../../Battle/terrain/state.js';
import { getCellHeight } from '../../../Battle/World/radiusHelper.js';
import { distance3DBetweenCells as distance } from '../../spatialSolver.js';
import type { SpatialCase } from '../../types.js';
import { at, planEvaluator, unit } from '../extreme/shared.js';
import type { Plan } from '../extreme/shared.js';
import { board, rectangle, setup, vacant } from './common.js';

// 人工构造 PCG 选址。先固定朝向，再解锁旋转，最后要求入口朝路。
// 短边有左右之分，按角色式有序坐标逐格验证，不能用镜像覆盖。
const camp = board(8, 7, [unit('sentry', '哨兵', 3, 2, 0)]);
camp.map = { width: 8, height: 7, elevations: [at(2, 3), at(4, 4), at(3, 5)].map(c => ({ ...c, height: 1 })) };
camp.surfaces = [
    { name: '道路', description: '须留空', cells: rectangle(6, 0, 6, 6), visual: {} },
    { name: '岩石', description: '不可通行', cells: [at(4, 3), at(1, 2), at(5, 5)], passable: false, visual: {} },
];

function tent(code: 'M06' | 'M07' | 'M08', title: string): SpatialCase {
    return {
        ...setup(code, 'tent_footprint', title, 'macro_placement', code === 'M06' ? 'easy' : 'medium', camp),
        answerKind: 'point_set',
        evaluator: planEvaluator(world => {
            const road = world.terrain.surfaceEffects.find(s => s.name === '道路')!.cells;
            const area = rectangle(1, 1, 6, 5);
            const usable = new Set(area.filter(c => vacant(world, c) && !road.some(r => cellKey(r) === cellKey(c))).map(cellKey));
            const plans: Plan[] = [];
            const axes = [at(1, 0), at(0, 1), at(-1, 0), at(0, -1)];
            for (const origin of area) {
                for (const { x, y } of code === 'M06' ? axes.slice(0, 1) : axes) {
                    const end = at(origin.x + 2 * x, origin.y + 2 * y);
                    const points = [origin, at(origin.x + x, origin.y + y), end, at(origin.x - y, origin.y + x)];
                    if (!points.every(c => usable.has(cellKey(c)))) continue;
                    if (new Set(points.map(c => getCellHeight(world.battleMap, c.x, c.y))).size !== 1) continue;
                    if (code === 'M08' && !road.some(c => Math.abs(end.x - c.x) + Math.abs(end.y - c.y) === 1)) continue;
                    const cost = distance(world, origin, at(3, 3));
                    plans.push({ points, cost, detail: `拐角距离 ${cost}` });
                }
            }
            return plans;
        }),
    };
}

export const footprints = [
    tent('M06', '营地·固定朝向'), tent('M07', '营地·旋转帐篷'), tent('M08', '营地·沿路入口'),
];
