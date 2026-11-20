import { useEffect, useRef } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { BrassSymbols, Icon, Ornament, Portrait } from './Art'
import type { Glyph } from './Art'
import { entries, heroes, initiative, pages, partyOrder } from './demo'
import type { Hero, Page } from './demo'
import { useHud } from './store'

/** 渲染先攻肖像条，当前行动者使用琥珀色高亮。 */
function InitiativeBar() {
  const turn = useHud((state) => state.turn)
  const inspectTurn = useHud((state) => state.inspectTurn)
  const listRef = useRef<HTMLOListElement>(null)

  // 窄屏时让正在行动的单位保持可见，只滚动先攻栏。
  useEffect(() => {
    const list = listRef.current
    if (!list || list.scrollWidth <= list.clientWidth) return
    const current = list.querySelector('[aria-current="step"]')
    if (!current) return
    const track = list.getBoundingClientRect()
    const slot = current.getBoundingClientRect()
    const offset = slot.left < track.left ? slot.left - track.left : Math.max(0, slot.right - track.right)
    list.scrollLeft += offset
  }, [turn])

  return (
    <nav className="initiative" aria-label="行动顺序">
      <Ornament shape="filigree" className="initiative__flourish initiative__flourish--left" />
      <Ornament shape="filigree" className="initiative__flourish initiative__flourish--right" />
      <ol className="initiative__list" ref={listRef}>
        {initiative.map((unit, index) => (
          <li key={unit.name} className={unit.hero === undefined ? 'initiative__slot' : 'initiative__slot initiative__slot--hero'}>
            <button
              className={unit.hostile ? 'initiative__unit initiative__unit--hostile' : 'initiative__unit'}
              aria-label={unit.name}
              aria-current={turn === index ? 'step' : undefined}
              title={unit.name}
              onClick={() => inspectTurn(index)}
            >
              <Portrait index={unit.portrait} />
              {unit.hero !== undefined && (
                <span className="initiative__seal">
                  <Icon name={heroEmblems[unit.hero]} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** 按角色索引分配的职业图标。 */
const heroEmblems = ['swords', 'bow', 'sparkle', 'crest'] as const

/** 角色的三类资源及对应的展示图标。 */
const resourceTypes = [
  { key: 'health', name: '生命', icon: 'heart' },
  { key: 'mana', name: '法力', icon: 'drop' },
  { key: 'actionPoints', name: '行动点', icon: 'bolt' },
] as const

/** 为侧栏和详情复用同一组角色资源。 */
function ResourceList({ hero }: { /** 当前角色的资源。 */ hero: Hero }) {
  return (
    <span className="resource-list">
      {resourceTypes.map(({ key, name, icon }) => (
        <span className={`resource resource--${key}`} key={key}>
          <Icon name={icon} />
          <span className="sr-only">{name} </span>
          <span>{hero[key]}/{hero[key]}</span>
        </span>
      ))}
    </span>
  )
}

/** 渲染侧栏队伍及循环选择按钮。 */
function PartyRail() {
  const selectedHero = useHud((state) => state.hero)
  const selectHero = useHud((state) => state.selectHero)
  const cycleHero = useHud((state) => state.cycleHero)
  const inspectHero = useHud((state) => state.inspectHero)

  return (
    <aside className="party" aria-label="玩家队伍">
      <div className="party__rail" aria-hidden="true">
        <Ornament shape="filigree" className="party__flourish party__flourish--top" />
        <Ornament shape="filigree" className="party__flourish party__flourish--bottom" />
      </div>
      <div className="party__top">
        <IconButton className="coin" label="查看角色详情" icon="person" onClick={inspectHero} />
      </div>
      <ul className="party__list">
        {partyOrder.map((index) => {
          const hero = heroes[index]
          return (
            <li key={hero.name}>
              <button className="party-member" aria-pressed={selectedHero === index} onClick={() => selectHero(index)} title={hero.name}>
                <span className="sr-only">{hero.name} </span>
                <span className="party-member__marker"><Icon name="swords" /></span>
                <span className="party-member__portrait"><Portrait index={index} /></span>
                <ResourceList hero={hero} />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="party__controls">
        <IconButton className="coin" label="上一位队友" icon="left" onClick={() => cycleHero(-1)} />
        <IconButton className="coin" label="下一位队友" icon="right" onClick={() => cycleHero(1)} />
      </div>
    </aside>
  )
}

/** 公共图标按钮所需的交互和无障碍名称。 */
interface IconButtonProps {
  /** 可读标签和悬停提示。 */
  label: string
  /** 按钮中心的图标。 */
  icon: Glyph
  /** 当前皮肤的样式类。 */
  className?: string
  /** 点击时执行的界面操作。 */
  onClick: () => void
}

/** 渲染只有图标的按钮。 */
function IconButton({ label, icon, className, onClick }: IconButtonProps) {
  return <button className={className} title={label} aria-label={label} onClick={onClick}><Icon name={icon} /></button>
}

/** 渲染当前队友的大肖像和快捷入口。 */
function CharacterTray() {
  const index = useHud((state) => state.hero)
  const cycleHero = useHud((state) => state.cycleHero)
  const openPage = useHud((state) => state.openPage)
  const inspectHero = useHud((state) => state.inspectHero)
  const hero = heroes[index]

  return (
    <div className="character-tray">
      <IconButton className="character-tray__crest coin" label="查看角色纹章" icon={heroEmblems[index]} onClick={inspectHero} />
      <div className="character-medallion">
        <Ornament shape="corner" className="character-medallion__flourish" />
        <button className="character-medallion__button" onClick={inspectHero} title={hero.name} aria-label={`查看${hero.name}的详情`}>
          <Portrait index={index} />
          <span className="character-medallion__health">{hero.health}/{hero.health}</span>
        </button>
        <span className="character-medallion__gem" aria-hidden="true" />
      </div>
      <div className="quick-slots">
        <IconButton className="quick-slot quick-slot--sword" label="打开技能" icon="sword" onClick={() => openPage('技能')} />
        <IconButton className="quick-slot quick-slot--bow" label="打开装备" icon="bow" onClick={() => openPage('装备')} />
        <div className="quick-slots__utility">
          <IconButton label="打开物品" icon="plus" onClick={() => openPage('物品')} />
          <IconButton label="打开状态" icon="diamond" onClick={() => openPage('状态')} />
          <IconButton label="选择上一位队友" icon="left" onClick={() => cycleHero(-1)} />
          <IconButton label="选择下一位队友" icon="right" onClick={() => cycleHero(1)} />
        </div>
      </div>
    </div>
  )
}

/** 页签的快捷按钮图标。 */
const pageIcons: Record<Page, Glyph> = { 技能: 'swords', 物品: 'bag', 装备: 'armor', 状态: 'grid' }

/** 渲染可用方向键或鼠标切换的四个面板。 */
function ActionPanel() {
  const page = useHud((state) => state.page)
  const hero = useHud((state) => heroes[state.hero])
  const entry = useHud((state) => state.entry)
  const inspection = useHud((state) => state.inspection)
  const openPage = useHud((state) => state.openPage)
  const inspectEntry = useHud((state) => state.inspectEntry)

  /** 用左右键、Home 和 End 移动并激活页签。 */
  function handleTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = pages.indexOf(page)
    const destinations: Record<string, number> = {
      ArrowLeft: (index + pages.length - 1) % pages.length,
      ArrowRight: (index + 1) % pages.length,
      Home: 0,
      End: pages.length - 1,
    }
    const next = destinations[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    openPage(pages[next])
    document.getElementById(`hud-tab-${next}`)?.focus()
  }

  return (
    <section className="action-panel" aria-label="操作面板">
      <div className="action-shortcuts" aria-label="面板快捷入口">
        <Ornament shape="filigree" className="action-shortcuts__wing action-shortcuts__wing--left" />
        <Ornament shape="filigree" className="action-shortcuts__wing action-shortcuts__wing--right" />
        {pages.map((name) => <IconButton key={name} label={`切换到${name}`} icon={pageIcons[name]} onClick={() => openPage(name)} />)}
      </div>
      <div className="action-tabs" role="tablist" aria-label="操作面板页签" onKeyDown={handleTabKey}>
        {pages.map((name, index) => (
          <button
            key={name}
            id={`hud-tab-${index}`}
            role="tab"
            aria-selected={page === name}
            aria-controls="hud-panel"
            tabIndex={page === name ? 0 : -1}
            onClick={() => openPage(name)}
          ><span>{name}</span></button>
        ))}
      </div>
      <div className="action-frame">
        <Ornament shape="corner" className="action-frame__corner action-frame__corner--left" />
        <Ornament shape="corner" className="action-frame__corner action-frame__corner--right" />
        <div id="hud-panel" className="action-entries" role="tabpanel" aria-labelledby={`hud-tab-${pages.indexOf(page)}`}>
          {entries[page].map((item, index) => {
            const resource = page === '状态' ? resourceTypes[index] : undefined
            const tag = resource ? `${hero[resource.key]}/${hero[resource.key]}` : item.tag
            return (
              <button
                key={item.name}
                className="action-entry"
                data-highlight={entry === index}
                aria-expanded={entry === index && inspection === 'entry'}
                onClick={() => inspectEntry(index)}
                style={{ '--gem': item.color } as CSSProperties}
              >
                <span className="action-entry__gem" aria-hidden="true" />
                <span className="action-entry__name">{item.name}</span>
                <span className="action-entry__tag">{tag}</span>
              </button>
            )
          })}
        </div>
        <div className="action-frame__tools" aria-label="角色快捷面板">
          <IconButton label="查看装备面板" icon="armor" onClick={() => openPage('装备')} />
          <IconButton label="查看状态面板" icon="shield" onClick={() => openPage('状态')} />
        </div>
      </div>
    </section>
  )
}

/** 渲染结束回合圆盘和查看当前行动者的按钮。 */
function TurnControls() {
  const turn = useHud((state) => state.turn)
  const round = useHud((state) => state.round)
  const endTurn = useHud((state) => state.endTurn)
  const inspectTurn = useHud((state) => state.inspectTurn)
  const announcement = `第 ${round} 轮 · ${initiative[turn].name}行动`

  return (
    <div className="turn-controls">
      <div className="turn-disc">
        <Ornament shape="corner" className="turn-disc__flourish" />
        <button className="turn-disc__button" title={announcement} onClick={endTurn}>
          <span>结束回合</span>
        </button>
        <span className="turn-disc__gem" aria-hidden="true" />
      </div>
      <IconButton className="turn-orb coin" label="查看当前行动者" icon="sparkle" onClick={() => inspectTurn(turn)} />
      <span className="sr-only" role="status">{announcement}</span>
    </div>
  )
}

/** 将当前详情用一致的浮层呈现。 */
function InspectionCard() {
  const { entry, hero, inspectedTurn, inspection, page, round, turn } = useHud()
  const closeInspection = useHud((state) => state.closeInspection)
  const character = heroes[hero]
  const unit = initiative[inspectedTurn]
  const item = entries[page][entry]

  if (!inspection) return null

  let title: string
  let meta: string
  let body: ReactNode
  switch (inspection) {
    case 'entry':
      title = item.name
      meta = page
      body = <p>{item.description}</p>
      break
    case 'character':
      title = character.name
      meta = character.role
      body = <ResourceList hero={character} />
      break
    case 'turn':
      title = unit.name
      meta = unit.hostile ? '敌方' : '友方'
      body = <p>{`第 ${round} 轮 · ${inspectedTurn === turn ? '正在行动' : `先攻顺位 ${inspectedTurn + 1}`}`}</p>
      break
  }

  return (
    <section className="inspection" aria-labelledby="inspection-title">
      <div className="inspection__meta">{meta}</div>
      <h2 id="inspection-title">{title}</h2>
      {body}
      <IconButton className="inspection__close" label="关闭详情" icon="close" onClick={closeInspection} />
    </section>
  )
}

/** 组合战斗界面的可交互区域。 */
export function BattleHud() {
  const closeInspection = useHud((state) => state.closeInspection)

  return (
    <main className="battle-hud relative isolate min-h-svh overflow-hidden" aria-label="AIRPCombat 战斗原型" onKeyDown={(event) => {
      if (event.key === 'Escape') closeInspection()
    }}>
      <BrassSymbols />
      <InitiativeBar />
      <PartyRail />
      <div className="battle-dock">
        <InspectionCard />
        <CharacterTray />
        <ActionPanel />
        <TurnControls />
      </div>
    </main>
  )
}
