import { cellKey, createSurface } from '../../../Battle/terrain/state.js';
import { findUnit } from '../../../Battle/World/World.js';
import { distance3DBetweenCells as distance, evaluateAoeFromPosition, findBestConstrainedPath, sameCell } from '../../spatialSolver.js';
import { at, reposition, safeWalk, unit } from '../extreme/shared.js';
import { board, completeSet, minimum, setup } from './common.js';

// 人工构造。两片积水仅在角落接触，第三片始终隔离，唯一变量是邻接定义。
const marsh = board(10, 8, [
    unit('caster', '术士', 1, 1, 0), unit('a', '斥候', 2, 4, 0), unit('b', '前卫', 4, 3, 0),
    unit('c', '弓手', 6, 5, 0), unit('d', '护卫', 8, 2, 0), unit('e', '祭司', 5, 3, 0),
]);
marsh.surfaces = [{
    name: '积水', description: '积水区域', visual: { color: '#0284c7' },
    cells: [at(2, 3), at(2, 4), at(3, 3), at(4, 3), at(5, 4), at(6, 4), at(6, 5), at(8, 2), at(8, 3)],
}];

function spread(diagonal: boolean) {
    const info = diagonal ? setup('N02', 'eight_neighbors', '积水·八向扩散', 'connectivity', 'easy', marsh)
        : setup('N01', 'four_neighbors', '积水·四向扩散', 'connectivity', 'easy', marsh);
    return completeSet(info, world => {
        const water = world.terrain.surfaceEffects.find(s => s.name === '积水')!.cells;
        const seen = new Set([cellKey(at(2, 3))]);
        const queue = [at(2, 3)];
        for (const current of queue) {
            for (const cell of water) {
                const dx = Math.abs(current.x - cell.x);
                const dy = Math.abs(current.y - cell.y);
                if (seen.has(cellKey(cell)) || (diagonal ? Math.max(dx, dy) : dx + dy) !== 1) continue;
                seen.add(cellKey(cell));
                queue.push(cell);
            }
        }
        return world.units.map(u => u.gridPosition).filter(c => seen.has(cellKey(c)));
    });
}

// 人工构造。中间石块离终点最近，背后却是死路。
const breach = board(9, 7, [unit('messenger', '信使', 1, 3, 8)]);
breach.props = [1, 3, 5].map(y => ({ name: '松动石块', gridPosition: at(4, y), blocksMovement: true }));
breach.surfaces = [{
    name: '岩墙', description: '不可移动', passable: false, visual: {},
    cells: [at(4, 0), at(4, 2), at(4, 4), at(4, 6), at(5, 2), at(5, 3), at(5, 4), at(5, 5)],
}];

// S06 同场 L196–203 的两个实测泥沼中心。假定猎犬已挣脱，单独验证后续通路。
const bog = setup('N04', 'preserve_approach', '流沙谷·给猎犬留路', 'connectivity', 'medium', 'S06');
const hound = bog.scene.units.find(u => u.id === 'hound_1')!;
hound.resources.MOVE = { ...hound.resources.MOVE!, current: 4 };
bog.scene.units.find(u => u.id === 'lizard_1')!.gridPosition = at(18, 23);

export const regions = [
    spread(false), spread(true),
    minimum({ ...setup('N03', 'open_passage', '岩墙·打开通路', 'connectivity', 'medium', breach),
        requiredClaims: ['moveCost'] }, world => world.terrain.props.flatMap(rock => {
        const next = reposition(world, {});
        next.terrain.props = world.terrain.props.filter(p => p !== rock);
        const path = findBestConstrainedPath(next, findUnit(next, 'messenger'), c => sameCell(c, at(7, 3)), safeWalk);
        return path ? [{ cell: rock.gridPosition, cost: path.moveCost, moveCost: path.moveCost }] : [];
    })),
    minimum(bog, world => [at(14, 21), at(15, 21)].flatMap(cell => {
        const caster = findUnit(world, 'lizard_1');
        const hit = evaluateAoeFromPosition(world, caster, caster.gridPosition, cell, { mode: 'area', radius: 1, shape: 'circle' });
        if (!hit.hitEnemyIds.includes('leech_1')) return [];
        const next = reposition(world, {});
        const mud = createSurface(next, { name: '泥沼', cells: hit.coveredCells, hazardLabel: '禁入' });
        next.terrain.surfaceEffects = [...world.terrain.surfaceEffects, mud];
        const target = findUnit(next, 'leech_1').gridPosition;
        const path = findBestConstrainedPath(next, findUnit(next, 'hound_1'), c => distance(next, c, target) === 1, safeWalk);
        return path ? [{ cell, cost: path.moveCost }] : [];
    })),
];
