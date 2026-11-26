// 单位的一种资源；键负责稳定标识，name 用于展示，description 向 Agent 说明使用规则。
export interface Resource {
  name: string;
  current: number;
  max: number;
  description?: string;
}

export function createBattleResources(speedCells: number, hp: ResourceValue, mp?: ResourceValue): Record<string, Resource> {
  return {
    HP: { name: '生命', max: hp.max, current: hp.current ?? hp.max },
    ...(mp === undefined ? {} : { MP: { name: '魔力', max: mp.max, current: mp.current ?? mp.max } }),
    MOVE: { name: '本回合剩余移动', current: 0, max: speedCells },
    ACTION: { name: '本回合剩余动作', current: 0, max: 1 },
  };
}

interface ResourceValue {
  max: number;
  current?: number;
}
