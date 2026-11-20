import { create } from 'zustand'
import { initiative, partyOrder } from './demo'
import type { Page } from './demo'

/** 允许查看详情的浮层。 */
export type Inspection = 'entry' | 'character' | 'turn' | null

/** 战斗原型的本地界面状态。 */
interface HudState {
  /** 底部面板当前页。 */
  page: Page
  /** 当前选中的玩家角色。 */
  hero: number
  /** 先攻顺序中正在行动的单位。 */
  turn: number
  /** 当前轮次，从第一轮开始。 */
  round: number
  /** 顶部回合条上查看的单位。 */
  inspectedTurn: number
  /** 当前页高亮的操作。 */
  entry: number
  /** 当前打开的详情。 */
  inspection: Inspection
  /** 打开一个操作页并重置行选择。 */
  openPage: (page: Page) => void
  /** 选择要查看的角色。 */
  selectHero: (hero: number) => void
  /** 沿侧栏循环浏览队友。 */
  cycleHero: (direction: -1 | 1) => void
  /** 查看先攻条中的单位。 */
  inspectTurn: (index: number) => void
  /** 高亮一行并打开详情。 */
  inspectEntry: (index: number) => void
  /** 展开角色资源详情。 */
  inspectHero: () => void
  /** 关闭详情且保留当前高亮。 */
  closeInspection: () => void
  /** 跳到下一位行动者，循环时增加轮次。 */
  endTurn: () => void
}

/** 管理无需网络请求的页签、选中项及演示先攻顺序。 */
export const useHud = create<HudState>((set) => ({
  page: '技能',
  hero: 0,
  turn: 0,
  round: 1,
  inspectedTurn: 0,
  entry: 0,
  inspection: null,

  openPage: (page) => set((state) => state.page === page
    ? { inspection: null }
    : { page, entry: 0, inspection: null }),
  selectHero: (hero) => set({ hero, inspection: null }),
  cycleHero: (direction) => set(({ hero }) => {
    const next = (partyOrder.indexOf(hero) + direction + partyOrder.length) % partyOrder.length
    return { hero: partyOrder[next], inspection: null }
  }),
  inspectTurn: (inspectedTurn) => set((state) => {
    const combatant = initiative[inspectedTurn]
    return {
      hero: combatant.hero ?? state.hero,
      inspectedTurn,
      inspection: state.inspection === 'turn' && state.inspectedTurn === inspectedTurn ? null : 'turn',
    }
  }),
  inspectEntry: (entry) => set((state) => ({
    entry,
    inspection: state.inspection === 'entry' && state.entry === entry ? null : 'entry',
  })),
  inspectHero: () => set((state) => ({
    inspection: state.inspection === 'character' ? null : 'character',
  })),
  closeInspection: () => set({ inspection: null }),
  endTurn: () => set(({ hero, turn, round }) => {
    const next = (turn + 1) % initiative.length
    return {
      hero: initiative[next].hero ?? hero,
      turn: next,
      round: next === 0 ? round + 1 : round,
      inspection: null,
    }
  }),
}))
