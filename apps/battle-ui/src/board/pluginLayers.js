import { html } from '../icons.js';
import { $, alive, canAct, cellHeightAt, currentUnit, hooks, ui } from '../state.js';
import { gridDistance3D121, isEvacuationProp, isUnitOnEvacuationPoint, resolveSelectedAction } from '../targeting.js';
import { quad, toRenderLevel } from './camera.js';

export { isEvacuationProp, isUnitOnEvacuationPoint };

export const TERRAIN_PLUGIN_ID = 'builtin.terrain-props';

const PROP_SVG = {
  bomb: '<circle cx="10.2" cy="14.8" r="5.8"/><path d="M13 9.7l1.8-1.8 1.4 1.4-1.8 1.8"/><path d="M15.6 8.6c1-1.6 2.2-2.2 3.4-1.6"/><path d="M19.5 3.2v2.4M17.2 4.5l1.6 1M21.5 6.8h-2.2"/><path d="M7.4 13.8a3.2 3.2 0 012.6-2.4" opacity=".5"/>',
  boulder: '<path d="M4.5 17.5l-1-5.5 4.2-6 6.8-1 5.5 4.8-1.2 7.7z"/><path d="M7.7 6l2.8 5.2 4.5 1.3M10.5 11.2L8 17.5" opacity=".55"/>',
  ice_wall: '<path d="M3.5 19.5L6.5 7l3.5 4.5L12.5 4l3 7.5L18 8l2.5 11.5z"/><path d="M12.5 4v15.5M6.5 7l1.5 12.5M18 8l-1 11.5" opacity=".5"/>',
  barricade: '<path d="M5 19L10.5 5M19 19L13.5 5"/><path d="M3.5 11h17M4 15.5h16"/><path d="M12 6.5v12.5" opacity=".6"/>',
  trap: '<path d="M3.5 15.5a8.5 8.5 0 0117 0"/><path d="M4.5 15.5l2.5-3.5 2.5 3 2.5-3.2 2.5 3.2 2.5-3.5 2.5 3.5"/><circle cx="12" cy="17" r="2"/><path d="M3.5 17h6.5M14 17h6.5" opacity=".6"/>',
  lever: '<path d="M5 19h14M12 19l5.2-11.5"/><circle cx="17.8" cy="6" r="2"/><path d="M8.5 19a3.5 3.5 0 017 0" opacity=".6"/>',
  fire: '<path d="M12 3c.8 3.6 5.5 5.6 5.5 10.5a5.5 5.5 0 01-11 0c0-2.6 1.6-3.8 2-6.3 1.6 1 2.6 2.6 2.7 4C12.7 9 12.6 6 12 3z"/>',
  ice: '<path d="M12 3L12 21M19.8 7.5L4.2 16.5M19.8 16.5L4.2 7.5"/><path d="M9.4 4.5L12 6.4L14.6 4.5M17.2 6L16.8 9.2L19.8 10.5M19.8 13.5L16.8 14.8L17.2 18M14.6 19.5L12 17.6L9.4 19.5M6.8 18L7.2 14.8L4.2 13.5M4.2 10.5L7.2 9.2L6.8 6"/>',
  oil: '<path d="M12 3.5s5 5.6 5 9.2a5 5 0 01-10 0c0-3.6 5-9.2 5-9.2z"/><path d="M4.5 19.5c2.5 1.2 12.5 1.2 15 0" opacity=".6"/>',
  poison: '<path d="M9.5 3.5h5M10.5 3.5v3L7 9.5v8.5a2 2 0 002 2h6a2 2 0 002-2V9.5l-3.5-3v-3"/><path d="M10 12.5l4 4M14 12.5l-4 4"/>',
  acid: '<path d="M12 3.5s3.5 4 3.5 6.5a3.5 3.5 0 01-7 0c0-2.5 3.5-6.5 3.5-6.5z"/><path d="M4 17.5c2-1.5 4-1.5 6 0s4 1.5 6 0 2.5-1 4 0"/><path d="M6.5 14l1.2 1.2M17.5 14l-1.2 1.2M7 20.5h10" opacity=".55"/>',
  electric: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
  rubble: '<path d="M3 18.5l2.5-6 4.5-1 2.2 7z"/><path d="M11 18.5l2-7.5 4.5-2.5 3.5 4.5-1 5.5z"/><path d="M15.5 11.5l1.5 7" opacity=".55"/>',
  web: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M12 6.8a6 6 0 004.5 2.6 6 6 0 000 5.2 6 6 0 00-4.5 2.6 6 6 0 00-4.5-2.6 6 6 0 000-5.2A6 6 0 0012 6.8z" opacity=".8"/><path d="M12 9.5a3 3 0 002.2 1.3 3 3 0 000 2.4 3 3 0 00-2.2 1.3 3 3 0 00-2.2-1.3 3 3 0 000-2.4A3 3 0 0012 9.5z" opacity=".55"/>',
  smoke: '<path d="M6.5 16a3.8 3.8 0 01.8-7.5A4.8 4.8 0 0116.5 9a3.5 3.5 0 01.5 7z"/><path d="M5 19.2h8.5M16 19.2h3" opacity=".55"/>',
  custom: '<path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8z"/><path d="M19 2.5v3.5M17.25 4.25h3.5"/>',
  exit: '<path d="M4 20V4h8.5v3.5M4 20h8.5v-3"/><circle cx="15.2" cy="6.5" r="1.4"/><path d="M11.8 11.2l3.1-1.9 2.4 2.4 2.7-.5"/><path d="M14.9 9.3l-1.4 4.5 2.5 2.5V20"/><path d="M13.5 13.8l-2.8 2.4"/>',
};

let terrainLayerOn = true;

export function getTerrainCatalog(battle = ui.battle) {
  return battle?.catalog?.[TERRAIN_PLUGIN_ID] ?? null;
}

export function getTerrainExtension(battle = ui.battle) {
  return battle?.extensions?.[TERRAIN_PLUGIN_ID] ?? null;
}

export function hasTerrainTintData(battle = ui.battle) {
  return Boolean(getTerrainExtension(battle)?.terrains?.length);
}

export function isTerrainLayerEnabled() {
  return terrainLayerOn;
}

export function toggleTerrainLayer() {
  terrainLayerOn = !terrainLayerOn;
  syncTerrainLayerToggleButton();
  hooks.renderOverlay();
}

export function terrainAt(x, y, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  const cat = getTerrainCatalog(battle);
  if (!ext || !cat) return null;
  const hit = ext.terrains?.find(entry => entry.x === x && entry.y === y);
  if (!hit) return null;
  return cat.terrains?.[hit.terrainId] ?? { id: hit.terrainId, name: hit.terrainId };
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
 * 汇总选中格的非普通基底地形与动态地表信息，合并为单一可折叠提示数据；
 * 普通地面且无动态地表时返回 null。
 */
export function buildSelectedCellTerrainInfo(cell, battle = ui.battle) {
  if (!cell || !battle) return null;
  const cat = getTerrainCatalog(battle);
  const rawTerrain = terrainAt(cell.x, cell.y, battle);
  const terrain = rawTerrain && rawTerrain.id !== 'normal' ? rawTerrain : null;
  const surfaces = surfacesAt(cell.x, cell.y, battle);
  if (!terrain && surfaces.length === 0) return null;

  const entries = [];
  let hasDanger = false;
  let accentColor = '';
  let iconKey = '';

  if (terrain) {
    const tags = [];
    if (terrain.passable === false) tags.push('不可步行');
    if ((terrain.extraMoveCost ?? 0) > 0) tags.push(`移动 +${terrain.extraMoveCost}`);
    if (terrain.hazardLabel) {
      tags.push(terrain.hazardLabel);
      hasDanger = true;
    }
    if (terrain.visual?.color) accentColor = terrain.visual.color;
    entries.push({
      kind: 'terrain',
      badge: '地形',
      name: terrain.name || terrain.id,
      color: terrain.visual?.color || '#c8b48e',
      tags,
      rules: terrain.rules || '',
      extraLines: [],
    });
  }

  for (const surface of surfaces) {
    const preset = cat?.surfaceEffects?.[surface.type];
    const color = surface.visual?.color ?? preset?.visual?.color ?? '#e08b3b';
    const sIcon = surface.visual?.iconKey ?? preset?.visual?.iconKey ?? '';
    const tags = [];
    if ((preset?.extraMoveCost ?? 0) > 0) tags.push(`移动 +${preset.extraMoveCost}`);
    if (surface.remainingRounds !== null && surface.remainingRounds !== undefined) {
      tags.push(`剩余 ${surface.remainingRounds} 轮`);
    }
    if (preset?.hazardLabel) {
      tags.push(preset.hazardLabel);
      hasDanger = true;
    }
    accentColor = color;
    if (!iconKey && sIcon && PROP_SVG[sIcon]) iconKey = sIcon;
    const extraLines = [
      ...Object.values(surface.effect ?? {}),
      ...Object.values(surface.specialRules ?? {}),
    ].filter(Boolean);
    entries.push({
      kind: 'surface',
      badge: '地表',
      name: surface.name || preset?.name || surface.type,
      color,
      tags,
      rules: surface.description || preset?.rules || '',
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
    iconKey,
    hasDanger,
    entries,
  };
}

/** 图层 5：仅针对被点击选中格子的可折叠「地形/地表」小提示（默认缩略，点击展开） */
export function renderProjectedCellTip(board, scene, battle = ui.battle) {
  const layer = $('#cell-tip');
  if (!layer) return;
  const actor = currentUnit(battle);
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const activeCell = selected ? null : (ui.pendingMoveCell ?? ui.selectedMapCell);
  const info = board && scene && activeCell ? buildSelectedCellTerrainInfo(activeCell, battle) : null;
  if (!info) {
    if (layer.dataset.sig) {
      layer.replaceChildren();
      layer.dataset.sig = '';
    }
    return;
  }

  const expanded = Boolean(ui.cellTipExpanded);
  const sig = JSON.stringify([
    info.cell.x,
    info.cell.y,
    expanded,
    info.chipLabel,
    info.entries.map(entry => [entry.kind, entry.name, entry.tags.join(','), entry.rules]),
  ]);

  let anchor = layer.firstElementChild;
  if (layer.dataset.sig !== sig || !anchor) {
    layer.dataset.sig = sig;
    anchor = document.createElement('div');
    anchor.className = 'cell-tip-anchor';
    anchor.addEventListener('pointerdown', event => event.stopPropagation());
    anchor.addEventListener('click', event => event.stopPropagation());

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cell-tip-chip'
      + (info.hasDanger ? ' is-danger' : '')
      + (expanded ? ' is-open' : '');
    chip.style.setProperty('--tip-accent', info.accentColor);
    chip.setAttribute('aria-expanded', String(expanded));
    const iconSvg = info.iconKey && PROP_SVG[info.iconKey]
      ? `<svg class="cell-tip-ic" viewBox="0 0 24 24" aria-hidden="true">${PROP_SVG[info.iconKey]}</svg>`
      : `<span class="cell-tip-dot" aria-hidden="true"></span>`;
    chip.innerHTML = `${iconSvg}<span class="cell-tip-lbl">${html(info.chipLabel)}</span><span class="cell-tip-chev" aria-hidden="true">${expanded ? '▴' : '▾'}</span>`;
    chip.addEventListener('click', event => {
      event.stopPropagation();
      ui.cellTipExpanded = !ui.cellTipExpanded;
      hooks.renderOverlay();
    });
    anchor.append(chip);

    if (expanded) {
      const card = document.createElement('div');
      card.className = 'cell-tip-card';
      const head = document.createElement('div');
      head.className = 'cell-tip-head';
      head.innerHTML = `<b>地形与地表</b><span>(${info.cell.x}, ${info.cell.y})</span>`;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'cell-tip-close';
      closeBtn.setAttribute('aria-label', '收起提示');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', event => {
        event.stopPropagation();
        ui.cellTipExpanded = false;
        hooks.renderOverlay();
      });
      head.append(closeBtn);
      card.append(head);

      const list = document.createElement('div');
      list.className = 'cell-tip-list';
      for (const entry of info.entries) {
        const item = document.createElement('div');
        item.className = `cell-tip-item is-${entry.kind}`;
        item.style.setProperty('--item-accent', entry.color);
        const tagsHtml = entry.tags.length
          ? `<div class="cell-tip-tags">${entry.tags.map(tag => `<span>${html(tag)}</span>`).join('')}</div>`
          : '';
        const rulesHtml = entry.rules ? `<p class="cell-tip-desc">${html(entry.rules)}</p>` : '';
        const extrasHtml = entry.extraLines.map(line => `<p class="cell-tip-desc">${html(line)}</p>`).join('');
        item.innerHTML = `<div class="cell-tip-item-h"><i class="cell-tip-kind">${html(entry.badge)}</i><strong>${html(entry.name)}</strong></div>${tagsHtml}${rulesHtml}${extrasHtml}`;
        list.append(item);
      }
      card.append(list);
      anchor.append(card);
    }
    layer.replaceChildren(anchor);
  }

  const z = tileZ(board, scene, info.cell.x, info.cell.y);
  const [rawX, rawY] = scene.project(info.cell.x + 0.86, info.cell.y + 0.2, z);
  const sx = Math.max(16, Math.min(scene.screenWidth - 16, rawX));
  const sy = Math.max(16, Math.min(scene.screenHeight - 16, rawY));
  anchor.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
  anchor.classList.toggle('flip-left', sx > scene.screenWidth - 250);
  anchor.classList.toggle('flip-down', sy < 190);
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

/** 图层 2（静态地形染色）+ 图层 3（常驻动态地表贴片与角标），纯图鉴驱动 */
export function buildPluginOverlayShapes(board, scene, battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  const cat = getTerrainCatalog(battle);
  if (!ext || !cat) return [];
  const shapes = [];

  if (terrainLayerOn && Array.isArray(ext.terrains)) {
    for (const cell of ext.terrains) {
      const def = cat.terrains?.[cell.terrainId];
      const color = def?.visual?.color;
      if (!color) continue;
      const opacity = def?.visual?.opacity ?? 0.42;
      const pts = projectedQuadPoints(board, scene, cell.x, cell.y, 0.03);
      shapes.push(
        `<polygon class="terrain-tint-poly" points="${pts}" fill="${html(color)}" fill-opacity="${opacity}"/>`,
      );
    }
  }

  if (Array.isArray(ext.surfaceEffects)) {
    for (const surface of ext.surfaceEffects) {
      const preset = cat.surfaceEffects?.[surface.type];
      const color = surface.visual?.color ?? preset?.visual?.color ?? '#e08b3b';
      const opacity = surface.visual?.opacity ?? preset?.visual?.opacity ?? 0.42;
      const badge = (surface.name || preset?.name || surface.type || '').slice(0, 1);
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

function propIconMarkup(prop, cat) {
  const iconKey = prop.visual?.iconKey ?? cat?.propPresets?.[prop.category]?.visual?.iconKey ?? '';
  if (iconKey && PROP_SVG[iconKey]) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${PROP_SVG[iconKey]}</svg>`;
  }
  const fallback = (prop.name || prop.category || '物').slice(0, 1);
  return `<span>${html(fallback)}</span>`;
}

function propTipEntry(prop) {
  const details = [];
  if (prop.hp) details.push(`耐久 ${prop.hp.current}/${prop.hp.max}`);
  if (prop.blocksMovement) details.push('阻挡移动');
  if (prop.blocksLineOfSight) details.push('阻挡视线');
  if (prop.pushable) details.push('可推挤');
  if (prop.interactive) details.push(`可交互：${prop.interactLabel || '交互'}`);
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

export function canInteractProp(prop, actor, battle = ui.battle) {
  if (!prop?.interactive || !canAct() || !actor || !alive(actor)) return false;
  const a = { ...actor.position, height: cellHeightAt(actor.position.x, actor.position.y, battle) };
  const p = { ...prop.gridPosition, height: cellHeightAt(prop.gridPosition.x, prop.gridPosition.y, battle) };
  return gridDistance3D121(a, p) <= 1;
}

export function nearbyInteractiveProps(actor = currentUnit(), battle = ui.battle) {
  const ext = getTerrainExtension(battle);
  if (!ext?.props?.length || !actor) return [];
  return ext.props.filter(prop => canInteractProp(prop, actor, battle));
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
  const cat = getTerrainCatalog(battle);
  const props = ext?.props ?? [];
  if (!board || !scene || !props.length) {
    layer.replaceChildren();
    return;
  }

  const actor = currentUnit(battle);
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const isShoveSelected = Boolean(selected?.kind === 'skill' && selected.entry?.kind === 'shove');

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
    const [sx, sy] = scene.project(x + offsetX, y + offsetY, z);

    const isEvac = isEvacuationProp(prop);
    const targetable = isPropTargetableByAction(prop, selected, actor, battle);
    const showInteract = !selected && canInteractProp(prop, actor, battle);
    const gridPosKey = `${x},${y}`;

    let el = existingById.get(prop.id);
    const isNew = !el;
    if (!el) {
      el = document.createElement('div');
      el.dataset.propId = prop.id;
      el.dataset.gridPos = gridPosKey;
      el.addEventListener('pointerdown', event => event.stopPropagation());
      el.addEventListener('pointerenter', () => {
        const meta = propMetaMap.get(el);
        if (meta) hooks.showTip(el, propTipEntry(meta.prop));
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
        if (!meta.selected && canInteractProp(meta.prop, meta.actor, meta.battle)) {
          hooks.sendAction({ kind: 'interact', propId: meta.prop.id });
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
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -65%)`;

    const contentSig = JSON.stringify([
      prop.name,
      prop.category,
      prop.visual?.iconKey ?? '',
      prop.visual?.color ?? '',
      prop.remainingRounds ?? null,
      prop.hp ? [prop.hp.current, prop.hp.max] : null,
      showInteract,
      prop.interactLabel ?? '',
    ]);
    if (el.dataset.contentSig !== contentSig) {
      el.dataset.contentSig = contentSig;
      el.replaceChildren();

      const badge = document.createElement('div');
      badge.className = 'board-prop-badge';
      if (prop.visual?.color && !isEvac) badge.style.borderColor = prop.visual.color;
      badge.innerHTML = propIconMarkup(prop, cat);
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

      if (showInteract) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'board-prop-interact';
        btn.textContent = prop.interactLabel || '交互';
        btn.addEventListener('pointerdown', event => event.stopPropagation());
        btn.addEventListener('click', event => {
          event.stopPropagation();
          hooks.hideTip();
          hooks.sendAction({ kind: 'interact', propId: prop.id });
        });
        el.append(btn);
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
