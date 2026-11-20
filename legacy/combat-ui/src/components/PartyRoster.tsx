import { label } from '../data'
import { Icon } from '../icons'
import { useBattle } from '../store'
import { Medallion } from './Medallion'
import { Vitals } from './Vitals'

export function PartyRoster() {
  const units = useBattle((s) => s.units)
  const actorId = useBattle((s) => s.order[s.turn])
  const inspectId = useBattle((s) => s.inspectId)
  const inspect = useBattle((s) => s.inspect)
  const focusUnit = useBattle((s) => s.focusUnit)
  const open = useBattle((s) => s.rosterOpen)
  const toggle = useBattle((s) => s.toggleRoster)
  const party = units.filter((u) => u.side === 'ally')

  return (
    <aside className={`roster ${open ? '' : 'is-folded'}`} aria-label="队伍">
      <div className="frame frame-light frame-stitched">
        <header className="roster-head">
          <h2>队伍</h2>
          <button type="button" className="icon-btn" onClick={toggle} aria-expanded={open} aria-label={open ? '收起队伍栏' : '展开队伍栏'}>
            <Icon name="hide" size={16} style={{ transform: open ? 'rotate(90deg)' : 'rotate(-90deg)' }} />
          </button>
        </header>
        <ul>
          {party.map((u) => {
            const active = u.id === actorId
            return (
              <li key={u.id}>
                <button
                  type="button"
                  className={`member ${active ? 'is-active' : ''} ${u.id === inspectId ? 'is-inspected' : ''}`}
                  onClick={() => {
                    focusUnit(u.id)
                    if (!active) inspect(u.id === inspectId ? null : u.id)
                  }}
                  aria-label={`${label(u)}，生命 ${u.hp}/${u.maxHp}，魔力 ${u.mp}/${u.maxMp}，精力 ${u.sp}/${u.maxSp}${active ? '，正在行动' : ''}`}
                >
                  <Medallion unit={u} size={44} />
                  <span className="member-body">
                    <span className="member-line">
                      <span className="member-name">{u.name}</span>
                      <span className="member-ac" title="护甲等级">
                        <Icon name="shield" size={13} />
                        {u.ac}
                      </span>
                    </span>
                    <Vitals unit={u} compact />
                    <span className="member-conds">
                      {u.conditions.map((c) => (
                        <span key={c.id} className={`cond-pip is-${c.kind}`} title={c.name}>
                          <Icon name={c.icon} size={12} />
                        </span>
                      ))}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </aside>
  )
}
