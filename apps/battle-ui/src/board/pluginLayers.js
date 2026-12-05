import { html } from '../icons.js';
import { $, alive, canAct, cellHeightAt, currentUnit, hooks, runtime, ui } from '../state.js';
import { gridDistance3D121, isEvacuationProp, isUnitOnEvacuationPoint, resolveSelectedAction } from '../targeting.js';
import { quad, toRenderLevel } from './camera.js';
import { computeTokenScale } from './tokens.js';

export { isEvacuationProp, isUnitOnEvacuationPoint };

export const TERRAIN_PLUGIN_ID = 'builtin.terrain-props';

let terrainLayerOn = true;

export function getTerrainCatalog(battle = ui.battle) {
  return battle?.catalog?.[TERRAIN_PLUGIN_ID] ?? null;
}

export function getTerrainExtension(battle = ui.battle) {
  return battle?.extensions?.[TERRAIN_PLUGIN_ID] ?? null;
}

export function hasTerrainTintData(battle = ui.battle) {
  return Boolean(getTerrainExtension(battle)?.surfaceEffects?.length);
}

export function isTerrainLayerEnabled() {
  return terrainLayerOn;
}

export function toggleTerrainLayer() {
  terrainLayerOn = !terrainLayerOn;
  syncTerrainLayerToggleButton();
  hooks.renderOverlay();
}

export function surfacesAt(x, y, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  if (!ext?.surfaceEffects?.length) return [];
  return ext.surfaceEffects.filter(surface => surface.cells?.some(cell => cell.x === x && cell.y === y));
}

export function propsAt(x, y, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  if (!ext?.props?.length) return [];
  return ext.props.filter(prop => prop.gridPosition?.x === x && prop.gridPosition?.y === y);
}

/**
 * 汇总选中格的全部场景物件与地表信息，用于战斗记录上方直接展开的「格子详情卡」；
 * 无物件且无地表时返回 null。
 */
export function buildSelectedCellTerrainInfo(cell, battle = ui.battle) {
  if (!cell || !battle) return null;
  const props = propsAt(cell.x, cell.y, battle);
  const surfaces = surfacesAt(cell.x, cell.y, battle);
  if (props.length === 0 && surfaces.length === 0) return null;

  const entries = [];
  let hasDanger = false;
  let accentColor = '';

  for (const prop of props) {
    const isEvac = isEvacuationProp(prop);
    const color = prop.visual?.color || (isEvac ? '#3ec97d' : '#e2bc79');
    const tags = [];
    if (prop.hp) tags.push(`耐久 ${prop.hp.current}/${prop.hp.max}`);
    if (prop.blocksMovement) tags.push('阻挡移动');
    if (prop.blocksLineOfSight) tags.push('阻挡视线');
    if (prop.pushable) tags.push('可推挤');
    if (prop.remainingRounds !== null && prop.remainingRounds !== undefined) {
      tags.push(`剩余 ${prop.remainingRounds} 轮`);
    }
    if (prop.hazardLabel) {
      tags.push(prop.hazardLabel);
      hasDanger = true;
    }
    if (!accentColor) accentColor = color;
    const extraLines = [
      ...Object.values(prop.effect ?? {}),
      ...Object.values(prop.specialRules ?? {}),
    ].filter(Boolean);
    entries.push({
      kind: 'prop',
      badge: '物件',
      name: prop.name || '场景物件',
      color,
      iconUrl: resolvePropIconUrl(prop, battle),
      fallback: (prop.name || prop.category || '物').slice(0, 1),
      tags,
      rules: prop.description || '',
      extraLines,
    });
  }

  for (const surface of surfaces) {
    const color = surface.visual?.color ?? (surface.fromMap ? '#c8b48e' : '#e08b3b');
    const tags = [];
    if (surface.passable === false) tags.push('不可步行');
    if ((surface.extraMoveCost ?? 0) > 0) tags.push(`移动 +${surface.extraMoveCost}`);
    if (surface.remainingRounds !== null && surface.remainingRounds !== undefined) {
      tags.push(`剩余 ${surface.remainingRounds} 轮`);
    }
    if (surface.hazardLabel) {
      tags.push(surface.hazardLabel);
      hasDanger = true;
    }
    accentColor = color;
    const extraLines = [
      ...Object.values(surface.effect ?? {}),
      ...Object.values(surface.specialRules ?? {}),
    ].filter(Boolean);
    entries.push({
      kind: surface.fromMap ? 'terrain' : 'surface',
      badge: surface.fromMap ? '地形' : '地表',
      name: surface.name || '地表',
      color,
      iconUrl: '',
      fallback: '',
      tags,
      rules: surface.description || '',
      extraLines,
    });
  }

  const names = entries.map(entry => entry.name);
  const chipLabel = names.length <= 2
    ? names.join(' · ')
    : `${names.slice(0, 2).join(' · ')} +${names.length - 2}`;

  return {
    cell: { x: cell.x, y: cell.y },
    chipLabel,
    accentColor: accentColor || '#e2bc79',
    hasDanger,
    entries,
  };
}

function ensureCellInspectorElement() {
  if (typeof document === 'undefined') return null;
  let panel = $('#cell-inspector');
  if (panel) return panel;
  const hud = $('#hud');
  if (!hud) return null;
  panel = document.createElement('section');
  panel.id = 'cell-inspector';
  panel.className = 'glass cell-inspector';
  panel.hidden = true;
  panel.setAttribute('aria-label', '格子详情');
  panel.addEventListener('pointerdown', event => event.stopPropagation());
  panel.addEventListener('click', event => event.stopPropagation());
  const log = $('#log');
  if (log && log.parentNode === hud) log.after(panel);
  else hud.append(panel);
  return panel;
}

/** 图层 5：点击格子/物件后，在战斗记录上方直接展开展示该格的物件与地表详情 */
export function renderProjectedCellTip(board, scene, battle = ui.battle) {
  const legacyLayer = $('#cell-tip');
  if (legacyLayer?.childElementCount) {
    legacyLayer.replaceChildren();
    legacyLayer.dataset.sig = '';
  }
  const panel = ensureCellInspectorElement();
  if (!panel) return;
  const actor = currentUnit(battle);
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const activeCell = selected ? null : (ui.pendingMoveCell ?? ui.selectedMapCell);
  const info = board && scene && activeCell ? buildSelectedCellTerrainInfo(activeCell, battle) : null;
  if (!info) {
    if (!panel.hidden || panel.dataset.sig) {
      panel.hidden = true;
      panel.replaceChildren();
      panel.dataset.sig = '';
    }
    return;
  }

  const sig = JSON.stringify([
    info.cell.x,
    info.cell.y,
    info.entries.map(entry => [entry.kind, entry.name, entry.iconUrl, entry.tags.join(','), entry.rules, entry.extraLines.join('|')]),
  ]);

  panel.hidden = false;
  if (panel.dataset.sig === sig && panel.childElementCount) return;
  panel.dataset.sig = sig;
  panel.replaceChildren();

  const head = document.createElement('div');
  head.className = 'cell-tip-head';
  head.innerHTML = `<b>格子详情</b><span>(${info.cell.x}, ${info.cell.y})</span>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cell-tip-close';
  closeBtn.setAttribute('aria-label', '关闭格子详情');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', event => {
    event.stopPropagation();
    ui.selectedMapCell = null;
    ui.pendingMoveCell = null;
    ui.pendingMovePath = null;
    ui.cellTipExpanded = false;
    hooks.renderDock();
    hooks.renderOverlay();
  });
  head.append(closeBtn);
  panel.append(head);

  const list = document.createElement('div');
  list.className = 'cell-tip-list';
  for (const entry of info.entries) {
    const item = document.createElement('div');
    item.className = `cell-tip-item is-${entry.kind}`;
    item.style.setProperty('--item-accent', entry.color);
    const thumbHtml = entry.kind === 'prop'
      ? `<span class="cell-prop-thumb" style="border-color:${html(entry.color)}"><span class="board-prop-fallback" aria-hidden="true">${html(entry.fallback)}</span>${entry.iconUrl ? `<img class="prop-art-img" src="${html(entry.iconUrl)}" alt="" referrerpolicy="no-referrer">` : ''}</span>`
      : '';
    const tagsHtml = entry.tags.length
      ? `<div class="cell-tip-tags">${entry.tags.map(tag => `<span>${html(tag)}</span>`).join('')}</div>`
      : '';
    const rulesHtml = entry.rules ? `<p class="cell-tip-desc">${html(entry.rules)}</p>` : '';
    const extrasHtml = entry.extraLines.map(line => `<p class="cell-tip-desc">${html(line)}</p>`).join('');
    item.innerHTML = `<div class="cell-tip-item-h">${thumbHtml}<i class="cell-tip-kind">${html(entry.badge)}</i><strong>${html(entry.name)}</strong></div>${tagsHtml}${rulesHtml}${extrasHtml}`;
    list.append(item);
  }
  panel.append(list);
}

function tileZ(board, scene, x, y) {
  const tile = board.tiles[y * board.width + x];
  return (tile ? tile.renderLevel : toRenderLevel(cellHeightAt(x, y))) * scene.heightScale;
}

function projectedQuadPoints(board, scene, x, y, inset = 0.04) {
  const z = tileZ(board, scene, x, y);
  return quad(scene.project, x + inset, y + inset, z, 1 - inset * 2, 1 - inset * 2)
    .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
}

const CARDINAL_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 按上下左右 4 邻接（不含斜向）将地表坐标拆分为独立连续块 */
export function splitSurfaceComponents(cells = []) {
  const cellMap = new Map();
  for (const cell of cells) {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) continue;
    cellMap.set(`${cell.x},${cell.y}`, { x: cell.x, y: cell.y });
  }
  const visited = new Set();
  const components = [];
  for (const [startKey, startCell] of cellMap) {
    if (visited.has(startKey)) continue;
    const queue = [startCell];
    const group = [];
    const keySet = new Set([startKey]);
    visited.add(startKey);
    while (queue.length) {
      const cur = queue.shift();
      group.push(cur);
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nk = `${cur.x + dx},${cur.y + dy}`;
        if (visited.has(nk) || !cellMap.has(nk)) continue;
        visited.add(nk);
        keySet.add(nk);
        queue.push(cellMap.get(nk));
      }
    }
    components.push({ cells: group, keySet });
  }
  return components;
}

/** 计算连通块内每个格到块外边界的 4 邻接内距（类似网格版 Pole of Inaccessibility） */
function computeInteriorDepths(component) {
  const depths = new Map();
  const queue = [];
  for (const cell of component.cells) {
    const k = `${cell.x},${cell.y}`;
    const touchesOutside = CARDINAL_DIRS.some(([dx, dy]) => !component.keySet.has(`${cell.x + dx},${cell.y + dy}`));
    if (touchesOutside) {
      depths.set(k, 1);
      queue.push(cell);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curDepth = depths.get(`${cur.x},${cur.y}`);
    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nk = `${nx},${ny}`;
      if (!component.keySet.has(nk) || depths.has(nk)) continue;
      depths.set(nk, curDepth + 1);
      queue.push({ x: nx, y: ny });
    }
  }
  return depths;
}

/** 为不规则连续地形块挑选最居中的视觉标签锚点（保证落在地形内部，优先避开单位/阻挡物件与已占用标签） */
function pickComponentLabelAnchor(component, board, scene, occupiedKeys, usedAnchorCounts) {
  let sumX = 0;
  let sumY = 0;
  for (const cell of component.cells) {
    sumX += cell.x + 0.5;
    sumY += cell.y + 0.5;
  }
  const cx = sumX / component.cells.length;
  const cy = sumY / component.cells.length;

  // 若规则/平坦多格块的几何质心四向均在块内且同高无遮挡，直接锚在精确几何中心（如 2×2、2×3、1×4）
  if (component.cells.length >= 2) {
    const probeOffsets = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];
    const probeCells = probeOffsets.map(([ox, oy]) => ({ x: Math.floor(cx + ox), y: Math.floor(cy + oy) }));
    const allInside = probeCells.every(p => component.keySet.has(`${p.x},${p.y}`));
    if (allInside) {
      const baseZ = tileZ(board, scene, probeCells[0].x, probeCells[0].y);
      const flat = probeCells.every(p => Math.abs(tileZ(board, scene, p.x, p.y) - baseZ) < 1e-4);
      const anyOccupied = probeCells.some(p => occupiedKeys.has(`${p.x},${p.y}`));
      const anchorKey = `pt:${cx.toFixed(2)},${cy.toFixed(2)}`;
      if (flat && !anyOccupied) {
        const stackIdx = usedAnchorCounts.get(anchorKey) ?? 0;
        usedAnchorCounts.set(anchorKey, stackIdx + 1);
        return { x: cx, y: cy, z: baseZ, stackIdx };
      }
    }
  }

  // 不规则或凹多边形：在块内真实格中选「内距最深 + 离质心最近 + 尽量无遮挡/未叠字」的格子
  const depths = computeInteriorDepths(component);
  let bestCell = component.cells[0];
  let bestScore = Infinity;
  for (const cell of component.cells) {
    const k = `${cell.x},${cell.y}`;
    const depth = depths.get(k) ?? 1;
    const dist = Math.hypot((cell.x + 0.5) - cx, (cell.y + 0.5) - cy);
    const usedPenalty = (usedAnchorCounts.get(k) ?? 0) * 100;
    const occPenalty = occupiedKeys.has(k) ? 18 : 0;
    const score = usedPenalty + occPenalty - depth * 3.5 + dist;
    if (score < bestScore) {
      bestScore = score;
      bestCell = cell;
    }
  }
  const bestKey = `${bestCell.x},${bestCell.y}`;
  const stackIdx = usedAnchorCounts.get(bestKey) ?? 0;
  usedAnchorCounts.set(bestKey, stackIdx + 1);
  return {
    x: bestCell.x + 0.5,
    y: bestCell.y + 0.5,
    z: tileZ(board, scene, bestCell.x, bestCell.y),
    stackIdx,
  };
}

/** 为被点中的 4 邻接连通地形块绘制柔和提亮 + 清晰连续外轮廓包边（不画内部格线） */
function buildComponentOutlineShapes(component, color, board, scene) {
  const washes = [];
  const underEdges = [];
  const topEdges = [];
  for (const cell of component.cells) {
    const { x, y } = cell;
    const pts = projectedQuadPoints(board, scene, x, y, 0.03);
    washes.push(`<polygon class="surface-region-wash" points="${pts}"/>`);

    const z = tileZ(board, scene, x, y);
    const inset = 0.03;
    const edges = [
      { dx: 0, dy: -1, x1: x + inset, y1: y + inset, x2: x + 1 - inset, y2: y + inset },
      { dx: 1, dy: 0, x1: x + 1 - inset, y1: y + inset, x2: x + 1 - inset, y2: y + 1 - inset },
      { dx: 0, dy: 1, x1: x + 1 - inset, y1: y + 1 - inset, x2: x + inset, y2: y + 1 - inset },
      { dx: -1, dy: 0, x1: x + inset, y1: y + 1 - inset, x2: x + inset, y2: y + inset },
    ];
    for (const edge of edges) {
      if (component.keySet.has(`${x + edge.dx},${y + edge.dy}`)) continue;
      const [px1, py1] = scene.project(edge.x1, edge.y1, z);
      const [px2, py2] = scene.project(edge.x2, edge.y2, z);
      const coords = `x1="${px1.toFixed(1)}" y1="${py1.toFixed(1)}" x2="${px2.toFixed(1)}" y2="${py2.toFixed(1)}"`;
      underEdges.push(`<line class="surface-region-halo" ${coords} style="--region-color:${html(color)}"/>`);
      topEdges.push(`<line class="surface-region-edge" ${coords} style="--region-color:${html(color)}"/>`);
    }
  }
  return [...washes, ...underEdges, ...topEdges];
}

/** 统一地表着色（每片 4 邻接连通块仅中心 1 个标签；点击时淡外轮廓框选同连通块；关闭地表图层时全部隐藏）+ 撤离点高亮框 */
export function buildPluginOverlayShapes(board, scene, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  if (!ext) return [];
  const shapes = [];

  if (terrainLayerOn && Array.isArray(ext.surfaceEffects)) {
    const actor = currentUnit(battle);
    const selected = canAct() ? resolveSelectedAction(actor) : null;
    const activeCell = selected ? null : (ui.pendingMoveCell ?? ui.selectedMapCell);
    const activeKey = activeCell ? `${activeCell.x},${activeCell.y}` : '';

    const occupiedKeys = new Set();
    for (const unit of battle?.units ?? []) {
      if (alive(unit) && unit.position) occupiedKeys.add(`${unit.position.x},${unit.position.y}`);
    }
    for (const prop of ext.props ?? []) {
      if (prop.blocksMovement && prop.gridPosition) occupiedKeys.add(`${prop.gridPosition.x},${prop.gridPosition.y}`);
    }

    const outlineShapes = [];
    const labelShapes = [];
    const usedAnchorCounts = new Map();

    for (const surface of ext.surfaceEffects) {
      const color = surface.visual?.color ?? (surface.fromMap ? '#9c7848' : '#e08b3b');
      const opacity = surface.visual?.opacity ?? (surface.fromMap ? 0.42 : 0.48);
      const badge = (surface.badge || surface.name || '').trim().slice(0, 2);
      const inset = surface.fromMap ? 0.03 : 0.06;
      const polyClass = surface.fromMap ? 'terrain-tint-poly' : 'surface-poly';
      const strokeAttr = surface.fromMap ? '' : ` stroke="${html(color)}"`;
      const components = splitSurfaceComponents(surface.cells);

      for (const component of components) {
        for (const cell of component.cells) {
          const pts = projectedQuadPoints(board, scene, cell.x, cell.y, inset);
          shapes.push(
            `<polygon class="${polyClass}" points="${pts}" fill="${html(color)}" fill-opacity="${opacity}"${strokeAttr}/>`,
          );
        }

        if (activeKey && component.keySet.has(activeKey)) {
          outlineShapes.push(...buildComponentOutlineShapes(component, color, board, scene));
        }

        if (badge) {
          const anchor = pickComponentLabelAnchor(component, board, scene, occupiedKeys, usedAnchorCounts);
          const [px, py] = scene.project(anchor.x, anchor.y, anchor.z);
          const offsetY = anchor.stackIdx * 13;
          const badgeCls = surface.fromMap ? 'surface-badge is-map' : 'surface-badge';
          labelShapes.push(
            `<text class="${badgeCls}" x="${px.toFixed(1)}" y="${(py + offsetY).toFixed(1)}" text-anchor="middle" dominant-baseline="central">${html(badge)}</text>`,
          );
        }
      }
    }

    shapes.push(...outlineShapes, ...labelShapes);
  }

  if (Array.isArray(ext.props)) {
    for (const prop of ext.props) {
      if (!isEvacuationProp(prop) || !prop.gridPosition) continue;
      const pts = projectedQuadPoints(board, scene, prop.gridPosition.x, prop.gridPosition.y, 0.05);
      shapes.push(`<polygon class="evac-zone-poly" points="${pts}"/>`);
    }
  }

  return shapes;
}

export function resolvePropIconUrl(prop, battle = ui.battle) {
  const imageUrl = typeof prop?.visual?.imageUrl === 'string' ? prop.visual.imageUrl.trim() : '';
  if (imageUrl) return imageUrl;
  const iconKey = typeof prop?.visual?.iconKey === 'string' ? prop.visual.iconKey.trim() : '';
  if (!iconKey) return '';
  const file = runtime.propIconFiles.get(iconKey)
    ?? getTerrainCatalog(battle)?.propIcons?.find(entry => entry.id === iconKey)?.file;
  return file ? `assets/props/${encodeURIComponent(file)}` : '';
}

function propIconMarkup(prop, iconUrl) {
  const fallback = (prop.name || prop.category || '物').slice(0, 1);
  const fallbackSpan = `<span class="board-prop-fallback" aria-hidden="true">${html(fallback)}</span>`;
  if (iconUrl) {
    return `${fallbackSpan}<img class="prop-art-img" src="${html(iconUrl)}" alt="" referrerpolicy="no-referrer">`;
  }
  return fallbackSpan;
}

function propTipEntry(prop) {
  const details = [];
  if (prop.hp) details.push(`耐久 ${prop.hp.current}/${prop.hp.max}`);
  if (prop.blocksMovement) details.push('阻挡移动');
  if (prop.blocksLineOfSight) details.push('阻挡视线');
  if (prop.pushable) details.push('可推挤');
  return {
    name: prop.name,
    type: '场景物件',
    target: `(${prop.gridPosition.x}, ${prop.gridPosition.y})`,
    range: details.join(' · ') || undefined,
    description: prop.description || '',
    remainingRounds: prop.remainingRounds,
    effect: prop.effect ?? {},
    specialRules: prop.specialRules ?? {},
  };
}

export function canInteractProp(prop, actor, battle = ui.battle, state = ui) {
  if (!prop || isEvacuationProp(prop) || !canAct(state) || !actor || !alive(actor)) return false;
  const a = { ...actor.position, height: cellHeightAt(actor.position.x, actor.position.y, battle) };
  const p = { ...prop.gridPosition, height: cellHeightAt(prop.gridPosition.x, prop.gridPosition.y, battle) };
  return gridDistance3D121(a, p) <= 1;
}

export function canShoveProp(prop, actor, battle = ui.battle, state = ui) {
  if (!prop?.pushable || !canAct(state) || !actor || !alive(actor)) return false;
  const a = { ...actor.position, height: cellHeightAt(actor.position.x, actor.position.y, battle) };
  const p = { ...prop.gridPosition, height: cellHeightAt(prop.gridPosition.x, prop.gridPosition.y, battle) };
  return gridDistance3D121(a, p) <= 1;
}

export function isPropTargetableByAction(prop, selected, actor, battle = ui.battle, state = ui) {
  if (!prop || !selected || isEvacuationProp(prop)) return false;
  if (selected.kind === 'skill' && selected.entry?.kind === 'shove') {
    return canShoveProp(prop, actor, battle, state);
  }
  if (selected.kind === 'skill' && selected.entry?.kind === 'interact') {
    return canInteractProp(prop, actor, battle, state);
  }
  return selected.targeting?.mode !== 'self' && selected.targeting?.mode !== 'cell';
}

const propMoveTimers = new Map();
const propMetaMap = new WeakMap();

/** 图层 4：棋盘物件立牌层（按 ID 复用 DOM 支持推挤位移动画 + 血条 + 悬停规则卡 + 点选/交互） */
export function renderProjectedProps(board, scene, battle = ui.battle) {
  const layer = $('#props');
  syncTerrainLayerToggleButton(battle);
  if (!layer) return;
  const ext = getTerrainExtension(battle);
  const props = ext?.props ?? [];
  if (!board || !scene || !props.length) {
    layer.replaceChildren();
    return;
  }

  const actor = currentUnit(battle);
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const isShoveSelected = Boolean(selected?.kind === 'skill' && selected.entry?.kind === 'shove');
  const isInteractSelected = Boolean(selected?.kind === 'skill' && selected.entry?.kind === 'interact');

  const existingById = new Map();
  for (const child of [...layer.children]) {
    const id = child.dataset?.propId;
    if (id) existingById.set(id, child);
  }
  const activeIds = new Set();

  for (const prop of props) {
    activeIds.add(prop.id);
    const { x, y } = prop.gridPosition;
    const z = tileZ(board, scene, x, y);
    const offsetX = prop.blocksMovement ? 0.5 : 0.26;
    const offsetY = prop.blocksMovement ? 0.5 : 0.78;
    const [sx, sy, pxPerCell] = scene.project(x + offsetX, y + offsetY, z);
    const propScale = computeTokenScale(Number.isFinite(pxPerCell) ? pxPerCell : 60);

    const isEvac = isEvacuationProp(prop);
    const targetable = isPropTargetableByAction(prop, selected, actor, battle);
    const gridPosKey = `${x},${y}`;
    const iconUrl = resolvePropIconUrl(prop, battle);

    let el = existingById.get(prop.id);
    const isNew = !el;
    if (!el) {
      el = document.createElement('div');
      el.dataset.propId = prop.id;
      el.dataset.gridPos = gridPosKey;
      el.addEventListener('pointerdown', event => event.stopPropagation());
      el.addEventListener('pointerenter', () => {
        const meta = propMetaMap.get(el);
        if (meta?.selected) hooks.showTip(el, propTipEntry(meta.prop));
      });
      el.addEventListener('pointerleave', () => hooks.hideTip());
      el.addEventListener('click', event => {
        event.stopPropagation();
        hooks.hideTip();
        const meta = propMetaMap.get(el);
        if (!meta) return;
        if (meta.targetable) {
          hooks.submitPropTarget?.(meta.prop);
          return;
        }
        hooks.clickCell({ x: meta.prop.gridPosition.x, y: meta.prop.gridPosition.y }, null);
      });
      layer.append(el);
    }

    // 仅当物件逻辑格坐标变化（例如被推挤位移）时开启平滑位移动画，日常镜头平移零延迟
    if (!isNew && el.dataset.gridPos !== gridPosKey) {
      el.dataset.gridPos = gridPosKey;
      el.classList.add('is-moving');
      clearTimeout(propMoveTimers.get(prop.id));
      propMoveTimers.set(prop.id, setTimeout(() => {
        el.classList.remove('is-moving');
        propMoveTimers.delete(prop.id);
      }, 360));
    }

    propMetaMap.set(el, { prop, targetable, selected, actor, battle });

    el.classList.add('board-prop');
    el.classList.toggle('is-ground', !prop.blocksMovement);
    el.classList.toggle('is-evacuation', isEvac);
    el.classList.toggle('is-targetable', targetable);
    el.classList.toggle('is-pushable', isShoveSelected && targetable);
    el.classList.toggle('is-interactable', isInteractSelected && targetable);
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -65%) scale(${propScale.toFixed(4)})`;

    const contentSig = JSON.stringify([
      prop.name,
      prop.category,
      iconUrl,
      prop.visual?.color ?? '',
      prop.remainingRounds ?? null,
      prop.hp ? [prop.hp.current, prop.hp.max] : null,
    ]);
    if (el.dataset.contentSig !== contentSig) {
      el.dataset.contentSig = contentSig;
      el.replaceChildren();

      const badge = document.createElement('div');
      badge.className = 'board-prop-badge';
      if (prop.visual?.color && !isEvac) badge.style.borderColor = prop.visual.color;
      badge.innerHTML = propIconMarkup(prop, iconUrl);
      el.append(badge);

      if (prop.remainingRounds !== null && prop.remainingRounds !== undefined) {
        const rounds = document.createElement('span');
        rounds.className = 'board-prop-rounds';
        rounds.textContent = String(prop.remainingRounds);
        el.append(rounds);
      }

      if (prop.hp && prop.hp.max > 0) {
        const hpBar = document.createElement('div');
        hpBar.className = 'board-prop-hp';
        const fill = document.createElement('i');
        const pct = Math.max(0, Math.min(100, (prop.hp.current / prop.hp.max) * 100));
        fill.style.width = `${pct.toFixed(0)}%`;
        hpBar.append(fill);
        el.append(hpBar);
      }
    }
  }

  for (const [id, el] of existingById) {
    if (!activeIds.has(id)) {
      clearTimeout(propMoveTimers.get(id));
      propMoveTimers.delete(id);
      el.remove();
    }
  }
}

export function syncTerrainLayerToggleButton(battle = ui.battle) {
  let btn = $('#terrain-layer-toggle');
  const visible = hasTerrainTintData(battle);
  if (!visible) {
    if (btn) btn.hidden = true;
    return;
  }
  if (!btn && typeof document !== 'undefined') {
    const hud = $('#hud');
    if (!hud) return;
    btn = document.createElement('button');
    btn.id = 'terrain-layer-toggle';
    btn.type = 'button';
    btn.addEventListener('click', () => toggleTerrainLayer());
    hud.append(btn);
  }
  if (!btn) return;
  btn.hidden = false;
  btn.classList.toggle('is-on', terrainLayerOn);
  btn.textContent = terrainLayerOn ? '地表图层：开' : '地表图层：关';
}
