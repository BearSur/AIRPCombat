import type { CSSProperties, ReactNode } from 'react'

/** 游戏界面使用的线条图标。 */
const glyphs = {
  swords: <><path d="m4 3 3 1 12 13-2 2L4 7 4 3Zm16 0-3 1-5 5M9 12l-5 5 2 2 5-5M13 19l6-6M5 13l6 6M3 21l4-4m10 0 4 4" /></>,
  shield: <path d="M12 3 4 6v5c0 4.4 3 8 8 10 5-2 8-5.6 8-10V6l-8-3Zm0 4v10m-4-5h8" />,
  drop: <path fill="currentColor" d="M12 2c2.4 4.4 7 8.5 7 13a7 7 0 0 1-14 0c0-4.5 4.6-8.6 7-13Z" />,
  heart: <path fill="currentColor" d="M12 21 3.9 13a5.8 5.8 0 0 1 8.1-8.2 5.8 5.8 0 0 1 8.1 8.2L12 21Z" />,
  bolt: <path fill="currentColor" d="M13 2 5 14h6l-1 8 9-12h-6l1-8Z" />,
  crest: <><path d="M12 2v19m-5-9V5L4 8m13 4V5l3 3M3 14c0 3 4 4 6 2l3 5 3-5c2 2 6 1 6-2" /><path fill="currentColor" d="m12 2 2 4h-4z" /></>,
  sword: <><path d="m5 20 5-5m-4-4 7 7m-5-5L18 3h3v3L11 16" /><path d="m13 11 6-6" /></>,
  bow: <><path d="M4 3c10 0 15 5 16 16L4 3Zm0 0 1 8 7 7 8 1M8 16l9-9" /><path d="M13 7h4v4" /></>,
  plus: <path d="M12 4v16M4 12h16" />,
  diamond: <><path d="m12 3 9 9-9 9-9-9 9-9Z" /><path d="m12 8 4 4-4 4-4-4 4-4Z" /></>,
  left: <path d="m15 5-7 7 7 7" />,
  right: <path d="m9 5 7 7-7 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  grid: <path fill="currentColor" d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z" />,
  bag: <path d="M9 8V5a3 3 0 0 1 6 0v3m-6 0H5L3 21h18L19 8h-4M9 8h6m-6 5h6" />,
  armor: <path d="m8 3-6 5 3 5 2-1v9h10v-9l2 1 3-5-6-5c0 3-2 5-4 5S8 6 8 3Z" />,
  hourglass: <path d="M6 3h12M6 21h12M7 3v4c0 2 2 4 5 5-3 1-5 3-5 5v4m10-18v4c0 2-2 4-5 5 3 1 5 3 5 5v4" />,
  sparkle: <path fill="currentColor" d="m12 1 1.6 8.1L20 4l-5.1 6.4L23 12l-8.1 1.6L20 20l-6.4-5.1L12 23l-1.6-8.1L4 20l5.1-6.4L1 12l8.1-1.6L4 4l6.4 5.1L12 1Z" />,
  person: <><circle cx="12" cy="5" r="2" /><path d="m4 9 8 2 8-2m-8 2v4m-5 6 5-6 5 6" /></>,
} satisfies Record<string, ReactNode>

/** 可用于控制按钮的图标名称。 */
export type Glyph = keyof typeof glyphs

/** 绘制可随文字颜色变化的装饰图标。 */
export function Icon({ name }: { /** 线条图标名称。 */ name: Glyph }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{glyphs[name]}</svg>
}

/** 绘制可复用的黄铜饰纹。 */
export function BrassSymbols() {
  return (
    <svg className="brass-symbols" aria-hidden="true">
      <defs>
        <linearGradient id="brass-edge" x2=".2" y2="1">
          <stop stopColor="#fff3b3" />
          <stop offset=".22" stopColor="#cf9545" />
          <stop offset=".48" stopColor="#653710" />
          <stop offset=".72" stopColor="#bd802c" />
          <stop offset="1" stopColor="#4a280e" />
        </linearGradient>
        <symbol id="filigree" viewBox="0 0 120 96">
          <path fill="#120b06" stroke="url(#brass-edge)" strokeWidth="1.8" d="M2 8Q15 21 33 10T70 7q8 3 18 1l13-6 16 13-5 77q-20-3-26-21-4-15-17-19-10-4-12-13Q51 23 30 23 7 22 2 8Z" />
          <g fill="none" stroke="url(#brass-edge)" strokeWidth="1.45">
            <path d="M7 12q13 7 28 4t26-3q16 0 28 14t19 48M28 19q22-1 36 14c9 9 5 17 15 18 8 0 10-9 5-12-5-4-8 2-5 4M53 18c8-7 23-3 23 3s-10 5-10 1m22 36q16 2 16 16m-5-63q-13 6-7 12t14 1" />
            <path d="M59 31q-3-13-17-17 12 0 19 4m1 18q1 12 11 13-2-6-5-8m20 15q12 2 15 14-7-7-13-9m9-28q12 7 6 17l-4-8" fill="#3d240d" />
          </g>
          <path fill="#c89752" d="m48 9 5 4-5 4-5-4ZM91 25l4 4-4 4-4-4Z" />
        </symbol>
        <symbol id="corner" viewBox="0 0 72 72">
          <path d="M1 66V17L17 1h49Q52 5 47 12c-6 8-14 9-19 6-6-5 2-12 7-7-15-1-19 7-17 17 3 5 2 13-6 19-7 5-11 19-11 19Z" fill="#180e06" stroke="url(#brass-edge)" strokeWidth="2" />
          <path d="M5 48V20L20 5h28M7 44q11-5 7-15t5-12m0 5-4-3 3-4 4 3Z" fill="none" stroke="#ac7130" strokeWidth="1.25" />
        </symbol>
      </defs>
    </svg>
  )
}

/** 在框体边缘放置镜像饰片。 */
export function Ornament({ shape, className }: {
  /** 使用的饰片轮廓。 */
  shape: 'filigree' | 'corner'
  /** 定位和镜像样式。 */
  className: string
}) {
  return <svg className={className} aria-hidden="true"><use href={`#${shape}`} /></svg>
}

/** 用图集渲染头像，空位显示未识别的单位。 */
export function Portrait({ index }: { /** 从零开始的图集索引。 */ index: number | null }) {
  if (index === null) {
    return <span className="portrait portrait--unknown" aria-hidden="true"><Icon name="crest" /></span>
  }
  const position = {
    '--portrait-x': `${(index % 4) * 100 / 3}%`,
    '--portrait-y': `${Math.floor(index / 4) * 100}%`,
  } as CSSProperties
  return <span className="portrait" style={position} aria-hidden="true" />
}
