import type { SVGProps } from 'react'

const PATHS = {
  flame: 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.5 1 2.5 2 3 0-3 .5-5.5.5-8z',
  feather: 'M19 5c-6 0-11 5-12 13l-2 2M7 18c4 0 9-3 11-8M9.5 13.5H15',
  darts: 'M4 7h11M12 4l3 3-3 3M4 12h14M15 9l3 3-3 3M4 17h11M12 14l3 3-3 3',
  shield: 'M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z',
  mist: 'M4 9h10a3 3 0 1 0-3-3M3 13h15M5 17h9a3 3 0 1 1-3 3',
  bolt: 'M13 2L5 14h6l-1 8 8-12h-6z',
  burst: 'M12 2l1.8 5.6L19 5l-2.6 5.2L22 12l-5.6 1.8L19 19l-5.2-2.6L12 22l-1.8-5.6L5 19l2.6-5.2L2 12l5.6-1.8L5 5l5.2 2.6z',
  hourglass: 'M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9',
  potion: 'M10 3h4M10.5 3v5L6.5 14a5 5 0 0 0 4.2 7.5h2.6A5 5 0 0 0 17.5 14l-4-6V3M7.5 14.5h9',
  flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3M8 15h8',
  smoke: 'M6 17a4 4 0 0 1 .5-8A5.5 5.5 0 0 1 17 8.5a4 4 0 0 1 1 8.5H6zM8 21h9',
  scroll: 'M7 4h11a2 2 0 0 1 0 4h-1v10a3 3 0 0 1-3 3H6a2 2 0 0 1 0-4h1zM10 9h4M10 13h4',
  drop: 'M12 3c3 4.5 6 8 6 11a6 6 0 0 1-12 0c0-3 3-6.5 6-11z',
  star: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.3 6L12 16.4l-5.4 3 1.3-6-4.5-4.1 6-.7z',
  leaf: 'M5 19C5 10 10 5 19 5c0 9-5 14-14 14zM5 19l9-9',
  staff: 'M6 21L15.5 8.5M14 4a3 3 0 1 0 4.2 4.2A3 3 0 0 0 14 4z',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v8c0 4-3 7-6 7-2.5 0-4-1-5.5-3L4 15a1.5 1.5 0 0 1 2.4-1.8L8 15',
  helm: 'M5 14a7 7 0 0 1 14 0v6h-5v-5h-4v5H5zM12 7V3',
  cloak: 'M9 3h6l1 3 3 15H5L8 6zM12 6v15M8 6h8',
  amulet: 'M6 3c0 6 3 9 6 9s6-3 6-9M12 12l3 4-3 5-3-5z',
  ring: 'M12 9a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM9 3h6l-3 6z',
  boots: 'M8 3h5v10l6 3v4H6v-4l2-3zM6 17h13',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1',
  heart: 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z',
  sword: 'M19 3h2v2L10 16l-2-2zM6.5 12.5l5 5M8.5 15.5L4 20',
  armor: 'M8 3l4 2 4-2 4 3-2 4v10H6V10L4 6zM12 5v15M6 13h12',
  bow: 'M5 4c9 0 15 6 15 15M5 4l15 15M5 19L19 5M19 5h-4.5M19 5v4.5M5 19h2.5M5 19v-2.5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  hammer: 'M11 11l9 9M3 7l4-4 7 7-4 4z',
  skull: 'M12 3a8 8 0 0 0-8 8c0 3 1.5 4.5 3 5.5V20h10v-3.5c1.5-1 3-2.5 3-5.5a8 8 0 0 0-8-8zM9 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM15 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM10.5 20v-2M13.5 20v-2',
  arrow: 'M4 20L19 5M19 5h-6M19 5v6M4 20h4M4 20v-4',
  paw: 'M12 12.5c-3 0-5 3-5 5.2 0 1.9 2 2.3 5 1.3 3 1 5 .6 5-1.3 0-2.2-2-5.2-5-5.2zM6 8.2a1.8 2.2 0 1 0 0 4.4 1.8 2.2 0 0 0 0-4.4zM9.6 4.3a1.8 2.2 0 1 0 0 4.4 1.8 2.2 0 0 0 0-4.4zM14.4 4.3a1.8 2.2 0 1 0 0 4.4 1.8 2.2 0 0 0 0-4.4zM18 8.2a1.8 2.2 0 1 0 0 4.4 1.8 2.2 0 0 0 0-4.4z',
  axe: 'M5 21l9.5-12.5M12.5 3C17 3 21 6.5 21 11c-3-.5-5.5-2-7.5-4.5M14.5 8.5l-2-2',
  chain: 'M10 14l4-4M8.5 11.5l-2 2a3 3 0 0 0 4.2 4.2l2-2M15.5 12.5l2-2a3 3 0 0 0-4.2-4.2l-2 2',
  dice: 'M12 2l9 5v10l-9 5-9-5V7zM12 2L6 14h12zM6 14l6 8 6-8M3 7l3 7M21 7l-3 7',
  foot: 'M8 3.5c2 0 3 2 3 5s-1 5-3 5-3-2-3-5 1-5 3-5zM8 15.5v4M16 9.5c2 0 3 2 3 5s-1 5-3 5-3-2-3-5 1-5 3-5z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  close: 'M6 6l12 12M18 6L6 18',
  target: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 1v4M12 19v4M1 12h4M19 12h4',
  hide: 'M6 9l6 6 6-6',
} as const

export type IconName = keyof typeof PATHS

const FILLED: Partial<Record<IconName, true>> = { paw: true }

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  const filled = FILLED[name]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
