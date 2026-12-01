import { clamp, html, icon } from '../icons.js';
import {
  $,
  CELL_WIDTH,
  HEIGHT_MAP_MIN_OPACITY,
  HEIGHT_MAP_RADIUS,
  alive,
  buffIcons,
  canAct,
  cellHeightAt,
  currentUnit,
  findUnit,
  formatHeight,
  fraction,
  heightCellColors,
  hooks,
  inMap,
  isFriendly,
  portrait,
  resource,
  runtime,
  saveHeightMapOpacity,
  saveHeightMapShowNearby,
  ui,
  unitAt,
  unitRelation,
} from '../state.js';
import {
  cellsInArea,
  isDirectionalTargeting,
  resolveSelectedAction,
  sameCell,
  selectedTargetMarkers,
  targetMarkerLabel,
} from '../targeting.js';

let drag = null;

export function coverScale() {
  return Math.max(innerWidth / runtime.mapWidth, innerHeight / runtime.mapHeight);
}

export function minScale() {
  return Math.min(innerWidth / runtime.mapWidth, innerHeight / runtime.mapHeight) * 0.88;
}

export function maxScale() {
  return coverScale() * 2.2;
}

function clampAxis(offset, viewLength, mapLength) {
  return mapLength <= viewLength ? (viewLength - mapLength) / 2 : clamp(offset, viewLength - mapLength, 0);
}

export function applyCam() {
  const world = $('#world');
  if (!world) return;
  const cam = ui.cam;
  cam.x = clampAxis(cam.x, innerWidth, runtime.mapWidth * cam.scale);
  cam.y = clampAxis(cam.y, innerHeight, runtime.mapHeight * cam.scale);
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})`;
}

export function lookAt({ x, y }, glide = true) {
  const world = $('#world');
  if (!world) return;
  const cam = ui.cam;
  cam.x = innerWidth / 2 - (x + 0.5) * CELL_WIDTH * cam.scale;
  cam.y = innerHeight * 0.46 - (y + 0.5) * runtime.cellHeight * cam.scale;
  world.classList.toggle('glide', glide);
  applyCam();
  if (glide) setTimeout(() => world.classList.remove('glide'), 600);
}

export function cellCenterPx(cell) {
  return { cx: (cell.x + 0.5) * CELL_WIDTH, cy: (cell.y + 0.5) * runtime.cellHeight };
}

export function screenToCell(event) {
  const world = $('#world');
  if (!world) return { x: -1, y: -1 };
  const bounds = world.getBoundingClientRect();
  return {
    x: Math.floor((event.clientX - bounds.left) / bounds.width * runtime.mapWidth / CELL_WIDTH),
    y: Math.floor((event.clientY - bounds.top) / bounds.height * runtime.mapHeight / runtime.cellHeight),
  };
}

export function setHoveredCell(cell) {
  const hovered = cell && inMap(cell) ? cell : null;
  if (hovered?.x === ui.hoveredCell?.x && hovered?.y === ui.hoveredCell?.y) return;
  ui.hoveredCell = hovered;
  renderOverlay();
  renderHeightLabels();
}

export function applyBattleMap(battle) {
  const world = $('#world');
  const mapImage = $('#map');
  const backdrop = $('#backdrop');
  const overlay = $('#overlay');
  const trailOverlay = $('#trail-overlay');
  const heightLabels = $('#height-labels');

  runtime.mapWidth = battle.width * CELL_WIDTH;
  runtime.mapHeight = runtime.mapWidth / battle.map.imageAspectRatio;
  runtime.cellHeight = runtime.mapHeight / battle.height;
  if (mapImage) mapImage.src = battle.map.image;
  if (backdrop && mapImage) backdrop.style.backgroundImage = `url("${mapImage.src}")`;
  if (world) {
    world.style.width = `${runtime.mapWidth}px`;
    world.style.height = `${runtime.mapHeight}px`;
    world.dataset.width = battle.width;
    world.dataset.height = battle.height;
  }
  overlay?.setAttribute('viewBox', `0 0 ${runtime.mapWidth} ${runtime.mapHeight}`);
  trailOverlay?.setAttribute('viewBox', `0 0 ${runtime.mapWidth} ${runtime.mapHeight}`);
  heightLabels?.setAttribute('viewBox', `0 0 ${runtime.mapWidth} ${runtime.mapHeight}`);
  runtime.renderedHeightSignature = '';
  $('#tokens')?.replaceChildren();
  ui.cam.scale = coverScale();
}

export function renderTokens() {
  const container = $('#tokens');
  if (!container) return;
  const existing = new Map(Array.from(container.children, el => [el.dataset.unitId, el]));
  for (const unit of ui.battle?.units ?? []) {
    let token = existing.get(unit.id);
    const expectedPortrait = JSON.stringify([unit.portraitUrl, runtime.portraitFiles.get(unit.portraitKey)]);
    if (!token) {
      token = document.createElement('div');
      token.dataset.unitId = unit.id;
      token.dataset.portraitFile = expectedPortrait;
      token.innerHTML = `<div class="halo"></div><div class="face">${portrait(unit)}</div>
        <div class="hpb"><div class="hpb-inner"><i class="hp-fill"></i></div>
          <div class="sh-shell" hidden></div><span class="sh-mark" aria-hidden="true" hidden>${icon('shield')}</span></div>
        <div class="sts"></div>
        <span class="target-pick-badge" aria-hidden="true" hidden></span>`;
      container.appendChild(token);
    } else if (token.dataset.portraitFile !== expectedPortrait) {
      token.dataset.portraitFile = expectedPortrait;
      token.querySelector('.face').innerHTML = portrait(unit);
    }
    existing.delete(unit.id);
    const hp = resource(unit, 'HP');
    const shield = resource(unit, 'SHIELD');
    const hasShield = shield.current > 0;
    if (!runtime.animatingUnitIds.has(unit.id)) {
      const { x, y } = unit.position;
      const relation = unitRelation(unit);
      const sideCls = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally ally-ai' : 'ally';
      token.dataset.x = x;
      token.dataset.y = y;
      token.className = `token ${sideCls}${unit === currentUnit() ? ' now' : ''}${unit.id === ui.dockInspectId ? ' inspected' : ''}${alive(unit) ? '' : ' dead'}${hasShield ? ' has-shield' : ''}`;
      token.style.left = `${(x + 0.5) * CELL_WIDTH}px`;
      token.style.top = `${(y + 0.5) * runtime.cellHeight}px`;
    } else {
      token.classList.toggle('has-shield', hasShield);
    }
    token.querySelector('.hpb .hp-fill').style.setProperty('--v', fraction(hp));
    const shieldRatio = hasShield ? Math.min(1, shield.current / Math.max(1, hp.current)) : 0;
    const shieldShell = token.querySelector('.hpb .sh-shell');
    const shieldMark = token.querySelector('.hpb .sh-mark');
    shieldShell.hidden = !hasShield;
    shieldShell.classList.toggle('partial', hasShield && shieldRatio < 1);
    shieldShell.style.setProperty('--sv', shieldRatio);
    shieldMark.hidden = !hasShield;
    token.querySelector('.sts').innerHTML = buffIcons(unit, 4);
  }
  for (const token of existing.values()) token.remove();
}

function heightMapSignature(battle) {
  const rows = Array.isArray(battle.heights)
    ? battle.heights.map(row => (Array.isArray(row) ? row.join(',') : '')).join(';')
    : '';
  return `${runtime.mapWidth}x${runtime.mapHeight}:${battle.width}x${battle.height}:${rows}`;
}

export function renderHeightMap() {
  const heightMapCanvas = $('#height-map');
  if (!heightMapCanvas) return;
  const { battle } = ui;
  const visible = Boolean(battle && ui.heightMap.enabled);
  heightMapCanvas.hidden = !visible;
  heightMapCanvas.style.opacity = String(ui.heightMap.opacity);
  if (!visible) return;

  const signature = heightMapSignature(battle);
  if (signature === runtime.renderedHeightSignature) return;
  runtime.renderedHeightSignature = signature;

  const scale = Math.min(2, 4096 / Math.max(runtime.mapWidth, runtime.mapHeight, 1));
  const canvasW = Math.max(1, Math.round(runtime.mapWidth * scale));
  const canvasH = Math.max(1, Math.round(runtime.mapHeight * scale));
  heightMapCanvas.width = canvasW;
  heightMapCanvas.height = canvasH;
  const ctx = heightMapCanvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvasW, canvasH);

  const colX = Array.from({ length: battle.width + 1 }, (_, x) => Math.round(x * CELL_WIDTH * scale));
  const rowY = Array.from({ length: battle.height + 1 }, (_, y) => Math.round(y * runtime.cellHeight * scale));
  const styles = new Map();
  const styleFor = h => {
    let cached = styles.get(h);
    if (!cached) {
      cached = heightCellColors(h);
      styles.set(h, cached);
    }
    return cached;
  };

  for (let y = 0; y < battle.height; y++) {
    const y0 = rowY[y];
    const hPx = rowY[y + 1] - y0;
    for (let x = 0; x < battle.width; x++) {
      const x0 = colX[x];
      const wPx = colX[x + 1] - x0;
      ctx.fillStyle = styleFor(cellHeightAt(x, y)).fill;
      ctx.fillRect(x0, y0, wPx, hPx);
    }
  }

  const lineW = Math.max(1, Math.round(0.85 * scale));
  const half = lineW / 2;
  ctx.lineWidth = lineW;
  ctx.lineJoin = 'miter';

  for (let y = 0; y < battle.height; y++) {
    const y0 = rowY[y];
    const hPx = rowY[y + 1] - y0;
    for (let x = 0; x < battle.width; x++) {
      const x0 = colX[x];
      const wPx = colX[x + 1] - x0;
      ctx.strokeStyle = styleFor(cellHeightAt(x, y)).border;
      ctx.strokeRect(x0 + half, y0 + half, wPx - lineW, hPx - lineW);
    }
  }
}

export function renderHeightLabels() {
  const heightLabels = $('#height-labels');
  if (!heightLabels) return;
  const { battle, hoveredCell } = ui;
  if (!battle || !ui.heightMap.enabled || !hoveredCell) {
    heightLabels.replaceChildren();
    return;
  }
  const radius = ui.heightMap.showNearby ? HEIGHT_MAP_RADIUS : 0;
  const maxDistSq = radius * radius;
  const parts = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const distSq = dx * dx + dy * dy;
      if (distSq > maxDistSq) continue;
      const x = hoveredCell.x + dx;
      const y = hoveredCell.y + dy;
      if (!inMap({ x, y })) continue;

      const label = formatHeight(cellHeightAt(x, y));
      const isCenter = distSq === 0;
      const opacity = isCenter ? 1 : 0.8;
      const baseFont = isCenter ? 20 : 16;
      const fontSize = label.length >= 5 ? baseFont * 0.74 : label.length >= 4 ? baseFont * 0.84 : baseFont;
      const cx = (x + 0.5) * CELL_WIDTH;
      const cy = (y + 0.5) * runtime.cellHeight;

      parts.push(`<text class="hm-lbl${isCenter ? ' center' : ''}" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" ` +
        `font-size="${fontSize.toFixed(1)}" fill="#000000" opacity="${opacity}">${html(label)}</text>`);
    }
  }
  heightLabels.innerHTML = parts.join('');
}

export function toggleHeightMap() {
  if (!ui.battle) return;
  ui.heightMap.enabled = !ui.heightMap.enabled;
  renderHeightMap();
  renderHeightLabels();
  hooks.renderMapTools();
}

export function setHeightMapOpacity(opacity) {
  const heightMapCanvas = $('#height-map');
  ui.heightMap.opacity = clamp(opacity, HEIGHT_MAP_MIN_OPACITY, 1);
  if (heightMapCanvas) heightMapCanvas.style.opacity = String(ui.heightMap.opacity);
  saveHeightMapOpacity(ui.heightMap.opacity);
}

export function setHeightMapShowNearby(showNearby) {
  ui.heightMap.showNearby = showNearby;
  saveHeightMapShowNearby(showNearby);
  renderHeightLabels();
}

function cellRect(x, y, cls, inset = 5, radius = 8) {
  return `<rect class="${cls}" x="${x * CELL_WIDTH + inset}" y="${y * runtime.cellHeight + inset}" width="${CELL_WIDTH - inset * 2}" height="${runtime.cellHeight - inset * 2}" rx="${radius}"/>`;
}

export function renderOverlay() {
  const overlay = $('#overlay');
  if (!overlay) return;
  const cell = ui.hoveredCell;
  const hoveredUnit = cell && unitAt(cell);
  const actor = currentUnit();
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const shapes = [];
  const coveredCellKeys = new Set();
  const markers = selectedTargetMarkers(selected?.targeting);

  if (selected) {
    const { targeting } = selected;
    const { mode } = targeting;
    if (mode === 'unit') {
      if (cell && hoveredUnit) shapes.push(cellRect(cell.x, cell.y, 'dest'));
    } else if (mode === 'cell') {
      if (cell) shapes.push(cellRect(cell.x, cell.y, hoveredUnit ? 'dest bad' : 'dest cell-pick'));
    } else if (mode === 'area' || mode === 'self') {
      const targetPos = mode === 'self' ? actor?.position : cell;
      if (actor && targetPos) {
        if (isDirectionalTargeting(targeting) && sameCell(targetPos, actor.position)) {
          shapes.push(cellRect(targetPos.x, targetPos.y, 'dest bad'));
        } else {
          for (const item of cellsInArea(actor.position, targetPos, targeting)) {
            coveredCellKeys.add(`${item.x},${item.y}`);
            shapes.push(cellRect(item.x, item.y, mode === 'self' ? 'aoe self-area' : 'aoe', 3, 6));
          }
          const marker = mode === 'self' ? 'dest cell-pick' : 'aoe-center';
          shapes.push(cellRect(targetPos.x, targetPos.y, marker));
        }
      }
    } else if (cell) {
      shapes.push(cellRect(cell.x, cell.y, hoveredUnit ? 'dest' : 'dest cell-pick'));
    }
  } else if (cell && canAct() && !ui.dockInspectId && !hoveredUnit && resource(actor, 'MOVE').current > 0) {
    shapes.push(cellRect(cell.x, cell.y, 'dest'));
  }

  const mode = selected?.targeting.mode ?? null;
  if (mode === 'cell') {
    for (const marker of markers.values()) {
      const { x, y } = marker.target;
      shapes.push(cellRect(x, y, 'target-picked'));
      const labelX = (x + 1) * CELL_WIDTH - 9;
      const labelY = y * runtime.cellHeight + 19;
      shapes.push(`<text class="target-pick-label" x="${labelX}" y="${labelY}">${targetMarkerLabel(marker, selected.targeting)}</text>`);
    }
  }
  overlay.innerHTML = shapes.join('');

  const tokensContainer = $('#tokens');
  if (!tokensContainer) return;
  for (const token of tokensContainer.children) {
    const target = findUnit(token.dataset.unitId);
    const isAlive = Boolean(target && alive(target));
    const inArea = isAlive && coveredCellKeys.has(`${target.position.x},${target.position.y}`);
    const unitSelectable = isAlive && Boolean(selected) && (
      mode === 'unit' || mode === 'any' || (mode === 'self' && target === actor)
    );
    const highlightFoe = (unitSelectable || inArea) && !isFriendly(target);
    const highlightAlly = (unitSelectable || inArea) && isFriendly(target);
    token.classList.toggle('tgt', highlightFoe);
    token.classList.toggle('ally-tgt', highlightAlly);
    token.classList.toggle('aoe-hit', inArea);
    token.classList.toggle('hot', Boolean(target) && (target === hoveredUnit || (mode === 'self' && target === actor)));
    const marker = isAlive && mode === 'unit' ? markers.get(target.id) : undefined;
    const badge = token.querySelector('.target-pick-badge');
    token.classList.toggle('target-picked', Boolean(marker));
    badge.hidden = !marker;
    badge.textContent = marker ? targetMarkerLabel(marker, selected.targeting) : '';
  }
}

export function initStage() {
  const view = $('#view');
  const world = $('#world');
  if (!view || !world) return;

  view.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    world.classList.remove('glide');
    drag = { x: event.clientX, y: event.clientY, camX: ui.cam.x, camY: ui.cam.y, moved: false };
  });

  addEventListener('pointermove', event => {
    if (drag) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.hypot(dx, dy) > 5) {
        drag.moved = true;
        view.classList.add('drag');
        setHoveredCell(null);
      }
      if (drag.moved) {
        ui.cam.x = drag.camX + dx;
        ui.cam.y = drag.camY + dy;
        applyCam();
        return;
      }
    }
    setHoveredCell(view.contains(event.target) ? screenToCell(event) : null);
  });

  document.documentElement.addEventListener('pointerleave', () => setHoveredCell(null));
  addEventListener('blur', () => setHoveredCell(null));

  addEventListener('pointerup', event => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    view.classList.remove('drag');
    if (!moved && view.contains(event.target)) hooks.clickCell(screenToCell(event));
  });

  addEventListener('pointercancel', () => {
    drag = null;
    view.classList.remove('drag');
  });

  view.addEventListener('wheel', event => {
    event.preventDefault();
    const cam = ui.cam;
    const scale = clamp(cam.scale * Math.exp(-event.deltaY * 0.0015), minScale(), maxScale());
    const x = (event.clientX - cam.x) / cam.scale;
    const y = (event.clientY - cam.y) / cam.scale;
    world.classList.remove('glide');
    cam.scale = scale;
    cam.x = event.clientX - x * scale;
    cam.y = event.clientY - y * scale;
    applyCam();
    setHoveredCell(screenToCell(event));
  }, { passive: false });

  view.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (ui.selectedAction) hooks.clearSelectedAction();
    else if (ui.dockInspectId) hooks.exitDockInspect();
  });

  addEventListener('resize', () => {
    ui.cam.scale = clamp(ui.cam.scale, minScale(), maxScale());
    applyCam();
  });

  ui.cam.scale = coverScale();
  lookAt({ x: 7.5, y: 13.2 }, false);
}
