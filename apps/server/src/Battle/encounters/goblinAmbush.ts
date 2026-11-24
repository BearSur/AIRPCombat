import { BattleMap } from '../World/BattleMap.js';
import { GridPosition } from '../World/GridPosition.js';
import { World } from '../World/World.js';
import { Unit, type Stats } from '../Unit/Unit.js';
import { Skill } from '../Unit/skill.js';
import type { SkillOptions } from '../Unit/skill.js';

// 控制权属于场景配置，不添加到通用角色模型。
export interface Encounter {
    title: string;
    world: World;
    playerUnitIds: string[];
    turnOrder: string[];
}

function skill(world: World, options: Omit<SkillOptions, 'id'>): Skill {
    return new Skill({ id: world.idGenerator.next('skill'), ...options });
}

export function createGoblinAmbush(): Encounter {
    const world = new World(new BattleMap(10, 8));
    for (const y of [2, 3]) for (const x of [7, 8]) world.battleMap.grids[y]![x]!.height = 1;

    const baseSpeedCells = 4;
    const warriorStats: Stats = {
        strength: 15, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 11, charisma: 10,
        armorClass: 16, speedCells: baseSpeedCells,
    };
    const warrior = new Unit({
        id: world.idGenerator.next('unit'), name: '战士', gridPosition: new GridPosition(3, 4),
        stats: warriorStats,
        resources: {
            HP: { name: '生命', current: 28, max: 28 },
            MOVE: { name: '本回合剩余移动', current: 0, max: warriorStats.speedCells },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [
            skill(world, {
                name: '长剑攻击', type: '主动', description: '挥剑攻击相邻敌人。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d8+2 点物理伤害。']]),
            }),
            skill(world, {
                name: '盾击', type: '主动', description: '用盾牌攻击并推开敌人。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([
                    ['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d4+2 点物理伤害。'],
                    ['推开', '命中后将目标沿远离战士的方向推开 1 格；目标格越界、被存活角色占用或高度差超过 1 时不推动，伤害仍生效。'],
                ]),
            }),
        ],
    });
    const mageStats: Stats = {
        strength: 8, dexterity: 14, constitution: 12, intelligence: 15, wisdom: 12, charisma: 10,
        armorClass: 12, speedCells: baseSpeedCells,
    };
    const mage = new Unit({
        id: world.idGenerator.next('unit'), name: '法师', gridPosition: new GridPosition(2, 5),
        stats: mageStats,
        resources: {
            HP: { name: '生命', current: 18, max: 18 }, MP: { name: '魔力', current: 10, max: 10 },
            MOVE: { name: '本回合剩余移动', current: 0, max: mageStats.speedCells }, ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [
            skill(world, {
                name: '火焰术', type: '主动', description: '以火焰攻击并点燃一个目标。', target: '一名敌人', range: '曼哈顿距离不超过 6',
                cost: '1 ACTION 和 3 MP；未命中仍消耗', effect: new Map([
                    ['攻击', '掷 1d20+4 对目标 AC，命中后掷 1d6+2 点火焰伤害。'],
                    ['燃烧', '命中且目标仍存活时添加燃烧：remainingRounds=2，sourceId 为法师 ID；所属角色每次 turn_start 受到固定 1 点 HP 伤害，每次 turn_end 轮数减 1，到 0 移除。同来源再次点燃只刷新为 2 轮，不叠加。'],
                ]),
            }),
            skill(world, {
                name: '减速术', type: '主动', description: '限制一个目标的移动。', target: '一名敌人', range: '曼哈顿距离不超过 5',
                cost: '1 ACTION 和 2 MP；抵抗成功仍消耗', effect: new Map([
                    ['豁免', '目标掷 1d20+1，总值达到 12 则抵抗；否则添加减速。'],
                    ['减速', 'remainingRounds=2，sourceId 为法师 ID；存在时每次 turn_start 只恢复 2 MOVE；每次 turn_end 轮数减 1，到 0 移除。同来源刷新为 2 轮，不叠加。'],
                ]),
            }),
            skill(world, {
                name: '法杖敲击', type: '主动', description: '没有魔力时也能近战。', target: '一名敌人', range: '曼哈顿距离 1',
                cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+2 对目标 AC，命中后掷 1d4 点物理伤害。']]),
            }),
        ],
    });
    const bruiserStats: Stats = {
        strength: 12, dexterity: 14, constitution: 13, intelligence: 8, wisdom: 10, charisma: 8,
        armorClass: 13, speedCells: baseSpeedCells,
    };
    const bruiser = new Unit({
        id: world.idGenerator.next('unit'), name: '哥布林打手', gridPosition: new GridPosition(5, 4),
        stats: bruiserStats,
        resources: {
            HP: { name: '生命', current: 20, max: 20 }, MOVE: { name: '本回合剩余移动', current: 0, max: bruiserStats.speedCells },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [skill(world, {
            name: '短刀攻击', type: '主动', description: '贴近敌人后刺击。', target: '一名敌人', range: '曼哈顿距离 1',
            cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害。']]),
        })],
    });
    const archerStats: Stats = {
        strength: 8, dexterity: 13, constitution: 11, intelligence: 8, wisdom: 12, charisma: 8,
        armorClass: 13, speedCells: baseSpeedCells,
    };
    const archer = new Unit({
        id: world.idGenerator.next('unit'), name: '哥布林弓手', gridPosition: new GridPosition(8, 2),
        stats: archerStats,
        resources: {
            HP: { name: '生命', current: 14, max: 14 }, MOVE: { name: '本回合剩余移动', current: 0, max: archerStats.speedCells },
            ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
        },
        skills: [skill(world, {
            name: '短弓射击', type: '主动', description: '从远处射击敌人。', target: '一名敌人', range: '曼哈顿距离 2～7',
            cost: '1 ACTION', effect: new Map([['攻击', '掷 1d20+3 对目标 AC，命中后掷 1d6+1 点物理伤害；贴身距离 1 时不能使用。']]),
        })],
    });
    warrior.teamId = mage.teamId = 'adventurers';
    bruiser.teamId = archer.teamId = 'goblins';
    world.units.push(warrior, mage, bruiser, archer);
    const turnOrder = [warrior.id, mage.id, bruiser.id, archer.id];
    return {
        title: '营地高台：哥布林伏击', world, playerUnitIds: [warrior.id, mage.id], turnOrder,
    };
}
