// 单位的一种资源；键负责稳定标识，name 用于展示，description 向 Agent 说明使用规则。
export interface Resource {
  name: string;
  current: number;
  max: number;
  description?: string;
}

export interface ActionEconomyLimits {
  readonly actionsPerTurn?: number;
  readonly bonusActionsPerTurn?: number;
  readonly reactionsPerRound?: number;
}

export function createBattleResources(
  speedCells: number,
  hp: ResourceValue,
  mp: ResourceValue = { max: 0 },
  sp: ResourceValue = { max: 0 },
  actionEconomy: ActionEconomyLimits = {},
): Record<string, Resource> {
  const actionsMax = actionEconomy.actionsPerTurn ?? 1;
  const bonusActionsMax = actionEconomy.bonusActionsPerTurn ?? 1;
  const reactionsMax = actionEconomy.reactionsPerRound ?? 1;
  return {
    HP: { name: '生命', max: hp.max, current: hp.current ?? hp.max },
    MP: { name: '魔力', max: mp.max, current: mp.current ?? mp.max },
    SP: { name: '体力', max: sp.max, current: sp.current ?? sp.max },
    MOVE: { name: '本回合剩余移动', current: 0, max: speedCells },
    ACTION: { name: '本回合剩余动作', current: 0, max: actionsMax },
    BONUS_ACTION: { name: '本回合剩余附赠动作', current: 0, max: bonusActionsMax },
    REACTION: { name: '本轮剩余反应', current: reactionsMax, max: reactionsMax },
  };
}

interface ResourceValue {
  max: number;
  current?: number;
}
