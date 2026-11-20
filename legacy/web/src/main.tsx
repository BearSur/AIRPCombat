import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { actors, board, cellKey, findReachable, maxMovement, obstacles, player, tileSize } from "./battle";
import type { Actor, Cell } from "./battle";
import { BattleHud, Portrait, TurnOrder } from "./BattleHud";
import type { Panel } from "./hudEntries";
import { cellCenter, useBoardCamera } from "./useBoardCamera";
import mapArt from "./assets/autumn-trail.png";
import "./styles.css";

// 固定棋子和道具障碍都占据格子。
const blocked = [...obstacles, ...actors.filter(actor => actor.id !== player.id).map(actor => actor.start)];

// 首次打开与重置时提示如何进入移动模式。
const initialMessage = "点击巡林客，查看可移动范围";

// 把棋子或高亮格定位到地图内的格子左上角。
function tilePosition(cell: Cell): CSSProperties {
  return { left: cell.x * tileSize, top: cell.y * tileSize };
}

// 格子的可访问名称，公开从 1 开始的行列号。
function tileLabel(cell: Cell, cost: number): string {
  return `第 ${cell.x + 1} 列，第 ${cell.y + 1} 行，消耗 ${cost} 格移动力`;
}

// 纯前端场景的交互与布局入口。
function App() {
  const [position, setPosition] = useState(player.start);
  const [remaining, setRemaining] = useState(maxMovement);
  const [inspected, setInspected] = useState(player);
  const [showRange, setShowRange] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>("物品");
  // 角色面板当前显示的页码。
  const [page, setPage] = useState(0);
  const [selectedEntry, setSelectedEntry] = useState<string | null>(null);
  const [message, setMessage] = useState(initialMessage);

  const paths = useMemo(
    () => showRange ? findReachable(position, remaining, blocked) : new Map<string, Cell[]>(),
    [showRange, position, remaining],
  );
  const preview = hoveredKey ? paths.get(hoveredKey) : undefined;

  // 获取当前位置，固定棋子沿用场景中的起始位置。
  function actorPosition(actor: Actor): Cell {
    return actor.id === player.id ? position : actor.start;
  }

  // 查看棋子时只允许巡林客进入移动模式。
  function inspect(actor: Actor) {
    setInspected(actor);
    setHoveredKey(null);
    const canMove = actor.id === player.id;
    setShowRange(canMove);
    if (canMove) {
      setMessage(remaining ? "点击蓝色格子移动" : "移动力已用尽，点击跳过回合补满");
      return;
    }
    setPanel("状态");
    setPage(0);
    setSelectedEntry(null);
    setMessage(`正在查看${actor.name}`);
  }

  // 确认可达路径并按路径长度扣除移动格数。
  function move(cell: Cell) {
    const path = paths.get(cellKey(cell));
    if (!path) return;

    const nextRemaining = remaining - path.length;
    setPosition(cell);
    setRemaining(nextRemaining);
    setHoveredKey(null);
    setMessage(nextRemaining
      ? `已移动 ${path.length} 格 · 剩余 ${nextRemaining} 格`
      : `已移动 ${path.length} 格 · 移动力已用尽`);
  }

  // 点击棋子时查看它，点击空格时尝试移动。
  function handleMapTap(cell: Cell) {
    const key = cellKey(cell);
    const actor = actors.find(candidate => cellKey(actorPosition(candidate)) === key);
    if (actor) inspect(actor);
    else move(cell);
  }

  // 以鼠标指向的格子预览最短路径。
  function handleHover(cell: Cell | null) {
    setHoveredKey(cell ? cellKey(cell) : null);
  }

  const camera = useBoardCamera(player.start, handleMapTap, handleHover);

  // 从顶部头像定位并查看对应棋子。
  function focusActor(actor: Actor) {
    inspect(actor);
    setPanel("状态");
    setPage(0);
    setSelectedEntry(null);
    camera.focus(actorPosition(actor));
  }

  // 将画像下的 Q 也用作键盘定位入口。
  const focusPlayer = useEffectEvent(() => focusActor(player));

  useEffect(() => {
    // 只处理单独的 Q 键，避免拦截浏览器快捷键。
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "q" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        focusPlayer();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 通过按钮触发地图操作时，只接受键盘或辅助技术生成的点击。
  function keyboardActivate(event: MouseEvent<HTMLButtonElement>, cell: Cell) {
    if (event.detail === 0) handleMapTap(cell);
  }

  // 切换标签时收起之前查看的条目。
  function selectPanel(nextPanel: Panel) {
    if (nextPanel === panel) return;
    setPanel(nextPanel);
    setPage(0);
    setSelectedEntry(null);
  }

  // 翻页时清除上一页的选中条目。
  function selectPage(nextPage: number) {
    if (nextPage === page) return;
    setPage(nextPage);
    setSelectedEntry(null);
  }

  // 点击同一个条目可收起说明。
  function selectEntry(name: string) {
    setSelectedEntry(selectedEntry === name ? null : name);
  }

  // 跳过当前回合，清除移动范围并补满移动力。
  function endTurn() {
    setRemaining(maxMovement);
    setShowRange(false);
    setHoveredKey(null);
    setInspected(player);
    setSelectedEntry(null);
    setMessage("回合已结束 · 移动力已补满");
  }

  // 恢复棋子、镜头与面板的初始状态。
  function reset() {
    setPosition(player.start);
    setRemaining(maxMovement);
    setInspected(player);
    setShowRange(false);
    setHoveredKey(null);
    setPanel("物品");
    setPage(0);
    setSelectedEntry(null);
    setMessage(initialMessage);
    camera.focus(player.start, true);
  }

  return (
    <main className="battle">
      <div
        className={`viewport ${camera.dragging ? "is-dragging" : ""}`}
        ref={camera.viewport}
        role="region"
        aria-label="秋林战场地图"
        onPointerDown={camera.onPointerDown}
        onPointerMove={camera.onPointerMove}
        onPointerUp={camera.onPointerUp}
        onPointerCancel={camera.onPointerCancel}
        onLostPointerCapture={camera.onPointerCancel}
        onPointerLeave={() => handleHover(null)}
      >
        <div
          className="board"
          style={{
            width: board.columns * tileSize,
            height: board.rows * tileSize,
            "--tile": `${tileSize}px`,
            transform: `translate(${camera.camera.x}px, ${camera.camera.y}px) scale(${camera.camera.scale})`,
          } as CSSProperties}
        >
          <img className="map-art" src={mapArt} alt="" draggable={false} />

          {obstacles.map(cell => (
            <div className="blocked" key={cellKey(cell)} style={tilePosition(cell)} aria-hidden="true" />
          ))}

          {[...paths].map(([key, path]) => {
            const cell = path[path.length - 1];
            return (
              <button
                key={key}
                className={`reachable ${hoveredKey === key ? "is-destination" : ""}`}
                type="button"
                style={tilePosition(cell)}
                aria-label={tileLabel(cell, path.length)}
                onClick={event => keyboardActivate(event, cell)}
                onFocus={() => handleHover(cell)}
                onBlur={() => handleHover(null)}
              />
            );
          })}

          {preview && (
            <svg className="path-preview" aria-hidden="true" width="100%" height="100%">
              <polyline points={[position, ...preview].map(cell => {
                const center = cellCenter(cell);
                return `${center.x},${center.y}`;
              }).join(" ")} />
              <text x={cellCenter(preview[preview.length - 1]).x} y={cellCenter(preview[preview.length - 1]).y + 4}>
                {preview.length}
              </text>
            </svg>
          )}

          {actors.map(actor => {
            const cell = actorPosition(actor);
            return (
              <button
                className={`token faction-${actor.side}`}
                key={actor.id}
                type="button"
                style={tilePosition(cell)}
                aria-label={`${actor.name} · ${actor.side === "player" ? "我方" : "敌方"}`}
                aria-pressed={actor.id === inspected.id && (actor.id !== player.id || showRange)}
                title={actor.name}
                onClick={event => keyboardActivate(event, cell)}
              >
                <Portrait actor={actor} />
              </button>
            );
          })}
        </div>
      </div>

      <header className="battle-header">
        <h1 className="sr-only">秋林伏击</h1>
        <TurnOrder inspected={inspected} onInspect={focusActor} />
      </header>

      <BattleHud actor={inspected} panel={panel} page={page} selectedEntry={selectedEntry} remaining={remaining}
        message={message} onPanel={selectPanel} onPage={selectPage} onEntry={selectEntry} onEndTurn={endTurn}
        onFocusPlayer={() => focusActor(player)} onReset={reset} onZoom={camera.zoomBy} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
