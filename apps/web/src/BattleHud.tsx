import { actors, maxMovement, player } from "./battle";
import type { Actor } from "./battle";

// 面板标签的展示顺序。
const tabs = ["物品", "效果", "状态"] as const;

// 底部可切换的面板。
export type Panel = typeof tabs[number];

// 面板内可点击的一项演示信息。
type Entry = {
  // 饰标内显示的简短符号。
  icon: string;
  // 条目的显示名称。
  name: string;
  // 快速阅读的数值或分类。
  value: string;
  // 选中条目时展示的说明。
  detail: string;
};

// 静态的示例物品和效果。
const entries: Record<Exclude<Panel, "状态">, Entry[]> = {
  物品: [
    { icon: "✚", name: "治疗药水", value: "× 2", detail: "一瓶散发草药气味的鲜红药剂。" },
    { icon: "✦", name: "烟雾弹", value: "× 1", detail: "一枚用布包裹的灰色球体，内部装有烟粉。" },
  ],
  效果: [
    { icon: "✧", name: "战斗专注", value: "增益", detail: "静下心观察敌人的站位，寻找进攻机会。" },
    { icon: "◈", name: "林地警戒", value: "姿态", detail: "留意树丛和岩壁附近的动静。" },
  ],
};

// 查看其他棋子时显示各自的示例生命值。
const health: Record<string, string> = {
  ranger: "28 / 28",
  guardian: "36 / 36",
  skirmisher: "12 / 12",
  raider: "16 / 16",
};

// 根据面板与查看对象提供展示条目。
function panelEntries(panel: Panel, actor: Actor): Entry[] {
  if (panel !== "状态") return entries[panel];

  return [
    { icon: "♥", name: "生命值", value: health[actor.id], detail: "当前生命值与生命值上限。" },
    { icon: "↟", name: "行动状态", value: actor.id === player.id ? "行动中" : "待命", detail: "查看当前棋子在本次演示中的行动状态。" },
  ];
}

// 通过二乘二头像图展示指定棋子。
export function Portrait({ actor }: { actor: Actor }) {
  const style = {
    backgroundPosition: `${actor.portrait % 2 * 100}% ${Math.floor(actor.portrait / 2) * 100}%`,
  };
  return <span className="portrait" aria-hidden="true" style={style} />;
}

// 顶部行动顺序、当前角色高亮与棋子定位入口。
export function TurnOrder({ inspected, onInspect }: {
  // 当前查看角色。
  inspected: Actor;
  // 查看并定位到角色的入口。
  onInspect: (actor: Actor) => void;
}) {
  return (
    <div className="turn-order" role="group" aria-label="行动顺序">
      {actors.map(actor => (
        <button
          key={actor.id}
          type="button"
          className={`turn-portrait faction-${actor.side} ${actor.id === player.id ? "is-current" : ""}`}
          aria-label={`定位${actor.name}`}
          aria-current={actor.id === player.id ? "true" : undefined}
          aria-pressed={actor.id === inspected.id}
          title={actor.name}
          onClick={() => onInspect(actor)}
        >
          <Portrait actor={actor} />
        </button>
      ))}
    </div>
  );
}

// 底部面板接受界面状态与交互，不直接修改棋盘。
type HudProps = {
  // 当前查看角色。
  actor: Actor;
  // 当前面板标签。
  panel: Panel;
  // 当前查看的条目名称。
  selectedEntry: string | null;
  // 当前玩家剩余移动格数。
  remaining: number;
  // 选择或移动后的简短反馈。
  message: string;
  // 切换标签事件。
  onPanel: (panel: Panel) => void;
  // 选中或收起条目事件。
  onEntry: (name: string) => void;
  // 回满移动力并清除范围的事件。
  onEndTurn: () => void;
};

// 可点击的演示面板及移动力环。
export function BattleHud({ actor, panel, selectedEntry, remaining, message, onPanel, onEntry, onEndTurn }: HudProps) {
  const visibleEntries = panelEntries(panel, actor);
  const selected = visibleEntries.find(entry => entry.name === selectedEntry);

  return (
    <aside className="hud" aria-label="战斗操作">
      <p className="hud-message" role="status">{message}</p>
      <div className="hud-frame">
        <div className={`hud-profile faction-${actor.side}`}>
          <div className="profile-medallion"><Portrait actor={actor} /></div>
          <div className="profile-label">
            <strong>{actor.name}</strong>
            <span>{actor.side === "player" ? "我方" : "敌方"}</span>
          </div>
        </div>

        <div className="hud-panel">
          <div className="hud-tabs" role="group" aria-label="角色面板">
            {tabs.map(tab => (
              <button key={tab} type="button" aria-pressed={tab === panel} onClick={() => onPanel(tab)}>
                {tab}
              </button>
            ))}
          </div>
          <div className="entry-list" aria-label={panel}>
            {visibleEntries.map(entry => (
              <button
                key={entry.name}
                type="button"
                className="entry"
                aria-pressed={entry.name === selectedEntry}
                onClick={() => onEntry(entry.name)}
              >
                <span className="entry-icon" aria-hidden="true">{entry.icon}</span>
                <strong>{entry.name}</strong>
                <span className="entry-value">{entry.value}</span>
              </button>
            ))}
          </div>
          {selected && <p className="entry-detail" aria-live="polite">{selected.detail}</p>}
        </div>

        <div className="movement">
          <div className="movement-ring">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle className="ring-border" cx="50" cy="50" r="48" />
              <circle className="ring-border" cx="50" cy="50" r="33" />
              {Array.from({ length: maxMovement }, (_, index) => (
                <circle
                  key={index}
                  className={index < remaining ? "ring-segment is-filled" : "ring-segment"}
                  cx="50"
                  cy="50"
                  r="40"
                  pathLength={maxMovement}
                  strokeDasharray={`0.83 ${maxMovement - 0.83}`}
                  transform={`rotate(${-90 + (index + 0.085) * 360 / maxMovement} 50 50)`}
                />
              ))}
            </svg>
            <button type="button" className="end-turn" aria-label="跳过回合" onClick={onEndTurn}>
              <span>跳过</span><span>回合</span>
            </button>
          </div>
          <span className="movement-label" role="meter" aria-label="剩余移动格数" aria-valuemin={0}
            aria-valuemax={maxMovement} aria-valuenow={remaining}>移动力</span>
        </div>
      </div>
    </aside>
  );
}
