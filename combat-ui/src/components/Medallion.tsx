import { useId } from 'react'
import type { Unit } from '../data'
import { Icon } from '../icons'
import { PIGMENT_URL } from '../textures'

const RIM = { ally: '#6A9488', enemy: '#A5432F' }

/** 金属圈的硬边条状反光：上半亮，过中线骤暗。 */
function MetalStops() {
  return (
    <>
      <stop offset="0" stopColor="#EFD9A4" />
      <stop offset=".38" stopColor="#B08643" />
      <stop offset=".44" stopColor="#6C4B22" />
      <stop offset=".8" stopColor="#4F3619" />
      <stop offset="1" stopColor="#8A6431" />
    </>
  )
}

/** 底色嵌在金属圈里，上沿有金属圈投下的阴影。 */
function RimShadow({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#000" stopOpacity=".5" />
      <stop offset=".3" stopColor="#000" stopOpacity="0" />
      <stop offset=".85" stopColor="#000" stopOpacity="0" />
      <stop offset="1" stopColor="#000" stopOpacity=".25" />
    </linearGradient>
  )
}

/** 边缘磨暗：以中心为圆心，只压暗外沿，不做偏心高光。 */
function EdgeWear({ id }: { id: string }) {
  return (
    <radialGradient id={id} cx="50%" cy="50%" r="50%">
      <stop offset=".62" stopColor="#1A0F08" stopOpacity="0" />
      <stop offset="1" stopColor="#1A0F08" stopOpacity=".55" />
    </radialGradient>
  )
}

/** 颜料纹理，裁到给定形状内。seed 让每枚纹章取到纹理的不同位置，纹理始终盖满 box。 */
function Pigment({ clip, box, seed, opacity }: { clip: string; box: number; seed: number; opacity: number }) {
  const size = box * 2.5
  const room = size - box
  return (
    <g clipPath={`url(#${clip})`} opacity={opacity}>
      <image href={PIGMENT_URL} x={-(seed % room)} y={-((seed * 7) % room)} width={size} height={size} preserveAspectRatio="none" />
    </g>
  )
}

const seedOf = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7)

/** 圆形纹章：底色为角色纹章色，外圈颜色区分敌我。 */
export function Medallion({ unit, size = 44, dim = false }: { unit: Unit; size?: number; dim?: boolean }) {
  const id = useId()
  const rim = RIM[unit.side]
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className="medallion" aria-hidden="true" style={{ opacity: dim ? 0.55 : 1 }}>
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <MetalStops />
        </linearGradient>
        <linearGradient id={`${id}i`} x1="0" y1="1" x2="0" y2="0">
          <MetalStops />
        </linearGradient>
        <RimShadow id={`${id}s`} />
        <EdgeWear id={`${id}w`} />
        <clipPath id={`${id}c`}>
          <circle cx="24" cy="24" r="17.4" />
        </clipPath>
        <clipPath id={`${id}r`}>
          <circle cx="24" cy="24" r="20.4" />
        </clipPath>
      </defs>
      <circle cx="24" cy="24" r="23.4" fill="#120C07" />
      <circle cx="24" cy="24" r="22.6" fill={`url(#${id}b)`} />
      <circle cx="24" cy="24" r="20.4" fill={rim} stroke="#120C07" strokeWidth=".8" />
      <Pigment clip={`${id}r`} box={48} seed={seedOf(unit.id) + 41} opacity={0.8} />
      <circle cx="24" cy="24" r="18.8" fill={`url(#${id}i)`} />
      <circle cx="24" cy="24" r="17.4" fill={unit.tincture} />
      <Pigment clip={`${id}c`} box={48} seed={seedOf(unit.id)} opacity={1} />
      <circle cx="24" cy="24" r="17.4" fill={`url(#${id}w)`} />
      <circle cx="24" cy="24" r="17.4" fill={`url(#${id}s)`} />
      <g transform="translate(12 12)" color="#E4D4AE">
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
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <MetalStops />
        </linearGradient>
        <RimShadow id={`${id}s`} />
        <EdgeWear id={`${id}w`} />
        <clipPath id={`${id}c`}>
          <path d={shield} />
        </clipPath>
      </defs>
      <path d={shield} fill="#120C07" transform="translate(40 46) scale(1.12) translate(-40 -46)" />
      <path d={shield} fill={`url(#${id}b)`} transform="translate(40 46) scale(1.09) translate(-40 -46)" />
      <path d={shield} fill={rim} stroke="#120C07" strokeWidth="1" transform="translate(40 46) scale(1.03) translate(-40 -46)" />
      <path d={shield} fill={unit.tincture} />
      <Pigment clip={`${id}c`} box={92} seed={seedOf(unit.id)} opacity={1} />
      <g clipPath={`url(#${id}c)`}>
        <path d="M6 6L74 74M74 6L6 74" stroke="#000" strokeOpacity=".16" strokeWidth="10" />
        <rect x="0" y="0" width="80" height="92" fill={`url(#${id}w)`} />
        <rect x="0" y="0" width="80" height="92" fill={`url(#${id}s)`} />
      </g>
      <g transform="translate(20 22) scale(1.7)" color="#E8D9B5">
        <Icon name={unit.sigil} size={24} strokeWidth={1.3} />
      </g>
    </svg>
  )
}
