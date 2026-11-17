// 就地保存和恢复世界，工具继续通过原来的 World 读取已保留前缀。
import { BuffInstance } from '../Battle/Unit/BuffInstance.js';
import type { IdCounters } from '../Battle/IdGenerator.js';
import type { BattleState } from '../Battle/BattleState.js';
import type { World } from '../Battle/World/World.js';

// 一个 Buff 的可恢复数据。
interface BuffSnap {
    // 实例 ID。
    id: string;
    // 名称。
    name: string;
    // 说明。
    description: string;
    // 来源。
    sourceId?: string;
    // 剩余轮数。
    remainingRounds: number | null;
}

// 一个角色的可恢复数据。
interface UnitSnap {
    // 角色 ID。
    id: string;
    // 横坐标。
    x: number;
    // 纵坐标。
    y: number;
    // 资源当前值，键与世界一致。
    resources: Record<string, number>;
    // 当时附着的 Buff。
    buffs: BuffSnap[];
}

// 操作开始前的世界快照。
export interface WorldSnapshot {
    // ID 计数。
    ids: IdCounters;
    // 流程字段。
    battle: BattleState;
    // 角色数据。
    units: UnitSnap[];
}

// 复制当前世界，随后的写入不会改到这份副本。
export function captureWorld(world: World): WorldSnapshot {
    return {
        ids: world.idGenerator.toJSON(),
        battle: { ...world.battleState, turnOrder: [...world.battleState.turnOrder] },
        units: world.units.map(unit => ({
            id: unit.id,
            x: unit.gridPosition.x,
            y: unit.gridPosition.y,
            resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, resource.current])),
            buffs: unit.buffInstance.map(buff => ({
                id: buff.id,
                name: buff.name,
                description: buff.description,
                sourceId: buff.sourceId,
                remainingRounds: buff.remainingRounds,
            })),
        })),
    };
}

// 把同一批对象恢复到快照，已持有的资源和世界引用会看到恢复后的值。
export function restoreWorld(world: World, snapshot: WorldSnapshot): void {
    world.idGenerator.restore(snapshot.ids);
    world.battleState.phase = snapshot.battle.phase;
    world.battleState.round = snapshot.battle.round;
    world.battleState.turnIndex = snapshot.battle.turnIndex;
    world.battleState.endReason = snapshot.battle.endReason;
    world.battleState.turnOrder.splice(0, world.battleState.turnOrder.length, ...snapshot.battle.turnOrder);
    for (const saved of snapshot.units) {
        const unit = world.units.find(candidate => candidate.id === saved.id);
        if (!unit) throw new Error('快照中的角色已不在世界中：' + saved.id);
        unit.gridPosition.x = saved.x;
        unit.gridPosition.y = saved.y;
        for (const [key, current] of Object.entries(saved.resources)) {
            const resource = unit.resources[key];
            if (!resource) throw new Error('快照中的资源已不存在：' + saved.id + '/' + key);
            resource.current = current;
        }
        const kept: BuffInstance[] = [];
        for (const savedBuff of saved.buffs) {
            const existing = unit.buffInstance.find(buff => buff.id === savedBuff.id);
            if (existing) {
                existing.name = savedBuff.name;
                existing.description = savedBuff.description;
                existing.sourceId = savedBuff.sourceId;
                existing.remainingRounds = savedBuff.remainingRounds;
                kept.push(existing);
            } else {
                kept.push(new BuffInstance(savedBuff));
            }
        }
        unit.buffInstance.splice(0, unit.buffInstance.length, ...kept);
    }
}
