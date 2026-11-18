import type { Unit } from '../data'

export function HpBar({ unit, tall = false }: { unit: Unit; tall?: boolean }) {
  const total = Math.max(unit.maxHp, unit.hp + unit.tempHp)
  const hp = (unit.hp / total) * 100
  const temp = (unit.tempHp / total) * 100
  const low = unit.hp / unit.maxHp <= 0.25
  return (
    <span className={`hpbar ${tall ? 'is-tall' : ''} ${low ? 'is-low' : ''}`}>
      <span className="hpbar-track" role="meter" aria-valuemin={0} aria-valuemax={unit.maxHp} aria-valuenow={unit.hp} aria-label="生命值">
        <span className="hpbar-fill" style={{ width: `${hp}%` }} />
        {temp > 0 && <span className="hpbar-temp" style={{ left: `${hp}%`, width: `${temp}%` }} />}
      </span>
      <span className="hpbar-text">
        <b>{unit.hp}</b>/{unit.maxHp}
        {unit.tempHp > 0 && <span className="hpbar-plus">+{unit.tempHp}</span>}
      </span>
    </span>
  )
}
