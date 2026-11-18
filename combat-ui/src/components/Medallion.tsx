import { useId } from 'react'
import type { Unit } from '../data'
import { Icon } from '../icons'

const RIM = { ally: '#6FA597', enemy: '#B4402F' }

/** 圆形纹章：底色为角色纹章色，外圈颜色区分敌我。 */
export function Medallion({ unit, size = 44, dim = false }: { unit: Unit; size?: number; dim?: boolean }) {
  const id = useId()
  const rim = RIM[unit.side]
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className="medallion" aria-hidden="true" style={{ opacity: dim ? 0.55 : 1 }}>
      <defs>
        <radialGradient id={`${id}f`} cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity=".28" />
          <stop offset="1" stopColor="#000" stopOpacity=".6" />
        </radialGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#D8B272" />
          <stop offset=".5" stopColor="#8A6431" />
          <stop offset="1" stopColor="#4A3418" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="23" fill={`url(#${id}b)`} />
      <circle cx="24" cy="24" r="21" fill={rim} />
      <circle cx="24" cy="24" r="19" fill={`url(#${id}b)`} />
      <circle cx="24" cy="24" r="17.6" fill={unit.tincture} />
      <circle cx="24" cy="24" r="17.6" fill={`url(#${id}f)`} />
      <g transform="translate(12 12)" color="#EBDDBB">
        <Icon name={unit.sigil} size={24} />
      </g>
    </svg>
  )
}

/** 盾形纹章，用于当前行动者的大肖像。 */
export function Escutcheon({ unit, size = 96 }: { unit: Unit; size?: number }) {
  const id = useId()
  const rim = RIM[unit.side]
  const shield = 'M6 6h68v38c0 22-16 36-34 44C22 80 6 66 6 44z'
  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 80 92" className="escutcheon" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E2BE7E" />
          <stop offset=".45" stopColor="#8A6431" />
          <stop offset="1" stopColor="#3E2B14" />
        </linearGradient>
        <radialGradient id={`${id}f`} cx="45%" cy="30%" r="80%">
          <stop offset="0" stopColor="#fff" stopOpacity=".22" />
          <stop offset="1" stopColor="#000" stopOpacity=".55" />
        </radialGradient>
        <clipPath id={`${id}c`}>
          <path d={shield} />
        </clipPath>
      </defs>
      <path d={shield} fill={`url(#${id}b)`} transform="translate(40 46) scale(1.08) translate(-40 -46)" />
      <path d={shield} fill={rim} transform="translate(40 46) scale(1.02) translate(-40 -46)" />
      <path d={shield} fill={unit.tincture} />
      <g clipPath={`url(#${id}c)`}>
        <path d="M6 6L74 74M74 6L6 74" stroke="#000" strokeOpacity=".18" strokeWidth="10" />
        <rect x="0" y="0" width="80" height="92" fill={`url(#${id}f)`} />
      </g>
      <g transform="translate(20 22) scale(1.7)" color="#EFE2C2">
        <Icon name={unit.sigil} size={24} strokeWidth={1.3} />
      </g>
    </svg>
  )
}
