import type { Spend, Unit } from '../data'

type Kind = 'hp' | 'mp' | 'sp'

const NAME: Record<Kind, string> = { hp: '生命', mp: '魔力', sp: '精力' }

/** 生命、魔力、精力三条同构的资源条，纵向排列；没有某项资源的单位不显示对应条。 */
export function Vitals({ unit, pending, compact = false }: { unit: Unit; pending?: Spend | null; compact?: boolean }) {
  return (
    <span className={`vitals ${compact ? 'is-compact' : ''}`}>
      <Vital kind="hp" value={unit.hp} max={unit.maxHp} temp={unit.tempHp} compact={compact} />
      {unit.maxMp > 0 && <Vital kind="mp" value={unit.mp} max={unit.maxMp} cost={pending?.mp} compact={compact} />}
      {unit.maxSp > 0 && <Vital kind="sp" value={unit.sp} max={unit.maxSp} cost={pending?.sp} compact={compact} />}
    </span>
  )
}

function Vital(props: { kind: Kind; value: number; max: number; temp?: number; cost?: number; compact: boolean }) {
  const { kind, value, max, temp = 0, cost = 0, compact } = props
  const short = cost > value
  const kept = short ? value : value - cost
  const total = Math.max(max, value + temp)
  const pct = (n: number) => `${(n / total) * 100}%`
  const low = kind === 'hp' && value / max <= 0.25
  return (
    <span className={`vital vital-${kind} ${low ? 'is-low' : ''} ${short ? 'is-short' : ''}`}>
      {!compact && <span className="vital-name">{NAME[kind]}</span>}
      <span className="vital-track" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={NAME[kind]}>
        <span className="vital-fill" style={{ width: pct(kept) }} />
        {temp > 0 && <span className="vital-temp" style={{ left: pct(value), width: pct(temp) }} />}
        {cost > 0 && !short && <span className="vital-cost" style={{ left: pct(kept), width: pct(cost) }} />}
      </span>
      <span className="vital-num">
        {cost > 0 && <span className="vital-cost-num">−{cost}</span>}
        <b>{kept}</b>/{max}
        {temp > 0 && <span className="vital-plus">+{temp}</span>}
      </span>
    </span>
  )
}
