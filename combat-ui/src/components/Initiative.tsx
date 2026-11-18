import { Fragment } from 'react'
import { label } from '../data'
import { useBattle } from '../store'
import { Medallion } from './Medallion'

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
      <div className="round-seal" aria-label={`第 ${round} 轮`}>
        <span className="round-num">{round}</span>
        <span className="round-word">轮</span>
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
                    <span className="bead-name">{label(u)}</span>
                  ) : (
                    <span className="bead-tip">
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
