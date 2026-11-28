// 单位的一种资源；键负责稳定标识，name 用于展示，description 向 Agent 说明使用规则。
export interface Resource {
  name: string;
  current: number;
  max: number;
  description?: string;
}

export function createBattleResources(
  speedCells: number,
  hp: ResourceValue,
  mp: ResourceValue = { max: 0 },
  sp: ResourceValue = { max: 0 },
): Record<string, Resource> {
  return {
    HP: { name: '生命', max: hp.max, current: hp.current ?? hp.max },
    MP: { name: '魔力', max: mp.max, current: mp.current ?? mp.max },
    SP: { name: '体力', max: sp.max, current: sp.current ?? sp.max },
    MOVE: { name: '本回合剩余移动', current: 0, max: speedCells },
    ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
    BONUS_ACTION: { name: '本回合剩余附赠动作', current: 0, max: 1 },
    REACTION: { name: '本轮剩余反应', current: 1, max: 1 },
  };
}

interface ResourceValue {
  max: number;
  current?: number;
}
