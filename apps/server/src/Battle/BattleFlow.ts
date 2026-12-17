import type { TerrainExpiry } from './terrain/types.js';
import type { BattlePhase } from './BattleState.js';
import { tickTerrainOnRoundEnd, tickTerrainOnTurnStart } from './terrain/state.js';
import type { World } from './World/World.js';

const nextTurnPhase = {
    turn_start: 'acting',
    acting: 'turn_end',
    turn_end: 'turn_start',
} as const;

// 推进回合并管理行动顺序；技能判定、效果结算和胜负判断由 Agent 负责。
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
        delete state.delayedUnitIds;
        state.round = 1;
        state.turnIndex = 0;
        state.endReason = null;
        state.phase = 'turn_start';
    }

    appendUnitToTurnOrder(unitId: string): number {
        const state = this.world.battleState;
        if (state.phase === 'preparing' || state.phase === 'finished') throw new Error('战斗尚未进行');
        if (!this.world.units.some(unit => unit.id === unitId)) throw new Error('单位不存在：' + unitId);
        if (state.turnOrder.includes(unitId)) throw new Error('单位已在行动顺序中');
        const index = state.turnOrder.push(unitId) - 1;
        if (state.turnIndex === null) {
            state.turnIndex = index;
            state.phase = 'turn_start';
        }
        return index;
    }

    removeUnitFromTurnOrder(unitId: string, extras: TerrainExpiry = {}): { removedIndex: number; wasCurrentUnit: boolean } {
        const state = this.world.battleState;
        const index = state.turnOrder.indexOf(unitId);
        const current = state.turnIndex;
        if (index < 0) throw new Error('单位不在行动顺序中');
        state.turnOrder.splice(index, 1);
        if (state.delayedUnitIds) state.delayedUnitIds = state.delayedUnitIds.filter(id => id !== unitId);
        if (current !== null && index < current) state.turnIndex = current - 1;
        if (index === current) {
            state.phase = 'turn_start';
            if (!state.turnOrder.length) state.turnIndex = null;
            else if (index === state.turnOrder.length) {
                this.startNextRound(extras);
            }
        }
        return { removedIndex: index, wasCurrentUnit: current === index };
    }

    // 重排行动顺序；默认保留当前行动单位及其阶段，resetToFirst 仅在新轮首位 turn_start 重骰先攻时重置至新顺位首位。
    setTurnOrder(turnOrder: readonly string[], options?: { resetToFirst?: boolean }): void {
        const state = this.world.battleState;
        const currentUnitId = this.currentUnitId;
        if (currentUnitId === null) {
            throw new Error('只有战斗进行中且存在当前行动单位时才能调整行动顺序');
        }
        const resetToFirst = options?.resetToFirst === true;
        if (resetToFirst && (state.phase !== 'turn_start' || state.turnIndex !== 0)) {
            throw new Error('resetToFirst 仅可在新一轮首位单位的 turn_start 阶段使用');
        }
        if (turnOrder.length !== state.turnOrder.length) {
            throw new Error('新行动顺序的单位数量必须与当前行动顺序相同');
        }
        const newUnitIds = new Set(turnOrder);
        if (newUnitIds.size !== turnOrder.length) {
            throw new Error('新行动顺序不能包含重复单位');
        }
        const currentUnitIds = new Set(state.turnOrder);
        if (turnOrder.some(unitId => !currentUnitIds.has(unitId))) {
            throw new Error('新行动顺序必须包含与当前行动顺序完全相同的单位');
        }
        state.turnOrder = [...turnOrder];
        state.turnIndex = resetToFirst ? 0 : state.turnOrder.indexOf(currentUnitId);
    }

    // 校验当前角色能否延迟，供执行工具和网页提交动作前共用。
    validateDelayCurrentTurn(): { unitId: string; previousIndex: number } {
        const state = this.world.battleState;
        const previousIndex = state.turnIndex;
        if (state.phase !== 'acting' || previousIndex === null) {
            throw new Error('只有当前角色处于行动阶段时才能延迟行动');
        }
        const unit = this.world.units.find(candidate => candidate.id === state.turnOrder[previousIndex]);
        if (!unit || (unit.resources.HP?.current ?? 0) <= 0) {
            throw new Error('当前角色不存在或已倒下，无法延迟行动');
        }
        if (state.delayedUnitIds?.includes(unit.id)) {
            throw new Error('当前角色本轮已经延迟过行动');
        }
        const remainingUnitIds = new Set(state.turnOrder.slice(previousIndex + 1));
        const hasLivingSuccessor = this.world.units.some(candidate =>
            remainingUnitIds.has(candidate.id) && (candidate.resources.HP?.current ?? 0) > 0);
        if (!hasLivingSuccessor) {
            throw new Error('当前角色已是本轮最后一位可行动单位，无法继续延迟');
        }
        const hasFullCoreResources = ['ACTION', 'BONUS_ACTION', 'MOVE'].every(key => {
            const resource = unit.resources[key];
            return resource === undefined || resource.current >= resource.max;
        });
        if (!hasFullCoreResources) {
            throw new Error('本回合已执行过行动或移动，无法延迟行动');
        }
        return { unitId: unit.id, previousIndex };
    }

    // 将当前角色移至本轮末尾，原下一顺位进入回合开始阶段。
    delayCurrentTurn(): { unitId: string; previousIndex: number; newIndex: number; nextUnitId: string } {
        const { unitId, previousIndex } = this.validateDelayCurrentTurn();
        const state = this.world.battleState;
        state.turnOrder.splice(previousIndex, 1);
        state.turnOrder.push(unitId);
        (state.delayedUnitIds ??= []).push(unitId);
        state.phase = 'turn_start';
        return {
            unitId,
            previousIndex,
            newIndex: state.turnOrder.length - 1,
            nextUnitId: state.turnOrder[previousIndex]!,
        };
    }

    // 校验目标阶段后前进一步，每次停在新的阶段等待结算。
    advancePhase(toPhase: BattlePhase, extras: TerrainExpiry = {}) {
        const state = this.world.battleState;
        if (state.phase === 'preparing' || state.phase === 'finished') {
            throw new Error('准备或结束阶段不能推进回合');
        }
        const nextPhase = nextTurnPhase[state.phase];
        if (toPhase !== nextPhase) {
            throw new Error(`当前阶段为 ${state.phase}，下一步目标阶段应为 ${nextPhase}，不能推进到 ${toPhase}`);
        }

        switch (state.phase) {
            case 'turn_start': {
                const resourceChanges = this.refreshTurnStart(extras);
                state.phase = toPhase;
                return resourceChanges;
            }
            case 'acting':
                state.phase = toPhase;
                return;
            case 'turn_end': {
                const finishedUnitId = state.turnIndex !== null ? state.turnOrder[state.turnIndex] : undefined;
                if (state.turnIndex === null || !finishedUnitId) {
                    throw new Error('当前行动下标无效，无法切换单位');
                }
                if (state.turnDiagonalSteps) {
                    delete state.turnDiagonalSteps[finishedUnitId];
                    if (Object.keys(state.turnDiagonalSteps).length === 0) {
                        delete state.turnDiagonalSteps;
                    }
                }
                const nextTurnIndex = state.turnIndex + 1;
                if (nextTurnIndex === state.turnOrder.length) {
                    this.startNextRound(extras);
                } else {
                    state.turnIndex = nextTurnIndex;
                }
                state.phase = toPhase;
                return;
            }
        }
    }

    private startNextRound(extras: TerrainExpiry): void {
        const state = this.world.battleState;
        tickTerrainOnRoundEnd(this.world, extras);
        state.turnIndex = 0;
        state.round += 1;
        delete state.delayedUnitIds;
    }

    // 当前单位存活时，刷新行动资源并将正在冷却的技能推进一轮。
    private refreshTurnStart(extras: TerrainExpiry) {
        const currentUnitId = this.currentUnitId;
        const unit = this.world.units.find(unit => unit.id === currentUnitId);
        if (!unit || (unit.resources.HP?.current ?? 0) <= 0) return [];
        const state = this.world.battleState;
        (state.turnDiagonalSteps ??= {})[unit.id] = 0;
        const isDelayed = state.delayedUnitIds?.includes(unit.id) ?? false;
        if (!isDelayed) {
            for (const skill of unit.skills) {
                const cooldown = skill.remainingCooldown ?? 0;
                if (cooldown > 0) skill.remainingCooldown = cooldown - 1;
            }
        }
        const resourceChanges = [];
        for (const [resource, max] of [
            ['ACTION', unit.stats.actionsPerTurn ?? 1],
            ['BONUS_ACTION', unit.stats.bonusActionsPerTurn ?? 1],
            ['REACTION', unit.stats.reactionsPerRound ?? 1],
            ['MOVE', unit.stats.speedCells],
        ] as const) {
            if (isDelayed && resource === 'REACTION') continue;
            const value = unit.resources[resource];
            if (!value || (value.current === max && value.max === max)) continue;
            const before = value.current;
            const previousMax = value.max;
            value.current = max;
            value.max = max;
            resourceChanges.push({ unitId: unit.id, resource, before, current: max, actualDelta: max - before, previousMax, max });
        }
        tickTerrainOnTurnStart(this.world, unit.id, isDelayed, extras);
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
        delete state.delayedUnitIds;
        delete state.turnDiagonalSteps;
        state.phase = 'finished';
    }
}
