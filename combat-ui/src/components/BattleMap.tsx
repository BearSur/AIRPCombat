import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { label, MAP, type Skill, type Unit } from '../data'
import { center, dist, hitChance, inMap, key, outline, reachable, type Cell } from '../geometry'
import { clampZoom, useActor, useBattle, usePicked, type Camera } from '../store'
import { Medallion } from './Medallion'

const S = MAP.cell

/** 保证地图至少有一部分留在视野里，防止被拖丢。 */
function clampCamera(c: Camera, vw: number, vh: number): Camera {
  const keep = 160
  const w = MAP.width * c.k
  const h = MAP.height * c.k
  return {
    k: c.k,
    x: Math.min(vw - keep, Math.max(keep - w, c.x)),
    y: Math.min(vh - keep, Math.max(keep - h, c.y)),
  }
}

export function zoomAt(cam: Camera, factor: number, mx: number, my: number): Camera {
  const k = clampZoom(cam.k * factor)
  const r = k / cam.k
  return { k, x: mx - (mx - cam.x) * r, y: my - (my - cam.y) * r }
}

export function BattleMap() {
  const stage = useRef<HTMLDivElement>(null)
  const camera = useBattle((s) => s.camera)
  const setCamera = useBattle((s) => s.setCamera)
  const setViewport = useBattle((s) => s.setViewport)
  const units = useBattle((s) => s.units)
  const inspectId = useBattle((s) => s.inspectId)
  const inspect = useBattle((s) => s.inspect)
  const hover = useBattle((s) => s.hoverCell)
  const setHover = useBattle((s) => s.setHoverCell)
  const pick = useBattle((s) => s.pick)
  const setPick = useBattle((s) => s.setPick)
  const spend = useBattle((s) => s.spend)
  const actor = useActor()
  const picked = usePicked()
  const [dragging, setDragging] = useState(false)
  const [pulse, setPulse] = useState<{ cell: Cell; n: number } | null>(null)
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)

  useEffect(() => {
    const el = stage.current!
    const ro = new ResizeObserver(() => setViewport(el.clientWidth, el.clientHeight))
    ro.observe(el)
    setViewport(el.clientWidth, el.clientHeight)
    useBattle.getState().frameAll()
    return () => ro.disconnect()
  }, [setViewport])

  useEffect(() => {
    const el = stage.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))
      const cam = useBattle.getState().camera
      setCamera(clampCamera(zoomAt(cam, factor, e.clientX - r.left, e.clientY - r.top), r.width, r.height))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setCamera])

  const toCell = (clientX: number, clientY: number): Cell | null => {
    const r = stage.current!.getBoundingClientRect()
    const wx = (clientX - r.left - camera.x) / camera.k
    const wy = (clientY - r.top - camera.y) / camera.k
    const c = { x: Math.floor(wx / S), y: Math.floor(wy / S) }
    return inMap(c) ? c : null
  }

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button === 2) return
    drag.current = { x: e.clientX, y: e.clientY, cx: camera.x, cy: camera.y, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: RPointerEvent) => {
    const d = drag.current
    if (d) {
      const dx = e.clientX - d.x
      const dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) > 4) {
        d.moved = true
        setDragging(true)
      }
      if (d.moved) {
        const r = stage.current!.getBoundingClientRect()
        setCamera(clampCamera({ k: camera.k, x: d.cx + dx, y: d.cy + dy }, r.width, r.height))
        return
      }
    }
    const c = toCell(e.clientX, e.clientY)
    if (c?.x !== hover?.x || c?.y !== hover?.y) setHover(c)
  }

  const onPointerUp = (e: RPointerEvent) => {
    const d = drag.current
    drag.current = null
    setDragging(false)
    if (!d || d.moved) return
    const c = toCell(e.clientX, e.clientY)
    if (!c) return
    if (picked) {
      if (dist(actor.pos, c) <= Math.max(picked.range ?? 0, 1)) {
        setPulse({ cell: c, n: Date.now() })
        if (pick?.kind === 'skill') spend(actor.id, picked as Skill)
        setPick(null)
      }
      return
    }
    const u = units.find((x) => x.pos.x === c.x && x.pos.y === c.y)
    inspect(u && u.id !== inspectId ? u.id : null)
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    if (pick) setPick(null)
    else inspect(null)
  }

  const isAllyTurn = actor.side === 'ally'
  const move = useMemo(
    () => (isAllyTurn ? reachable(actor, units) : { region: new Set<string>(), open: new Set<string>() }),
    [actor, units, isAllyTurn],
  )
  const moveCells = move.open
  const moveOutline = useMemo(() => outline(move.region), [move])

  const range = picked ? Math.max(picked.range ?? 0, 0) : 0
  const area = picked?.area
  const hoverInRange = hover && picked ? dist(actor.pos, hover) <= Math.max(range, 1) : false
  const hoverUnit = hover ? units.find((u) => u.pos.x === hover.x && u.pos.y === hover.y) : undefined
  const caught = useMemo(() => {
    if (!area || !hover || !hoverInRange) return new Set<string>()
    const c = center(hover)
    return new Set(
      units
        .filter((u) => {
          const p = center(u.pos)
          return Math.hypot(p.x - c.x, p.y - c.y) <= area.radius * S + S * 0.35
        })
        .map((u) => u.id),
    )
  }, [area, hover, hoverInRange, units])

  const showPath = !picked && isAllyTurn && hover && moveCells.has(key(hover))
  const a = center(actor.pos)

  return (
    <div
      ref={stage}
      className={`map-stage ${dragging ? 'is-dragging' : ''} ${picked ? 'is-targeting' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onContextMenu={onContextMenu}
      role="application"
      aria-label={`战场地图：${MAP.name}。拖动平移，滚轮缩放。`}
    >
      <div
        className="map-world"
        style={{ width: MAP.width, height: MAP.height, transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.k})` }}
      >
        <img src={MAP.src} width={MAP.width} height={MAP.height} alt="" draggable={false} />
        <svg className="map-overlay" width={MAP.width} height={MAP.height} viewBox={`0 0 ${MAP.width} ${MAP.height}`}>
          <defs>
            <pattern id="grid" width={S} height={S} patternUnits="userSpaceOnUse">
              <path d={`M${S} 0H0V${S}`} fill="none" stroke="#1a0f06" strokeOpacity=".22" strokeWidth="1" />
            </pattern>
            <radialGradient id="aoe">
              <stop offset="0" stopColor="#F3B04A" stopOpacity=".42" />
              <stop offset=".75" stopColor="#C2502E" stopOpacity=".32" />
              <stop offset="1" stopColor="#7A1E12" stopOpacity=".5" />
            </radialGradient>
          </defs>
          <rect width={MAP.width} height={MAP.height} fill="url(#grid)" />

          {!picked && isAllyTurn && (
            <g className="move-range">
              {[...moveCells].map((k) => {
                const [x, y] = k.split(',').map(Number)
                return <rect key={k} x={x * S} y={y * S} width={S} height={S} />
              })}
              <path d={moveOutline} className="move-edge" />
            </g>
          )}

          {showPath && hover && (
            <g className="path">
              <line x1={a.x} y1={a.y} x2={center(hover).x} y2={center(hover).y} />
              <circle cx={center(hover).x} cy={center(hover).y} r="6" />
              <g transform={`translate(${center(hover).x} ${center(hover).y - 22})`}>
                <rect x="-26" y="-12" width="52" height="20" rx="2" />
                <text y="3">{dist(actor.pos, hover) * 5} 尺</text>
              </g>
            </g>
          )}

          {picked && range > 0 && (
            <circle className="range-ring" cx={a.x} cy={a.y} r={(range + 0.5) * S} />
          )}

          {picked && hover && hoverInRange && area && (
            <g className="aoe">
              <circle cx={center(hover).x} cy={center(hover).y} r={area.radius * S} fill="url(#aoe)" />
              <circle cx={center(hover).x} cy={center(hover).y} r={area.radius * S} className="aoe-edge" />
            </g>
          )}

          {hover && (
            <rect
              className={`hover-cell ${picked && !hoverInRange ? 'is-out' : ''}`}
              x={hover.x * S + 1.5}
              y={hover.y * S + 1.5}
              width={S - 3}
              height={S - 3}
            />
          )}

          {pulse && (
            <circle key={pulse.n} className="cast-pulse" cx={center(pulse.cell).x} cy={center(pulse.cell).y} r={S * 0.5} />
          )}

          {units.map((u) => (
            <Token
              key={u.id}
              unit={u}
              active={u.id === actor.id}
              inspected={u.id === inspectId}
              caught={caught.has(u.id)}
              hovered={hoverUnit?.id === u.id}
            />
          ))}

          {picked && hover && !area && hoverUnit && hoverUnit.side === 'enemy' && hoverInRange && (
            <g transform={`translate(${center(hover).x} ${center(hover).y + 40})`} className="hit-chip">
              <rect x="-34" y="-12" width="68" height="22" rx="2" />
              <text y="4">命中 {'dice' in picked ? hitChance(picked.dice, hoverUnit.ac) : 100}%</text>
            </g>
          )}
          {picked && hover && !hoverInRange && (
            <g transform={`translate(${center(hover).x} ${center(hover).y - 36})`} className="hit-chip is-out">
              <rect x="-34" y="-12" width="68" height="22" rx="2" />
              <text y="4">超出射程</text>
            </g>
          )}
          {area && caught.size > 0 && hover && (
            <g transform={`translate(${center(hover).x} ${center(hover).y - area.radius * S - 18})`} className="hit-chip">
              <rect x="-40" y="-12" width="80" height="22" rx="2" />
              <text y="4">波及 {caught.size} 个单位</text>
            </g>
          )}
        </svg>
      </div>
      <div className="map-vignette" />
    </div>
  )
}

function Token({ unit, active, inspected, caught, hovered }: { unit: Unit; active: boolean; inspected: boolean; caught: boolean; hovered: boolean }) {
  const c = center(unit.pos)
  const R = 25
  const hp = unit.hp / unit.maxHp
  const circ = 2 * Math.PI * R
  const showName = active || hovered || inspected
  return (
    <g transform={`translate(${c.x} ${c.y})`} className={`token side-${unit.side} ${active ? 'is-active' : ''} ${caught ? 'is-caught' : ''}`}>
      <ellipse cx="0" cy="20" rx="20" ry="6" fill="#000" opacity=".45" />
      {active && <circle r="31" className="token-halo" />}
      {inspected && <circle r="30" className="token-inspect" />}
      <svg x={-22} y={-22} width={44} height={44} viewBox="0 0 48 48" overflow="visible">
        <Medallion unit={unit} size={48} />
      </svg>
      <circle r={R} className="hp-track" />
      <circle
        r={R}
        className={`hp-arc ${hp <= 0.25 ? 'is-low' : ''}`}
        strokeDasharray={`${circ * hp} ${circ}`}
        transform="rotate(-90)"
      />
      {showName && (
        <g transform="translate(0 -40)" className="token-name">
          <rect x={-(label(unit).length * 7 + 12)} y="-11" width={label(unit).length * 14 + 24} height="20" rx="2" />
          <text y="4">{label(unit)}</text>
        </g>
      )}
    </g>
  )
}
