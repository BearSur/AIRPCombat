import { html } from '../icons.js';
import { $, alive, canAct, cellHeightAt, currentUnit, hooks, ui } from '../state.js';
import { gridDistance3D121, resolveSelectedAction } from '../targeting.js';
import { quad, toRenderLevel } from './camera.js';

export const TERRAIN_PLUGIN_ID = 'builtin.terrain-props';

const PROP_SVG = {
  bomb: '<circle cx="11" cy="14" r="6"/><path d="M15 9l2-2m0-3v2m3 1h-2"/>',
  boulder: '<polygon points="5,18 3,12 7,6 14,5 20,10 18,18"/>',
  ice_wall: '<polygon points="4,19 7,5 12,11 16,4 20,19"/>',
  barricade: '<path d="M3 9h18M3 15h18M7 5v14M17 5v14"/>',
  trap: '<path d="M4 16c2-6 14-6 16 0M6 16l2-4 4 3 4-3 2 4"/>',
  lever: '<path d="M6 18h12M12 18l5-11"/><circle cx="17" cy="6" r="2"/>',
  fire: '<path d="M12 3c2 4 5 5 5 10a5 5 0 1 1-10 0c0-3 2-5 3-7 0 2 1 3 2 3z"/>',
  ice: '<path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9"/>',
  oil: '<path d="M12 4c3 5 6 8 6 11a6 6 0 1 1-12 0c0-3 3-6 6-11z"/>',
  poison: '<circle cx="12" cy="11" r="6"/><path d="M9 17v3m6-3v3M10 11h.01M14 11h.01"/>',
  acid: '<path d="M9 3h6l-1 6 4 9a2 2 0 0 1-2 3H8a2 2 0 0 1-2-3l4-9z"/>',
  electric: '<polygon points="13,2 5,13 11,13 10,22 19,10 13,10"/>',
  rubble: '<polygon points="3,18 7,11 12,18"/><polygon points="11,18 15,9 21,18"/>',
  web: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16M6 6l12 12M18 6L6 18"/>',
  smoke: '<path d="M6 16a4 4 0 0 1 1-7.8A5 5 0 0 1 16.5 9a3.5 3.5 0 0 1 .5 7z"/>',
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

/** 图层 4：棋盘物件立牌层（贴地/站立错层排版 + 血条 + 悬停规则卡 + 点选/交互） */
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
  const propTargetable = Boolean(selected && selected.targeting.mode !== 'self' && selected.targeting.mode !== 'cell');

  layer.replaceChildren(...props.map(prop => {
    const { x, y } = prop.gridPosition;
    const z = tileZ(board, scene, x, y);
    const offsetX = prop.blocksMovement ? 0.5 : 0.26;
    const offsetY = prop.blocksMovement ? 0.5 : 0.78;
    const [sx, sy] = scene.project(x + offsetX, y + offsetY, z);

    const el = document.createElement('div');
    el.className = 'board-prop'
      + (prop.blocksMovement ? '' : ' is-ground')
      + (propTargetable ? ' is-targetable' : '');
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -65%)`;

    const badge = document.createElement('div');
    badge.className = 'board-prop-badge';
    if (prop.visual?.color) badge.style.borderColor = prop.visual.color;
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

    if (!selected && canInteractProp(prop, actor, battle)) {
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

    el.addEventListener('pointerdown', event => event.stopPropagation());
    el.addEventListener('pointerenter', () => {
      hooks.showTip(el, propTipEntry(prop));
    });
    el.addEventListener('pointerleave', () => hooks.hideTip());
    el.addEventListener('click', event => {
      event.stopPropagation();
      hooks.hideTip();
      if (propTargetable) {
        hooks.submitPropTarget?.(prop);
        return;
      }
      if (canInteractProp(prop, actor, battle)) {
        hooks.sendAction({ kind: 'interact', propId: prop.id });
        return;
      }
      hooks.clickCell({ x, y }, null);
    });
    return el;
  }));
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
