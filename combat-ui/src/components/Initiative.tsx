import { Fragment } from 'react'
import { label } from '../data'
import { useBattle } from '../store'
import { Medallion } from './Medallion'

const SEAL_RADII = [28.6, 27.3, 29.4, 28.1, 26.9, 28.9, 27.6, 29.9, 28.3, 27.1, 28.7, 30.6, 28.2, 27.4, 29.1, 27.8]

/** 火漆的不规则外缘：沿圆周取若干半径不等的点，用二次曲线穿过相邻点的中点闭合。 */
const SEAL_EDGE = (() => {
  const pts = SEAL_RADII.map((r, i) => {
    const a = (i / SEAL_RADII.length) * Math.PI * 2
    return [32 + r * Math.cos(a), 32 + r * Math.sin(a)]
  })
  const mid = (a: number[], b: number[]) => `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`
  const n = pts.length
  let d = `M${mid(pts[n - 1], pts[0])}`
  pts.forEach((p, i) => {
    d += `Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${mid(p, pts[(i + 1) % n])}`
  })
  return `${d}Z`
})()

function WaxSeal({ round }: { round: number }) {
  return (
    <svg viewBox="0 0 64 64" width="62" height="62" aria-hidden="true">
      <defs>
        <linearGradient id="seal-wax" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#C04A36" />
          <stop offset=".55" stopColor="#952A1E" />
          <stop offset="1" stopColor="#661810" />
        </linearGradient>
        <linearGradient id="seal-face" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5A150E" />
          <stop offset="1" stopColor="#A23626" />
        </linearGradient>
        <linearGradient id="seal-lip" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3E0D08" />
          <stop offset=".5" stopColor="#7A2217" />
          <stop offset="1" stopColor="#D97A62" />
        </linearGradient>
      </defs>
      <path d={SEAL_EDGE} fill="#260704" transform="translate(0 1.8)" />
      <path d={SEAL_EDGE} fill="url(#seal-wax)" />
      <circle cx="32" cy="32" r="19.5" fill="url(#seal-face)" />
      <circle cx="32" cy="32" r="19.5" fill="none" stroke="url(#seal-lip)" strokeWidth="2.2" />
      <circle cx="32" cy="32" r="15.6" fill="none" stroke="#3E0D08" strokeOpacity=".55" strokeWidth=".8" />
      <g className="seal-text" textAnchor="middle">
        <text x="32" y="35.4" className="seal-num" fill="#2A0805">
          {round}
        </text>
        <text x="32" y="34.4" className="seal-num" fill="#F2D6C4">
          {round}
        </text>
        <text x="32" y="45" className="seal-word" fill="#E7B8A4">
          轮
        </text>
      </g>
    </svg>
  )
}

export function Initiative() {
  const order = useBattle((s) => s.order)
  const turn = useBattle((s) => s.turn)
  const round = useBattle((s) => s.round)
  const units = useBattle((s) => s.units)
  const inspectId = useBattle((s) => s.inspectId)
  const inspect = useBattle((s) => s.inspect)
  const focusUnit = useBattle((s) => s.focusUnit)

  const seq = order.map((_, i) => (turn + i) % order.length)

  return (
    <nav className="procession" aria-label="行动顺序">
      <div className="round-seal" role="img" aria-label={`第 ${round} 轮`}>
        <WaxSeal round={round} />
      </div>
      <ol className="beads">
        {seq.map((idx, i) => {
          const u = units.find((x) => x.id === order[idx])!
          const current = i === 0
          const hp = u.hp / u.maxHp
          return (
            <Fragment key={u.id}>
              {i > 0 && idx === 0 && (
                <li className="round-break" aria-label={`第 ${round + 1} 轮开始`}>
                  <span>{round + 1}</span>
                </li>
              )}
              <li className={`bead side-${u.side} ${current ? 'is-current' : ''} ${u.id === inspectId ? 'is-inspected' : ''}`}>
                <button
                  type="button"
                  onClick={() => {
                    focusUnit(u.id)
                    if (!current) inspect(u.id === inspectId ? null : u.id)
                  }}
                  aria-label={`${label(u)}，先攻 ${u.initiative}${current ? '，正在行动' : ''}`}
                >
                  <span className="cord" />
                  <Medallion unit={u} size={current ? 64 : 42} />
                  <span className="bead-hp" aria-hidden="true">
                    <i style={{ width: `${hp * 100}%` }} className={hp <= 0.25 ? 'is-low' : ''} />
                  </span>
                  {current ? (
                    <span className="bead-name frame-tag">{label(u)}</span>
                  ) : (
                    <span className="bead-tip frame-tag">
                      {label(u)}
                      <em>先攻 {u.initiative}</em>
                    </span>
                  )}
                </button>
              </li>
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
