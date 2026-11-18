import { ABILITY_NAMES, label, mod } from '../data'
import { Icon } from '../icons'
import { useBattle, useInspected } from '../store'
import { Medallion } from './Medallion'
import { Vitals } from './Vitals'

/** 点击地图或先攻条上的其他单位时出现的检视卡。 */
export function InspectCard() {
  const unit = useInspected()
  const inspect = useBattle((s) => s.inspect)
  if (!unit) return null
  return (
    <section className="inspect" aria-label={`检视：${label(unit)}`}>
      <div className={`frame frame-light frame-stitched side-${unit.side}`}>
        <header className="inspect-head">
          <Medallion unit={unit} size={52} />
          <div>
            <h3>
              {label(unit)}
              {unit.epithet.length > 1 && <small>{unit.epithet}</small>}
            </h3>
            <p>
              {unit.title}，{unit.level} 级
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={() => inspect(null)} aria-label="关闭检视">
            <Icon name="close" size={16} />
          </button>
        </header>
        <Vitals unit={unit} compact />
        <dl className="inspect-stats">
          <div>
            <dt>护甲</dt>
            <dd>{unit.ac}</dd>
          </div>
          <div>
            <dt>速度</dt>
            <dd>{unit.speed}</dd>
          </div>
          <div>
            <dt>先攻</dt>
            <dd>{unit.initiative}</dd>
          </div>
        </dl>
        <ul className="inspect-abilities">
          {unit.abilities.map((v, i) => (
            <li key={ABILITY_NAMES[i]}>
              <span>{ABILITY_NAMES[i][0]}</span>
              <b>{mod(v)}</b>
            </li>
          ))}
        </ul>
        {unit.conditions.length > 0 && (
          <ul className="inspect-conds">
            {unit.conditions.map((c) => (
              <li key={c.id} className={`is-${c.kind}`}>
                <Icon name={c.icon} size={14} />
                <span>{c.name}</span>
                {c.rounds !== undefined && <em>{c.rounds} 轮</em>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
