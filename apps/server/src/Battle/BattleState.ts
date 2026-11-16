// 战斗流程所处的阶段，回合开始和结束阶段留给 Agent 结算效果。
export type BattlePhase = 'preparing' | 'turn_start' | 'acting' | 'turn_end' | 'finished';

// 战斗进度，只保存数据，不解释技能和 Buff 规则。
export interface BattleState {
    // 当前流程阶段。
    phase: BattlePhase;
    // 当前轮数，准备时为 0，开战后从 1 开始。
    round: number;
    // 固定行动顺序，保存参与轮转的单位 ID。
    turnOrder: string[];
    // 当前行动单位的下标，准备和结束时为 null。
    turnIndex: number | null;
    // 战斗结束原因，未结束时为 null。
    endReason: string | null;
}
