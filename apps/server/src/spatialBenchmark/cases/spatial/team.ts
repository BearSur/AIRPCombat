import { cellKey } from '../../../Battle/terrain/state.js';
import { findUnit } from '../../../Battle/World/World.js';
import { computeReachableMap, distance3DBetweenCells as distance, isOnMap } from '../../spatialSolver.js';
import { at, planEvaluator, reposition, safeWalk, unit } from '../extreme/shared.js';
import { approach, board, minimum, rectangle, setup, vacant } from './common.js';

// 实战改编。用固定的接触、邻接或召唤半径代替解控、反应与技能选择。
const rescue = setup('K01', 'help_position', '竞技场·协助解缚', 'coordination', 'easy', 'T03');
rescue.scene.units.find(u => u.id === 'fighter_1')!.gridPosition = at(1, 5);

// 人工构造。甲在走廊内停留或让出通道，改变乙的可达性。
const passage = board(8, 6, [unit('a', '甲', 2, 2, 4), unit('b', '乙', 2, 3, 4)]);
passage.surfaces = [{
    name: '岩壁', description: '不可通行', passable: false, visual: {},
    cells: [...rectangle(5, 0, 5, 2), ...rectangle(5, 4, 5, 5), at(4, 4)],
}];
const claims = ['moveCost'] as const;

export const coordination = [
    approach(rescue, 'fighter_1', (w, c) => distance(w, c, findUnit(w, 'ally_1').gridPosition) === 1
        && distance(w, c, findUnit(w, 'guard_1').gridPosition) !== 1),
    approach(setup('K02', 'dual_guard', '剑脊·双人援护', 'coordination', 'easy', 'P08'), 'hero_1', (w, c) =>
        ['ally_1', 'ally_2'].every(id => distance(w, c, findUnit(w, id).gridPosition) === 1)),
    minimum(setup('K03', 'summon', '狼群·召唤落点', 'coordination', 'medium', 'S08'), w => {
        const alpha = findUnit(w, 'alpha_1').gridPosition;
        const hero = findUnit(w, 'hero_3').gridPosition;
        return rectangle(hero.x - 1, hero.y - 1, hero.x + 1, hero.y + 1)
            .filter(c => isOnMap(w, c) && vacant(w, c) && distance(w, alpha, c) <= 3 && distance(w, hero, c) === 1)
            .map(cell => ({ cell, cost: -w.units.filter(u => u.id.startsWith('wolf_') && distance(w, cell, u.gridPosition) === 1).length }));
    }),
    approach({ ...setup('K04', 'valve', '港口·接近总阀', 'coordination', 'medium', 'A07'), expectSolvable: false }, 'hero_1', (w, c) =>
        distance(w, c, w.terrain.props.find(p => p.name === '总阀')!.gridPosition) === 1),
    {
        ...setup('K05', 'reserve_lane', '窄廊·轮流通过', 'coordination', 'medium', passage),
        answerKind: 'point_set' as const, requiredClaims: claims,
        evaluator: planEvaluator(w => {
            const first = computeReachableMap(w, findUnit(w, 'a'), safeWalk);
            return [at(4, 2), at(4, 3)].flatMap(cell => {
                const a = first.get(cellKey(cell));
                const next = reposition(w, { a: cell });
                const b = computeReachableMap(next, findUnit(next, 'b'), safeWalk).get('6,3');
                if (!a || !b) return [];
                const cost = a.moveCost + b.moveCost;
                return [{ points: [cell, b.cell], cost, claims: { moveCost: cost } }];
            });
        }, { requiredClaims: claims }),
    },
];
