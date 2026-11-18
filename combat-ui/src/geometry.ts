import { MAP, type Unit } from './data'

export type Cell = { x: number; y: number }

/** 以格计的距离，斜向按 5-10-5 交替计算。 */
export const dist = (a: Cell, b: Cell) => {
  const dx = Math.abs(a.x - b.x)
  const dy = Math.abs(a.y - b.y)
  return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)
}

export const center = (c: Cell) => ({ x: (c.x + 0.5) * MAP.cell, y: (c.y + 0.5) * MAP.cell })

export const key = (c: Cell) => `${c.x},${c.y}`

export function inMap(c: Cell) {
  return c.x >= 0 && c.y >= 0 && c.x < MAP.cols && c.y < MAP.rows
}

/** 当前行动者的移动范围；region 用于描边，open 为其中未被占据、可以停留的格子。 */
export function reachable(actor: Unit, units: Unit[]) {
  const steps = Math.floor((actor.speed - actor.moved) / 5)
  const taken = new Set(units.map((u) => key(u.pos)))
  const region = new Set<string>()
  const open = new Set<string>()
  for (let dy = -steps; dy <= steps; dy++) {
    for (let dx = -steps; dx <= steps; dx++) {
      const c = { x: actor.pos.x + dx, y: actor.pos.y + dy }
      if (!inMap(c) || dist(actor.pos, c) > steps) continue
      region.add(key(c))
      if (!taken.has(key(c))) open.add(key(c))
    }
  }
  return { region, open }
}

/** 可达区域的外轮廓线段，用于描边。 */
export function outline(cells: Set<string>) {
  const s = MAP.cell
  const segs: string[] = []
  for (const k of cells) {
    const [x, y] = k.split(',').map(Number)
    if (!cells.has(`${x},${y - 1}`)) segs.push(`M${x * s} ${y * s}h${s}`)
    if (!cells.has(`${x},${y + 1}`)) segs.push(`M${x * s} ${(y + 1) * s}h${s}`)
    if (!cells.has(`${x - 1},${y}`)) segs.push(`M${x * s} ${y * s}v${s}`)
    if (!cells.has(`${x + 1},${y}`)) segs.push(`M${(x + 1) * s} ${y * s}v${s}`)
  }
  return segs.join('')
}

export function hitChance(attackText: string | undefined, ac: number) {
  const bonus = Number(attackText?.match(/[+-]\d+/)?.[0] ?? 0)
  const need = ac - bonus
  return Math.round(Math.min(95, Math.max(5, ((21 - need) / 20) * 100)))
}
