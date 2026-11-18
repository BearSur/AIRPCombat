import type { FocusEvent, MouseEvent } from 'react'
import { ABILITY_NAMES, COST_LABEL, mod, RARITY_LABEL, type Cost, type Item, type Rarity, type Skill, type Unit } from '../data'
import { Icon, type IconName } from '../icons'
import { useBattle } from '../store'

export interface Detail {
  title: string
  icon: IconName
  subtitle: string
  rarity?: Rarity
  facts: [string, string][]
  text: string
  note?: string
  anchor: number
}

type Preview = (d: Detail | null) => void

const anchorOf = (e: MouseEvent | FocusEvent) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  return r.left + r.width / 2
}

function CostMark({ cost }: { cost: Cost }) {
  return <span className={`cost-mark cost-${cost}`} aria-label={COST_LABEL[cost]} />
}

const LEVEL_NAME: Record<number, string> = { 1: '一环', 2: '二环', 3: '三环' }

function skillDetail(s: Skill, anchor: number): Detail {
  const facts: [string, string][] = [['消耗', COST_LABEL[s.cost] + (s.slot ? `，${LEVEL_NAME[s.slot]}法术位` : '')]]
  facts.push(['距离', s.range === 0 ? '自身' : s.range === 1 ? '近战' : `${s.range * 5} 尺`])
  if (s.area) facts.push(['范围', `半径 ${s.area.radius * 5} 尺`])
  if (s.dice) facts.push(['检定', s.dice])
  if (s.save) facts.push(['豁免', s.save])
  if (s.damage) facts.push(['效果', s.damage])
  return { title: s.name, icon: s.icon, subtitle: s.group, facts, text: s.text, anchor }
}

function itemDetail(i: Item, anchor: number): Detail {
  const facts: [string, string][] = [
    ['消耗', COST_LABEL[i.cost]],
    ['数量', `${i.count}`],
  ]
  if (i.range) facts.push(['投掷', `${i.range * 5} 尺`])
  return { title: i.name, icon: i.icon, subtitle: RARITY_LABEL[i.rarity], rarity: i.rarity, facts, text: i.text, anchor }
}

export function SkillsPanel({ actor, onPreview }: { actor: Unit; onPreview: Preview }) {
  const pick = useBattle((s) => s.pick)
  const setPick = useBattle((s) => s.setPick)
  const groups = [...new Set(actor.skills.map((s) => s.group))]
  let hotkey = 0
  return (
    <div className="skill-groups">
      {groups.map((g) => {
        const skills = actor.skills.filter((s) => s.group === g)
        const lvl = skills[0].slot
        const slot = lvl ? actor.slots?.find((x) => x.level === lvl) : undefined
        return (
          <section key={g} className="skill-group" aria-label={g}>
            <header>
              <h4>{g}</h4>
              {slot && (
                <span className="slot-pips" aria-label={`法术位剩余 ${slot.total - slot.used}/${slot.total}`}>
                  {Array.from({ length: slot.total }, (_, i) => (
                    <i key={i} className={i < slot.total - slot.used ? 'is-full' : ''} />
                  ))}
                </span>
              )}
            </header>
            <div className="tiles">
              {skills.map((s) => {
                hotkey += 1
                const spent = slot ? slot.used >= slot.total : false
                const blocked = (s.cost === 'action' && !actor.economy.action) || (s.cost === 'bonus' && !actor.economy.bonus)
                const disabled = spent || blocked || actor.side === 'enemy'
                const on = pick?.kind === 'skill' && pick.id === s.id
                return (
                  <Tile
                    key={s.id}
                    icon={s.icon}
                    name={s.name}
                    cost={s.cost}
                    hotkey={hotkey}
                    active={on}
                    disabled={disabled}
                    onClick={() => setPick(on ? null : { kind: 'skill', id: s.id })}
                    onPreview={(a) => onPreview(a === null ? null : { ...skillDetail(s, a), note: spent ? '法术位已耗尽' : undefined })}
                  />
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function ItemsPanel({ actor, onPreview }: { actor: Unit; onPreview: Preview }) {
  const pick = useBattle((s) => s.pick)
  const setPick = useBattle((s) => s.setPick)
  const empty = Math.max(0, 10 - actor.items.length)
  return (
    <div className="item-grid">
      {actor.items.map((it, i) => {
        const on = pick?.kind === 'item' && pick.id === it.id
        return (
          <Tile
            key={it.id}
            icon={it.icon}
            name={it.name}
            cost={it.cost}
            hotkey={i + 1}
            count={it.count}
            rarity={it.rarity}
            active={on}
            disabled={actor.side === 'enemy'}
            onClick={() => setPick(on ? null : { kind: 'item', id: it.id })}
            onPreview={(a) => onPreview(a === null ? null : itemDetail(it, a))}
          />
        )
      })}
      {Array.from({ length: empty }, (_, i) => (
        <span key={i} className="tile is-empty" aria-hidden="true" />
      ))}
    </div>
  )
}

export function GearPanel({ actor, onPreview }: { actor: Unit; onPreview: Preview }) {
  return (
    <div className="gear">
      <ul className="gear-slots">
        {actor.gear.map((g, i) => {
          const empty = g.name === '空'
          return (
            <li key={i}>
              <button
                type="button"
                className={`gear-slot rarity-${g.rarity} ${empty ? 'is-empty' : ''}`}
                onMouseEnter={(e) => !empty && onPreview({ title: g.name, icon: g.icon, subtitle: `${g.slot}，${RARITY_LABEL[g.rarity]}`, rarity: g.rarity, facts: [['属性', g.stats]], text: g.text, anchor: anchorOf(e) })}
                onFocus={(e) => !empty && onPreview({ title: g.name, icon: g.icon, subtitle: `${g.slot}，${RARITY_LABEL[g.rarity]}`, rarity: g.rarity, facts: [['属性', g.stats]], text: g.text, anchor: anchorOf(e) })}
                onMouseLeave={() => onPreview(null)}
                onBlur={() => onPreview(null)}
              >
                <span className="gear-icon">
                  <Icon name={g.icon} size={22} />
                </span>
                <span className="gear-text">
                  <small>{g.slot}</small>
                  <span>{empty ? '未装备' : g.name}</span>
                  {!empty && g.stats !== '—' && <em>{g.stats}</em>}
                </span>
              </button>
            </li>
          )
        })}
        {actor.gear.length === 0 && <li className="panel-empty">没有可查看的装备。</li>}
      </ul>
      <div className="sheet">
        <ul className="abilities">
          {actor.abilities.map((v, i) => (
            <li key={i}>
              <span>{ABILITY_NAMES[i]}</span>
              <b>{mod(v)}</b>
              <small>{v}</small>
            </li>
          ))}
        </ul>
        <dl className="derived">
          <div>
            <dt>熟练加值</dt>
            <dd>+{actor.proficiency}</dd>
          </div>
          {actor.spellDc && (
            <div>
              <dt>法术豁免</dt>
              <dd>{actor.spellDc}</dd>
            </div>
          )}
          <div>
            <dt>被动察觉</dt>
            <dd>{10 + Math.floor((actor.abilities[4] - 10) / 2) + actor.proficiency}</dd>
          </div>
        </dl>
      </div>
    </div>
  )
}

export function StatusPanel({ actor }: { actor: Unit }) {
  return (
    <div className="status">
      <ul className="conditions">
        {actor.conditions.map((c) => (
          <li key={c.id} className={`condition is-${c.kind}`}>
            <span className="condition-icon">
              <Icon name={c.icon} size={20} />
            </span>
            <div>
              <h5>
                {c.name}
                {c.concentration && <span className="tag">专注</span>}
                <small>来自{c.source}</small>
              </h5>
              <p>{c.text}</p>
            </div>
            <span className="condition-time">
              {c.rounds !== undefined ? (
                <>
                  <b>{c.rounds}</b>轮
                </>
              ) : (
                <span>持续</span>
              )}
            </span>
          </li>
        ))}
        {actor.conditions.length === 0 && <li className="panel-empty">当前没有任何增益或减益。</li>}
      </ul>
      {actor.resist && (
        <p className="resist">
          <Icon name="shield" size={14} />
          伤害抗性：{actor.resist.join('、')}
        </p>
      )}
    </div>
  )
}

function Tile(props: {
  icon: IconName
  name: string
  cost: Cost
  hotkey: number
  count?: number
  rarity?: Rarity
  active: boolean
  disabled: boolean
  onClick: () => void
  onPreview: (anchor: number | null) => void
}) {
  const { icon, name, cost, hotkey, count, rarity, active, disabled, onClick, onPreview } = props
  return (
    <button
      type="button"
      className={`tile ${active ? 'is-active' : ''} ${rarity ? `rarity-${rarity}` : ''}`}
      disabled={disabled}
      aria-pressed={active}
      data-hotkey={hotkey <= 9 ? hotkey : undefined}
      onClick={() => {
        onClick()
        onPreview(null)
      }}
      onMouseEnter={(e) => onPreview(anchorOf(e))}
      onMouseLeave={() => onPreview(null)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && onPreview(anchorOf(e))}
      onBlur={() => onPreview(null)}
    >
      {hotkey <= 9 && <span className="tile-key">{hotkey}</span>}
      <CostMark cost={cost} />
      <span className="tile-icon">
        <Icon name={icon} size={26} />
      </span>
      <span className="tile-name">{name}</span>
      {count !== undefined && <span className="tile-count">{count}</span>}
    </button>
  )
}
