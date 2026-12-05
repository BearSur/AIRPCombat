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
  return Boolean(getTerrainExtension(battle)?.surfaceEffects?.some(surface => surface.fromMap));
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

/** 统一地表着色（地图开局自带区域受材质图层开关控制，战中地表常驻）+ 撤离点高亮框 */
export function buildPluginOverlayShapes(board, scene, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  if (!ext) return [];
  const shapes = [];

  if (Array.isArray(ext.surfaceEffects)) {
    for (const surface of ext.surfaceEffects) {
      if (surface.fromMap && !terrainLayerOn) continue;
      const color = surface.visual?.color ?? (surface.fromMap ? '#9c7848' : '#e08b3b');
      const opacity = surface.visual?.opacity ?? (surface.fromMap ? 0.42 : 0.48);
      if (surface.fromMap) {
        for (const cell of surface.cells ?? []) {
          const pts = projectedQuadPoints(board, scene, cell.x, cell.y, 0.03);
          shapes.push(
            `<polygon class="terrain-tint-poly" points="${pts}" fill="${html(color)}" fill-opacity="${opacity}"/>`,
          );
        }
        continue;
      }
      const badge = (surface.name || '').slice(0, 1);
      for (const cell of surface.cells ?? []) {
        const pts = projectedQuadPoints(board, scene, cell.x, cell.y, 0.06);
        shapes.push(
          `<polygon class="surface-poly" points="${pts}" fill="${html(color)}" fill-opacity="${opacity}" stroke="${html(color)}"/>`,
        );
        if (badge) {
          const z = tileZ(board, scene, cell.x, cell.y);
          const [px, py] = scene.project(cell.x + 0.82, cell.y + 0.24, z);
          shapes.push(`<text class="surface-badge" x="${px.toFixed(1)}" y="${py.toFixed(1)}" text-anchor="middle">${html(badge)}</text>`);
        }
      }
    }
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
  btn.textContent = terrainLayerOn ? '材质图层：开' : '材质图层：关';
}
