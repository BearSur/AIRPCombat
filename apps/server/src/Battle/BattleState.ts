export type BattlePhase = 'preparing' | 'turn_start' | 'acting' | 'turn_end' | 'finished';

export interface BattleState {
    turnDiagonalSteps?: Record<string, number>;
    phase: BattlePhase;
    // 当前轮数，准备时为 0，开战后从 1 开始。
    round: number;
    turnOrder: string[];
    // 当前大轮已经延迟过行动的单位 ID。
    delayedUnitIds?: string[];
    // 当前行动单位的下标，准备和结束时为 null。
    turnIndex: number | null;
    // 战斗结束原因，未结束时为 null。
    endReason: string | null;
}
