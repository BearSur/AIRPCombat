import { useState } from "react";
import type { CSSProperties } from "react";
import { actors, maxMovement, player } from "./battle";
import type { Actor } from "./battle";
import { entries, pageCount, tabs } from "./hudEntries";
import type { Entry, Panel } from "./hudEntries";
import hudArt from "./assets/battle-hud.png";

// 参考图中八枚头像框的横坐标。
const portraitPositions = [525, 603, 681, 759, 837, 915, 993, 1071];

// 参考图上行动条的像素边界。
const strip = { x: 439, width: 794 };

// 状态面板中三条资源的标识、配色和初始比例。
const resourceStyles = [
  { name: "HP", icon: "♥", color: "#fa4740", ratio: 1 },
  { name: "MP", icon: "◆", color: "#3eacff", ratio: 0.7 },
  { name: "SP", icon: "ϟ", color: "#a1e629", ratio: 0.92 },
];

// 从同一张参考图里按原始坐标裁出一块素材。
function Sprite({ viewBox, className }: {
  // 参考图中的横坐标、纵坐标、宽和高。
  viewBox: string;
  // 放置裁切片的样式。
  className?: string;
}) {
  return (
    <svg viewBox={viewBox} className={className} aria-hidden="true">
      <image href={hudArt} width="1672" height="941" />
    </svg>
  );
}

// 棋子和 HUD 共用来自参考图的头像。
export function Portrait({ actor }: { actor: Actor }) {
  return <Sprite viewBox={`${portraitPositions[actor.portrait] + 9} 11 59 59`} className="portrait" />;
}

// 顶部金属底框保留参考图，透明按钮与头像框逐个对齐。
export function TurnOrder({ inspected, onInspect }: {
  // 当前查看角色。
  inspected: Actor;
  // 查看并定位到角色的入口。
  onInspect: (actor: Actor) => void;
}) {
  return (
    <div className="turn-order" role="group" aria-label="行动顺序">
      <Sprite viewBox={`${strip.x} 0 ${strip.width} 125`} className="turn-art" />
      {actors.map(actor => (
        <button
          key={actor.id}
          type="button"
          className={`turn-portrait faction-${actor.side}`}
          style={{ left: `${(portraitPositions[actor.portrait] - strip.x) / strip.width * 100}%` }}
          aria-label={`定位${actor.name}`}
          aria-current={actor.id === player.id ? "true" : undefined}
          aria-pressed={actor.id === inspected.id}
          title={actor.name}
          onClick={() => onInspect(actor)}
        />
      ))}
    </div>
  );
}

// 保留底栏装饰，挖出原图写死的页签和数字，为可操作控件留出位置。
function FooterArtwork() {
  return (
    <svg className="hud-art" viewBox="0 597 1672 312" aria-hidden="true">
      <defs>
        <mask id="hud-frame-mask" maskUnits="userSpaceOnUse" x="0" y="597" width="1672" height="312">
          <rect x="0" y="597" width="1672" height="312" fill="white" />
          <rect x="347" y="633" width="315" height="41" />
          <rect x="418" y="677" width="995" height="196" />
          <rect x="735" y="605" width="349" height="37" />
          <rect x="872" y="867" width="57" height="20" />
        </mask>
      </defs>
      <image href={hudArt} width="1672" height="941" mask="url(#hud-frame-mask)" />
    </svg>
  );
}

// 展示一组带分类标记和说明的可选条目。
function EntryList({ items, selectedEntry, onEntry }: {
  // 当前页的条目。
  items: Entry[];
  // 当前选中的条目名。
  selectedEntry: string | null;
  // 选中或收起条目。
  onEntry: (name: string) => void;
}) {
  return (
    <div className="entry-list">
      {items.map(entry => {
        const selected = entry.name === selectedEntry;
        return (
          <button key={entry.name} type="button" className="entry" aria-pressed={selected}
            style={{ "--entry-color": entry.color } as CSSProperties} onClick={() => onEntry(entry.name)}>
            <span className="entry-icon" aria-hidden="true">{entry.icon}</span>
            <strong>{entry.name}</strong>
            <span className="entry-tag">{entry.tag}</span>
            <span className={selected ? "entry-description entry-detail" : "entry-description"}>{entry.detail}</span>
          </button>
        );
      })}
    </div>
  );
}

// 用三条独立的彩色资源条显示当前查看对象。
function Resources({ actor, selectedEntry, onEntry }: {
  // 当前查看对象。
  actor: Actor;
  // 当前选中的资源名。
  selectedEntry: string | null;
  // 选择资源条。
  onEntry: (name: string) => void;
}) {
  return (
    <div className="resources" aria-label="资源">
      {resourceStyles.map((resource, index) => {
        const maximum = actor.resources[index];
        const amount = Math.round(maximum * resource.ratio);
        return (
          <button key={resource.name} type="button" className="resource"
            aria-pressed={selectedEntry === resource.name} onClick={() => onEntry(resource.name)}
            style={{ "--resource-color": resource.color } as CSSProperties}>
            <span className="resource-icon" aria-hidden="true">{resource.icon}</span>
            <strong>{resource.name}</strong>
            <span className="resource-track" aria-hidden="true">
              <span style={{ width: `${maximum ? amount / maximum * 100 : 0}%` }} />
            </span>
            <span className="resource-value">{amount} / {maximum}</span>
          </button>
        );
      })}
    </div>
  );
}

// 依据移动力格数绘制单个扇形，使亮灭区块贴合原图的金框。
function ringSector(count: number): string {
  const halfAngle = (Math.PI / count) - 0.034;
  const outer = 45;
  const inner = 32;
  const x = Math.sin(halfAngle);
  const y = Math.cos(halfAngle);

  return `M ${50 - x * outer},${50 - y * outer}
    A ${outer} ${outer} 0 0 1 ${50 + x * outer},${50 - y * outer}
    L ${50 + x * inner},${50 - y * inner}
    A ${inner} ${inner} 0 0 0 ${50 - x * inner},${50 - y * inner} Z`;
}

// 将可点击的回合按钮嵌入分格移动力表。
function MovementRing({ remaining, onEndTurn }: {
  // 剩余的移动格数。
  remaining: number;
  // 结束回合并恢复移动力。
  onEndTurn: () => void;
}) {
  const segment = ringSector(maxMovement);
  return (
    <div className="movement">
      <Sprite viewBox="1415 703 174 174" className="movement-frame" />
      <div className="movement-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <radialGradient id="segment-filled">
              <stop offset="0%" stopColor="#0a446d" />
              <stop offset="100%" stopColor="#3197cb" />
            </radialGradient>
          </defs>
          <circle className="ring-border" cx="50" cy="50" r="48" />
          <circle className="ring-border" cx="50" cy="50" r="30" />
          {Array.from({ length: maxMovement }, (_, index) => (
            <path key={index} d={segment} className={index < remaining ? "ring-segment is-filled" : "ring-segment"}
              transform={`rotate(${(index + 0.5) * 360 / maxMovement} 50 50)`} />
          ))}
        </svg>
        <button type="button" className="end-turn" onClick={onEndTurn}>跳过回合</button>
      </div>
      <span className="sr-only" role="meter" aria-label="剩余移动格数" aria-valuemin={0}
        aria-valuemax={maxMovement} aria-valuenow={remaining}>移动力</span>
    </div>
  );
}

// 齿轮菜单承载镜头按钮和演示重置。
function HudSettings({ onReset, onZoom }: {
  // 重置整个演示。
  onReset: () => void;
  // 以视野中心为锚点调整缩放。
  onZoom: (factor: number) => void;
}) {
  const [open, setOpen] = useState(false);

  // 恢复演示后收起菜单。
  function reset() {
    onReset();
    setOpen(false);
  }

  return (
    <div className="hud-settings">
      <button type="button" className="settings-toggle" aria-label="战场设置"
        aria-expanded={open} aria-controls="hud-settings-menu" onClick={() => setOpen(!open)}>
        <Sprite viewBox="1583 715 60 64" />
      </button>
      {open && (
        <div className="settings-menu" id="hud-settings-menu">
          <div className="map-tools" role="group" aria-label="缩放地图">
            <button type="button" aria-label="缩小地图" onClick={() => onZoom(0.8)}>−</button>
            <button type="button" aria-label="放大地图" onClick={() => onZoom(1.25)}>+</button>
          </div>
          <button type="button" className="reset" onClick={reset}>重置演示</button>
        </div>
      )}
    </div>
  );
}

// 底栏接受界面状态与交互入口。
type HudProps = {
  // 当前查看角色。
  actor: Actor;
  // 当前面板标签。
  panel: Panel;
  // 从零开始的当前页。
  page: number;
  // 当前查看的条目名称。
  selectedEntry: string | null;
  // 剩余移动格数。
  remaining: number;
  // 地图操作反馈。
  message: string;
  // 切换标签。
  onPanel: (panel: Panel) => void;
  // 切换页面。
  onPage: (page: number) => void;
  // 选择或收起条目。
  onEntry: (name: string) => void;
  // 结束回合并恢复移动力。
  onEndTurn: () => void;
  // 在地图上定位到巡林客。
  onFocusPlayer: () => void;
  // 恢复演示。
  onReset: () => void;
  // 缩放镜头。
  onZoom: (factor: number) => void;
};

// 参考图的横贯式战斗底栏。
export function BattleHud({
  actor, panel, page, selectedEntry, remaining, message, onPanel, onPage,
  onEntry, onEndTurn, onFocusPlayer, onReset, onZoom,
}: HudProps) {
  const items = entries[panel === "状态" ? "效果" : panel][page];
  return (
    <aside className="hud" aria-label="战斗操作">
      <p className="hud-message" role="status">{message}</p>
      <div className="hud-scene">
        <FooterArtwork />

        <div className={`hud-profile faction-${actor.side}`} title={actor.name}>
          <Sprite viewBox="253 706 170 169" className="mobile-medallion" />
          {actor.id !== player.id && <Portrait actor={actor} />}
          <span className="profile-label sr-only"><strong>{actor.name}</strong></span>
          <button type="button" className="profile-focus" aria-label="定位巡林客（Q）" onClick={onFocusPlayer}>Q</button>
        </div>

        <div className="hud-tabs" role="group" aria-label="角色面板">
          {tabs.map(tab => (
            <button key={tab} type="button" aria-pressed={tab === panel} onClick={() => onPanel(tab)}>
              {tab}
            </button>
          ))}
        </div>

        <div className="hud-pages" role="group" aria-label="翻页">
          <button type="button" aria-label="上一页" disabled={page === 0} onClick={() => onPage(page - 1)}>‹</button>
          {Array.from({ length: pageCount }, (_, index) => (
            <button key={index} type="button" aria-label={`第 ${index + 1} 页`}
              aria-current={index === page ? "page" : undefined} onClick={() => onPage(index)}>{index + 1}</button>
          ))}
          <button type="button" aria-label="下一页" disabled={page === pageCount - 1} onClick={() => onPage(page + 1)}>›</button>
        </div>

        <div className={`hud-panel ${panel === "状态" ? "status-panel" : ""}`} aria-label={panel}>
          {panel === "状态" && <Resources actor={actor} selectedEntry={selectedEntry} onEntry={onEntry} />}
          <EntryList items={items} selectedEntry={selectedEntry} onEntry={onEntry} />
        </div>
        <span className="page-total" aria-hidden="true">{page + 1} / {pageCount}</span>

        <MovementRing remaining={remaining} onEndTurn={onEndTurn} />
        <HudSettings onReset={onReset} onZoom={onZoom} />
      </div>
    </aside>
  );
}
