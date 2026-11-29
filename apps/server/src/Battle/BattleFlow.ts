import type { BattlePhase } from './BattleState.js';
import type { World } from './World/World.js';

// 推进固定顺序的回合流程；技能判定、效果结算和胜负判断由 Agent 负责。
export class BattleFlow {
    private readonly world: World;

    constructor(world: World) {
        this.world = world;
    }

    // 从行动顺序推导当前单位 ID，准备和结束时没有当前单位。
    get currentUnitId(): string | null {
        const state = this.world.battleState;
        if (state.phase === 'preparing' || state.phase === 'finished' || state.turnIndex === null) {
            return null;
        }
        return state.turnOrder[state.turnIndex] ?? null;
    }

    // 检查并复制行动顺序，进入第一轮第一个单位的回合开始阶段。
    startBattle(turnOrder: readonly string[]): void {
        const state = this.world.battleState;
        if (state.phase !== 'preparing') {
            throw new Error('只有准备阶段可以开始战斗');
        }
        if (turnOrder.length === 0) {
            throw new Error('行动顺序不能为空');
        }

        const worldUnitIds = new Set(this.world.units.map((unit) => unit.id));
        const seenTurnUnitIds = new Set<string>();
        for (const unitId of turnOrder) {
            if (!worldUnitIds.has(unitId)) {
                throw new Error('行动顺序中的单位不存在：' + unitId);
            }
            if (seenTurnUnitIds.has(unitId)) {
                throw new Error('行动顺序中的单位重复：' + unitId);
            }
            seenTurnUnitIds.add(unitId);
        }

        state.turnOrder = [...turnOrder];
        state.round = 1;
        state.turnIndex = 0;
        state.endReason = null;
        state.phase = 'turn_start';
    }

    // 仅在当前阶段符合预期时前进一步，每次停在新的阶段等待结算。
    advancePhase(expectedPhase: BattlePhase) {
        const state = this.world.battleState;
        if (state.phase !== expectedPhase) {
            throw new Error('当前阶段为 ' + state.phase + '，与预期阶段 ' + expectedPhase + ' 不符');
        }

        switch (state.phase) {
            case 'turn_start': {
                const resourceChanges = this.refreshTurnStart();
                state.phase = 'acting';
                return resourceChanges;
            }
            case 'acting':
                state.phase = 'turn_end';
                return;
            case 'turn_end': {
                if (state.turnIndex === null || !state.turnOrder[state.turnIndex]) {
                    throw new Error('当前行动下标无效，无法切换单位');
                }
                const nextTurnIndex = state.turnIndex + 1;
                if (nextTurnIndex === state.turnOrder.length) {
                    state.turnIndex = 0;
                    state.round += 1;
                } else {
                    state.turnIndex = nextTurnIndex;
                }
                state.phase = 'turn_start';
                return;
            }
            default:
                throw new Error('准备或结束阶段不能推进回合');
        }
    }

    // 当前单位存活时，刷新行动资源并将正在冷却的技能推进一轮。
    private refreshTurnStart() {
        const unit = this.world.units.find(unit => unit.id === this.currentUnitId);
        if (!unit || (unit.resources.HP?.current ?? 0) <= 0) return [];
        for (const skill of unit.skills) {
            const cooldown = skill.remainingCooldown ?? 0;
            if (cooldown > 0) skill.remainingCooldown = cooldown - 1;
        }
        const speedCells = unit.stats.speedCells;
        const slowed = unit.buffInstance.some(buff => buff.definitionId === 'slowed' && buff.remainingRounds !== 0);
        const moveBudget = slowed ? Math.min(speedCells, 2) : speedCells;
        const resourceChanges = [];
        for (const [resource, max] of [['ACTION', 1], ['BONUS_ACTION', 1], ['REACTION', 1], ['MOVE', moveBudget]] as const) {
            const value = unit.resources[resource];
            if (!value || (value.current === max && value.max === max)) continue;
            const before = value.current;
            const previousMax = value.max;
            value.current = max;
            value.max = max;
            resourceChanges.push({ unitId: unit.id, resource, before, current: max, actualDelta: max - before, previousMax, max });
        }
        return resourceChanges;
    }

    // 显式结束已开始的战斗，保留最后轮数和行动顺序供查看。
    finishBattle(reason: string): void {
        const state = this.world.battleState;
        if (state.phase === 'preparing' || state.phase === 'finished') {
            throw new Error('只有进行中的战斗可以结束');
        }
        if (reason.trim().length === 0) {
            throw new Error('战斗结束原因不能为空');
        }

        state.endReason = reason;
        state.turnIndex = null;
        state.phase = 'finished';
    }
}
