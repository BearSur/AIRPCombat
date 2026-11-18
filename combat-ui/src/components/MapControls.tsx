import { useRef, type PointerEvent } from 'react'
import { MAP } from '../data'
import { Icon } from '../icons'
import { clampZoom, useBattle } from '../store'
import { zoomAt } from './BattleMap'

const MW = 116
const scale = MW / MAP.width
const MH = MAP.height * scale

export function MapControls() {
  const camera = useBattle((s) => s.camera)
  const viewport = useBattle((s) => s.viewport)
  const units = useBattle((s) => s.units)
  const actorId = useBattle((s) => s.order[s.turn])
  const setCamera = useBattle((s) => s.setCamera)
  const focusUnit = useBattle((s) => s.focusUnit)
  const dragging = useRef(false)

  const zoom = (f: number) => setCamera(zoomAt(camera, f, viewport.w / 2, viewport.h / 2))
  const fit = () => {
    const k = clampZoom(Math.min(viewport.w / MAP.width, viewport.h / MAP.height) * 0.92)
    setCamera({ k, x: (viewport.w - MAP.width * k) / 2, y: (viewport.h - MAP.height * k) / 2 })
  }

  const jump = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const wx = (e.clientX - r.left) / scale
    const wy = (e.clientY - r.top) / scale
    setCamera({ k: camera.k, x: viewport.w / 2 - wx * camera.k, y: viewport.h / 2 - wy * camera.k })
  }

  const vx = (-camera.x / camera.k) * scale
  const vy = (-camera.y / camera.k) * scale
  const vw = (viewport.w / camera.k) * scale
  const vh = (viewport.h / camera.k) * scale

  return (
    <div className="map-controls">
      <div className="zoom frame frame-light" role="group" aria-label="缩放">
        <button type="button" className="icon-btn" onClick={() => zoom(1.25)} aria-label="放大">
          <Icon name="plus" size={16} />
        </button>
        <output className="zoom-level">{Math.round(camera.k * 100)}</output>
        <button type="button" className="icon-btn" onClick={() => zoom(0.8)} aria-label="缩小">
          <Icon name="minus" size={16} />
        </button>
        <span className="zoom-groove" />
        <button type="button" className="icon-btn" onClick={fit} aria-label="显示整张地图" title="显示整张地图">
          <Icon name="fit" size={16} />
        </button>
        <button type="button" className="icon-btn" onClick={() => focusUnit(actorId)} aria-label="定位当前角色（F）" title="定位当前角色（F）">
          <Icon name="target" size={16} />
        </button>
      </div>
      <div className="minimap frame frame-light">
        <svg
          width={MW}
          height={MH}
          viewBox={`0 0 ${MW} ${MH}`}
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            jump(e)
          }}
          onPointerMove={(e) => dragging.current && jump(e)}
          onPointerUp={() => (dragging.current = false)}
          aria-label="小地图，点击跳转"
          role="img"
        >
          <image href={MAP.src} width={MW} height={MH} />
          <rect width={MW} height={MH} fill="#1b120b" opacity=".25" />
          {units.map((u) => (
            <circle
              key={u.id}
              cx={(u.pos.x + 0.5) * MAP.cell * scale}
              cy={(u.pos.y + 0.5) * MAP.cell * scale}
              r={u.id === actorId ? 3.6 : 2.6}
              className={`mini-dot side-${u.side} ${u.id === actorId ? 'is-active' : ''}`}
            />
          ))}
          <rect x={vx} y={vy} width={vw} height={vh} className="mini-view" />
        </svg>
      </div>
    </div>
  )
}
