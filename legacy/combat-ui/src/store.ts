import { create } from 'zustand'
import { MAP, ROUND_START, UNITS, type Spend, type Unit } from './data'

export type Tab = 'skills' | 'items' | 'gear' | 'status'

export interface Camera {
  x: number
  y: number
  k: number
}

export interface Pick {
  kind: 'skill' | 'item'
  id: string
}

interface BattleState {
  units: Unit[]
  order: string[]
  turn: number
  round: number
  /** 在检视卡中查看的单位；行动栏始终属于当前行动者。 */
  inspectId: string | null
  tab: Tab
  pick: Pick | null
  hoverCell: { x: number; y: number } | null
  camera: Camera
  viewport: { w: number; h: number }
  rosterOpen: boolean
  deckOpen: boolean

  endTurn: () => void
  spend: (id: string, cost: Spend) => void
  inspect: (id: string | null) => void
  setTab: (tab: Tab) => void
  setPick: (pick: Pick | null) => void
  setHoverCell: (cell: { x: number; y: number } | null) => void
  setCamera: (camera: Camera) => void
  setViewport: (w: number, h: number) => void
  focusUnit: (id: string) => void
  frameAll: () => void
  toggleRoster: () => void
  toggleDeck: () => void
}

const order = [...UNITS].sort((a, b) => b.initiative - a.initiative).map((u) => u.id)

export const MIN_ZOOM = 0.35
export const MAX_ZOOM = 2.6

export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))

/** 先攻条与行动栏之间那块未被遮挡的区域。 */
const SAFE_TOP = 96
const SAFE_BOTTOM = 250

function centerOn(px: number, py: number, k: number, vw: number, vh: number): Camera {
  const cy = SAFE_TOP + (vh - SAFE_TOP - SAFE_BOTTOM) / 2
  return { k, x: vw / 2 - px * k, y: cy - py * k }
}

export const useBattle = create<BattleState>((set, get) => ({
  units: UNITS,
  order,
  turn: 0,
  round: ROUND_START,
  inspectId: null,
  tab: 'skills',
  pick: null,
  hoverCell: null,
  camera: { x: 0, y: 0, k: 1 },
  viewport: { w: 0, h: 0 },
  rosterOpen: true,
  deckOpen: true,

  endTurn: () => {
    const { turn, order, round, units } = get()
    const next = (turn + 1) % order.length
    const regen = (u: Unit): Unit =>
      u.id === order[next] ? { ...u, mp: Math.min(u.maxMp, u.mp + u.regen.mp), sp: Math.min(u.maxSp, u.sp + u.regen.sp) } : u
    set({ turn: next, round: next === 0 ? round + 1 : round, pick: null, inspectId: null, units: units.map(regen) })
    get().focusUnit(order[next])
  },
  spend: (id, cost) =>
    set((s) => ({
      units: s.units.map((u) => (u.id === id ? { ...u, mp: u.mp - (cost.mp ?? 0), sp: u.sp - (cost.sp ?? 0) } : u)),
    })),
  inspect: (id) => set({ inspectId: id }),
  setTab: (tab) => set({ tab, pick: null }),
  setPick: (pick) => set({ pick }),
  setHoverCell: (hoverCell) => set({ hoverCell }),
  setCamera: (camera) => set({ camera }),
  setViewport: (w, h) => set({ viewport: { w, h } }),
  focusUnit: (id) => {
    const { units, viewport, camera } = get()
    const u = units.find((x) => x.id === id)
    if (!u || !viewport.w) return
    const px = (u.pos.x + 0.5) * MAP.cell
    const py = (u.pos.y + 0.5) * MAP.cell
    set({ camera: centerOn(px, py, camera.k, viewport.w, viewport.h) })
  },
  frameAll: () => {
    const { units, viewport } = get()
    if (!viewport.w) return
    const xs = units.map((u) => u.pos.x)
    const ys = units.map((u) => u.pos.y)
    const x0 = (Math.min(...xs) - 1) * MAP.cell
    const x1 = (Math.max(...xs) + 2) * MAP.cell
    const y0 = (Math.min(...ys) - 1) * MAP.cell
    const y1 = (Math.max(...ys) + 2) * MAP.cell
    const k = clampZoom(Math.min((viewport.w * 0.6) / (x1 - x0), (viewport.h - SAFE_TOP - SAFE_BOTTOM) / (y1 - y0), 1.2))
    set({ camera: centerOn((x0 + x1) / 2, (y0 + y1) / 2, k, viewport.w, viewport.h) })
  },
  toggleRoster: () => set((s) => ({ rosterOpen: !s.rosterOpen })),
  toggleDeck: () => set((s) => ({ deckOpen: !s.deckOpen })),
}))

export const useActor = () =>
  useBattle((s) => s.units.find((u) => u.id === s.order[s.turn])!)

export const useInspected = () =>
  useBattle((s) => (s.inspectId ? s.units.find((u) => u.id === s.inspectId) ?? null : null))

export const usePicked = () =>
  useBattle((s) => {
    if (!s.pick) return null
    const actor = s.units.find((u) => u.id === s.order[s.turn])!
    const pool = s.pick.kind === 'skill' ? actor.skills : actor.items
    return pool.find((x) => x.id === s.pick!.id) ?? null
  })
