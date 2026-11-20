import { useEffect } from 'react'
import { BattleMap, zoomAt } from './components/BattleMap'
import { CommandDeck } from './components/CommandDeck'
import { Initiative } from './components/Initiative'
import { InspectCard } from './components/InspectCard'
import { MapControls } from './components/MapControls'
import { PartyRoster } from './components/PartyRoster'
import { MAP } from './data'
import { useBattle } from './store'

const PAN = 80

function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]')) return
      const s = useBattle.getState()
      const { camera: c, viewport: v } = s
      switch (e.key) {
        case 'Escape':
          if (s.pick) s.setPick(null)
          else s.inspect(null)
          return
        case ' ':
          if (t.closest('button')) return
          e.preventDefault()
          s.endTurn()
          return
        case 'f':
        case 'F':
          s.focusUnit(s.order[s.turn])
          return
        case '+':
        case '=':
          s.setCamera(zoomAt(c, 1.2, v.w / 2, v.h / 2))
          return
        case '-':
          s.setCamera(zoomAt(c, 1 / 1.2, v.w / 2, v.h / 2))
          return
        case 'ArrowUp':
        case 'w':
          if (t.closest('[role=tab]')) return
          s.setCamera({ ...c, y: c.y + PAN })
          return
        case 'ArrowDown':
        case 's':
          if (t.closest('[role=tab]')) return
          s.setCamera({ ...c, y: c.y - PAN })
          return
        case 'ArrowLeft':
        case 'a':
          if (t.closest('[role=tab]')) return
          s.setCamera({ ...c, x: c.x + PAN })
          return
        case 'ArrowRight':
        case 'd':
          if (t.closest('[role=tab]')) return
          s.setCamera({ ...c, x: c.x - PAN })
          return
      }
      if (/^[1-9]$/.test(e.key)) {
        document.querySelector<HTMLButtonElement>(`.deck-content [data-hotkey="${e.key}"]`)?.click()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function App() {
  useHotkeys()
  return (
    <main className="battle">
      <BattleMap />
      <div className="hud">
        <header className="scene">
          <div className="frame frame-light frame-stitched">
            <h1>{MAP.name}</h1>
            <p>击败断牙酋长格里克，或坚持到第 6 轮援军抵达。</p>
          </div>
        </header>
        <Initiative />
        <PartyRoster />
        <InspectCard />
        <MapControls />
        <CommandDeck />
      </div>
    </main>
  )
}
