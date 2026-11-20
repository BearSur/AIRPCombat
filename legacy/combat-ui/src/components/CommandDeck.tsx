import { useRef, useState, type KeyboardEvent } from 'react'
import { COST_LABEL, label, spendText, type Skill, type Spend, type Unit } from '../data'
import { Icon, type IconName } from '../icons'
import { useActor, useBattle, usePicked, type Tab } from '../store'
import { FrameCorners } from './Frame'
import { Escutcheon } from './Medallion'
import { Vitals } from './Vitals'
import { GearPanel, ItemsPanel, SkillsPanel, StatusPanel, type Detail } from './Panels'

const TABS: { id: Tab; name: string; icon: IconName }[] = [
  { id: 'skills', name: '技能', icon: 'burst' },
  { id: 'items', name: '物品', icon: 'potion' },
  { id: 'gear', name: '装备', icon: 'armor' },
  { id: 'status', name: '状态', icon: 'hourglass' },
]

export function CommandDeck() {
  const actor = useActor()
  const tab = useBattle((s) => s.tab)
  const setTab = useBattle((s) => s.setTab)
  const endTurn = useBattle((s) => s.endTurn)
  const open = useBattle((s) => s.deckOpen)
  const toggle = useBattle((s) => s.toggleDeck)
  const pick = useBattle((s) => s.pick)
  const picked = usePicked()
  const [detail, setDetail] = useState<Detail | null>(null)
  const deckRef = useRef<HTMLElement>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  const onTabKey = (e: KeyboardEvent, i: number) => {
    let n = i
    if (e.key === 'ArrowRight') n = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') n = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = TABS.length - 1
    else return
    e.preventDefault()
    setTab(TABS[n].id)
    tabRefs.current[n]?.focus()
  }

  const deckLeft = deckRef.current?.getBoundingClientRect().left ?? 0
  const enemyTurn = actor.side === 'enemy'

  return (
    <section ref={deckRef} className={`deck ${open ? '' : 'is-folded'}`} aria-label="行动栏">
      <div className="bookmarks" role="tablist" aria-label="行动栏分页">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[i] = el
            }}
            role="tab"
            type="button"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="deck-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className="bookmark"
            onClick={() => {
              setTab(t.id)
              if (!open) toggle()
            }}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            <Icon name={t.icon} size={15} />
            {t.name}
            {t.id === 'status' && <span className="bookmark-count">{actor.conditions.length}</span>}
          </button>
        ))}
        <button type="button" className="bookmark bookmark-fold" onClick={toggle} aria-expanded={open} aria-label={open ? '收起行动栏' : '展开行动栏'}>
          <Icon name="hide" size={15} style={{ transform: open ? 'none' : 'rotate(180deg)' }} />
        </button>
      </div>

      <div className="deck-body frame frame-heavy frame-stitched">
        <FrameCorners />
        <ActorPlate actor={actor} pending={detail?.spend ?? (pick?.kind === 'skill' ? (picked as Skill | null) : null)} />
        <div className="deck-content" id="deck-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {enemyTurn && <div className="enemy-veil">敌方回合，{label(actor)}正在行动</div>}
          {tab === 'skills' && <SkillsPanel actor={actor} onPreview={setDetail} />}
          {tab === 'items' && <ItemsPanel actor={actor} onPreview={setDetail} />}
          {tab === 'gear' && <GearPanel actor={actor} onPreview={setDetail} />}
          {tab === 'status' && <StatusPanel actor={actor} />}
        </div>
        <div className="deck-end">
          <TargetHint />
          <button type="button" className="end-turn" onClick={endTurn}>
            <Icon name="hourglass" size={22} />
            <span>结束回合</span>
            <kbd>空格</kbd>
          </button>
        </div>
      </div>

      {detail && open && (
        <Folio detail={detail} left={detail.anchor - deckLeft} />
      )}
    </section>
  )
}

function ActorPlate({ actor, pending }: { actor: Unit; pending: Spend | null }) {
  const move = actor.speed - actor.moved
  const eco: { k: keyof Unit['economy']; name: string }[] = [
    { k: 'action', name: '动作' },
    { k: 'bonus', name: '附赠' },
    { k: 'reaction', name: '反应' },
  ]
  return (
    <div className={`actor side-${actor.side}`}>
      <div className="actor-crest">
        <Escutcheon unit={actor} size={74} />
        <span className="actor-level" aria-label={`${actor.level} 级`}>{actor.level}</span>
      </div>
      <div className="actor-info">
        <h2 className="actor-name">
          {label(actor)}
          <small>{actor.side === 'ally' ? actor.epithet : actor.title}</small>
        </h2>
        <p className="actor-title">{actor.side === 'ally' ? actor.title : `${actor.level} 级敌人`}</p>
        <Vitals unit={actor} pending={pending} />
        <div className="actor-row">
          <span className="stat" title="护甲等级">
            <Icon name="shield" size={14} />
            <b>{actor.ac}</b>
          </span>
          <span className="stat" title="剩余移动">
            <Icon name="foot" size={14} />
            <b>{move}</b>
            <small>尺</small>
          </span>
          {actor.spellDc && (
            <span className="stat" title="法术豁免难度">
              <Icon name="star" size={14} />
              <b>{actor.spellDc}</b>
              <small>DC</small>
            </span>
          )}
        </div>
        <div className="economy" aria-label="本回合可用行动">
          {eco.map((e) => (
            <span key={e.k} className={`eco eco-${e.k} ${actor.economy[e.k] ? 'is-ready' : ''}`}>
              <i />
              {e.name}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function TargetHint() {
  const picked = usePicked()
  const setPick = useBattle((s) => s.setPick)
  if (!picked) return null
  return (
    <p className="target-hint">
      <span>
        正在施放<b>{picked.name}</b>
      </span>
      <span className="target-sub">
        {COST_LABEL[picked.cost]}
        {'mp' in picked || 'sp' in picked ? `，${spendText(picked as Skill)}` : ''}，右键或 Esc 取消
      </span>
      <button type="button" className="icon-btn" onClick={() => setPick(null)} aria-label="取消选择">
        <Icon name="close" size={14} />
      </button>
    </p>
  )
}

function Folio({ detail, left }: { detail: Detail; left: number }) {
  return (
    <div className="folio" style={{ left }} role="tooltip">
      <FrameCorners />
      <header>
        <span className={`folio-icon ${detail.rarity ? `rarity-${detail.rarity}` : ''}`}>
          <Icon name={detail.icon} size={22} />
        </span>
        <div>
          <h4>{detail.title}</h4>
          <small className={detail.rarity ? `rarity-text-${detail.rarity}` : ''}>{detail.subtitle}</small>
        </div>
      </header>
      <dl>
        {detail.facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {detail.text && <p>{detail.text}</p>}
      {detail.note && <p className="folio-note">{detail.note}</p>}
    </div>
  )
}
