import type { EqsQuery } from '../../Agent/prompts/eqs.js';

// 离线试题的已知条件，由人把题面翻译成查询。模型工具和搜索器均不读取此表。
type Intent = Omit<EqsQuery, 'unitId'> & { unitId?: string };
const at = (x: number, y: number) => ({ x, y });
const walk = (x: number, y: number): Intent => ({ destinations: [at(x, y)] });
const adjacent = (to: string) => ({ to, min: 1, max: 1 });
const valley: Intent = { distances: [
    { to: at(15, 25), min: 4, planar: true }, { to: 'hound_1', max: 3 }, { to: 'leech_1', max: 6 },
] };
const cracks = [at(13, 12), at(14, 12)];
const sector: NonNullable<Intent['area']> = {
    shape: 'sector', angleDegrees: 90, radius: 3, range: 3,
    include: ['bird_a', 'bird_b'], avoidAllies: true, excludeProps: ['副冷凝罐'],
};
const blast = (range: number, id = 'boss_1'): NonNullable<Intent['area']> =>
    ({ shape: 'circle', radius: 2, range, include: [id], avoidAllies: true });
const control: Intent = { movement: 'stay', area: blast(4, 'captain'), orderBy: ['enemies', 'castDistance'] };

export const examples: Readonly<Record<string, Intent>> = {
    P01: walk(6, 4), P02: { ...walk(5, 3), movement: 'walkJump' }, P03: walk(7, 3),
    P04: { distances: [adjacent('priest_1')] }, P05: walk(17, 9),
    P06: { distances: [adjacent('hero_1')], movement: 'walkJump' },
    P07: walk(11, 9), P08: { distances: [adjacent('bear_1')] },
    P09: { ...walk(5, 12), movement: 'walkJump' }, P10: walk(6, 2), P11: walk(7, 10),
    P12: { distances: [adjacent('monkey_1')] }, P13: walk(17, 9),
    S01: { distances: [{ to: 'enemy_1', max: 5 }] },
    S03: { distances: [{ to: 'brute_1', max: 5 }],
        approach: { enemyId: 'brute_1', targetId: 'mage_1', budget: 3, range: 1, require: 'blocked' } },
    S04: { distances: [{ to: 'boss_1', min: 9 }] }, S05: valley, S06: valley,
    S07: { distances: [{ to: 'pack_1', max: 5 }, adjacent('vip_1'), { to: 'guard_1', min: 2 }] },
    S08: { risk: 'avoidTerrain', area: { shape: 'aura', radius: 4, range: 0 }, orderBy: ['allies', 'move'] },
    S09: { distances: [{ to: 'drake_1', max: 2 }, { to: 'cultist_1', max: 2 }] },
    A01: { area: { shape: 'cone', radius: 6, range: 6, directionBox: true, minEnemies: 1, avoidAllies: true },
        orderBy: ['enemies', 'move'] },
    A02: { movement: 'stay', area: { ...blast(6), requireProps: ['火药桶'] }, orderBy: ['enemies'] },
    A03: { movement: 'stay', area: blast(6) },
    A04: { area: blast(8) },
    A05: { movement: 'stay', area: blast(7), orderBy: ['castDistance'] },
    A06: { avoidSteps: cracks, area: { shape: 'circle', range: 6, radius: 2,
        include: ['boss_1'], exclude: ['hero_1'], avoidCells: cracks } },
    A07: { area: sector },
    A08: { movement: 'stay', area: { ...blast(6, 'target_1'), minRange: 4 }, orderBy: ['enemies', 'castDistance'] },
    A09: { movement: 'stay', area: { shape: 'line', range: 8, radius: 8, minEnemies: 1, avoidAllies: true }, orderBy: ['enemies'] },
    A10: { area: { shape: 'line', range: 4, radius: 4, minEnemies: 1, avoidAllies: true }, orderBy: ['enemies', 'move'] },
    B01: control, B02: control, B03: control, B04: control, B05: control, B06: control,
    T01: { approach: { enemyId: 'assassin_1', targetId: 'healer_1', budget: 5, range: 1, require: 'blocked' } },
    T02: { shove: { targetId: 'warlock_1', steps: 2, minDrop: 2 } },
    T03: { shove: { targetId: 'ally_1', steps: 3, safeLanding: true, minEnemyDistance: 2 } },
    K01: { distances: [adjacent('ally_1'), { to: 'guard_1', min: 2 }] },
    K02: { distances: [adjacent('ally_1'), adjacent('ally_2')] },
    D02: { movement: 'stay', area: sector }, D03: { area: sector },
    D04: { unitId: 'first', movement: 'stay', shove: { targetId: 'chief', steps: 1 } },
    D05: { shove: { targetId: 'chief', steps: 2, endAt: at(17, 20) } },
    D06: walk(24, 33),
    C01_T1: { distances: [{ to: at(17, 27), min: 1, max: 1 }] },
    C01_T2: { distances: [{ to: 'unit_7', min: 4 }, { to: 'unit_5', max: 6 }] },
    C01_T3: walk(12, 25),
    C01_T4: { movement: 'stay', area: { shape: 'circle', radius: 2, range: 6, avoidAllies: true, minEnemies: 1 }, orderBy: ['enemies'] },
    C01_T5: { distances: [adjacent('unit_2')] },
    C02_T1: walk(4, 8),
    C02_T2: { approach: { enemyId: 'e_thug', targetId: 'p_archer', budget: 5, range: 1, require: 'blocked' } },
    C02_T4: { shove: { targetId: 'e_thug', steps: 2, hitHazard: '烈酒火海' } },
    C02_T5: { destinations: [at(4, 14), at(2, 14)] },
};
