import type { Stats } from '../../Battle/Unit/Unit.js';
import type { GridCoord2D } from '../../Battle/World/radiusHelper.js';
import type { BenchmarkBuffSeed, BenchmarkSkillSeed, BenchmarkUnitSeed } from '../types.js';

const DEFAULT_STATS: Stats = {
    strength: 14,
    dexterity: 14,
    constitution: 14,
    intelligence: 12,
    wisdom: 12,
    charisma: 10,
    armorClass: 14,
    speedCells: 6,
    actionsPerTurn: 1,
    bonusActionsPerTurn: 1,
    reactionsPerRound: 1,
};

export interface SimpleUnitOptions {
    id: string;
    name: string;
    teamId: string;
    pos: GridCoord2D;
    hp?: number;
    maxHp?: number;
    move?: number;
    maxMove?: number;
    mp?: number;
    stats?: Partial<Stats>;
    skills?: BenchmarkSkillSeed[];
    buffs?: BenchmarkBuffSeed[];
}

export function makeUnit(options: SimpleUnitOptions): BenchmarkUnitSeed {
    const maxHp = options.maxHp ?? options.hp ?? 40;
    const hp = options.hp ?? maxHp;
    const maxMove = options.maxMove ?? options.move ?? 6;
    const move = options.move ?? maxMove;
    return {
        id: options.id,
        name: options.name,
        teamId: options.teamId,
        gridPosition: { x: options.pos.x, y: options.pos.y },
        stats: {
            ...DEFAULT_STATS,
            speedCells: maxMove,
            ...options.stats,
        },
        resources: {
            HP: { name: '生命', current: hp, max: maxHp },
            MOVE: { name: '本回合剩余移动', current: move, max: maxMove },
            ACTION: { name: '主要动作', current: 1, max: 1 },
            BONUS_ACTION: { name: '附赠动作', current: 1, max: 1 },
            REACTION: { name: '反应', current: 1, max: 1 },
            ...(options.mp !== undefined ? { MP: { name: '法力', current: options.mp, max: Math.max(options.mp, 10) } } : {}),
        },
        skills: options.skills,
        buffs: options.buffs,
    };
}
