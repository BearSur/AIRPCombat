import { html } from '../icons.js';
import {
  $,
  HEIGHT_MAP_RADIUS,
  canAct,
  cellHeightAt,
  currentUnit,
  formatHeight,
  inMap,
  resource,
  ui,
  unitAt,
} from '../state.js';
import {
  cellsInArea,
  isDirectionalTargeting,
  previewFastestPath,
  resolveSelectedAction,
  sameCell,
  selectedTargetMarkers,
  targetMarkerLabel,
} from '../targeting.js';
import { quad, toRenderLevel } from './camera.js';
import { buildPluginOverlayShapes, surfacesAt, terrainAt } from './pluginLayers.js';
import { applyTokenTargetingClasses } from './tokens.js';

function cellPolygon(board, scene, x, y, cls, inset = 0.08) {
  const tile = board.tiles[y * board.width + x];
  const z = (tile ? tile.renderLevel : toRenderLevel(cellHeightAt(x, y))) * scene.heightScale;
  const corners = quad(scene.project, x + inset, y + inset, z, 1 - inset * 2, 1 - inset * 2);
  const points = corners.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  return `<polygon class="${cls}" points="${points}"/>`;
}

export function renderProjectedOverlay(board, scene) {
  const overlay = $('#overlay');
  if (!overlay) return;
  if (!board || !scene || !ui.battle) {
    overlay.replaceChildren();
    return;
  }

  overlay.setAttribute('viewBox', `0 0 ${scene.screenWidth} ${scene.screenHeight}`);

  const cell = ui.hoveredCell;
  const hoveredUnit = cell && unitAt(cell);
  const actor = currentUnit();
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const shapes = buildPluginOverlayShapes(board, scene, ui.battle);
  const coveredCellKeys = new Set();
  const markers = selectedTargetMarkers(selected?.targeting);

  // 未选技能时的居中预选格高亮（将在阶段 3 启用）
  if (!selected && ui.selectedMapCell && inMap(ui.selectedMapCell)) {
    shapes.push(cellPolygon(board, scene, ui.selectedMapCell.x, ui.selectedMapCell.y, 'dest cell-pick', 0.05));
  }

  // 两步移动：第 1 下直接预览最速路径、MOVE 消耗与沿途危险/借机提示
  if (!selected && ui.pendingMoveCell && inMap(ui.pendingMoveCell)) {
    const dest = ui.pendingMoveCell;
    const tile = board.tiles[dest.y * board.width + dest.x];
    const z = (tile ? tile.renderLevel : 0) * scene.heightScale;
    const destPt = scene.project(dest.x + 0.5, dest.y + 0.5, z);
    const preview = actor ? previewFastestPath(actor.position, dest, actor.id, ui.battle) : null;
    const moveLeft = actor ? resource(actor, 'MOVE').current : Infinity;
    const overBudget = Boolean(preview?.reachable && preview.moveCost > moveLeft);
    const hasRisk = Boolean(preview?.hazards?.length || preview?.opportunityAttackers?.length);

    if (preview?.reachable && preview.path.length >= 2) {
      const pts = preview.path.map(step => {
        const st = board.tiles[step.y * board.width + step.x];
        const sz = (st ? st.renderLevel : toRenderLevel(cellHeightAt(step.x, step.y))) * scene.heightScale;
        const [px, py] = scene.project(step.x + 0.5, step.y + 0.5, sz);
        return `${px.toFixed(1)},${py.toFixed(1)}`;
      }).join(' ');
      const lineCls = overBudget ? 'move-preview-line is-bad' : hasRisk ? 'move-preview-line is-warn' : 'move-preview-line';
      shapes.push(`<polyline class="${lineCls}" points="${pts}"/>`);
    }

    const polyCls = !preview?.reachable || overBudget ? 'dest bad' : 'dest preview-dest';
    shapes.push(cellPolygon(board, scene, dest.x, dest.y, polyCls, 0.06));
    const mainLabel = !preview?.reachable
      ? '路径不可达'
      : overBudget
        ? `需 ${preview.moveCost} MOVE（剩余 ${moveLeft}）`
        : `再次点击确认 · ${preview.moveCost} MOVE`;
    shapes.push(`<text class="dist" x="${destPt[0].toFixed(1)}" y="${(destPt[1] - 16).toFixed(1)}" text-anchor="middle">${html(mainLabel)}</text>`);
    if (preview?.reachable && hasRisk) {
      const notes = [];
      if (preview.hazards.length) notes.push(preview.hazards.slice(0, 2).join('/'));
      if (preview.opportunityAttackers.length) notes.push('借机:' + preview.opportunityAttackers.slice(0, 2).join('/'));
      shapes.push(`<text class="move-preview-warn${overBudget ? ' is-bad' : ''}" x="${destPt[0].toFixed(1)}" y="${(destPt[1] - 32).toFixed(1)}" text-anchor="middle">${html('⚠ ' + notes.join(' · '))}</text>`);
    }
  }

  if (selected) {
    const { targeting } = selected;
    const { mode } = targeting;
    if (mode === 'unit') {
      if (cell && hoveredUnit) shapes.push(cellPolygon(board, scene, cell.x, cell.y, 'dest'));
    } else if (mode === 'cell') {
      if (cell) shapes.push(cellPolygon(board, scene, cell.x, cell.y, hoveredUnit ? 'dest bad' : 'dest cell-pick'));
    } else if (mode === 'area' || mode === 'self') {
      const targetPos = mode === 'self' ? actor?.position : cell;
      if (actor && targetPos) {
        if (isDirectionalTargeting(targeting) && sameCell(targetPos, actor.position)) {
          shapes.push(cellPolygon(board, scene, targetPos.x, targetPos.y, 'dest bad'));
        } else {
          for (const item of cellsInArea(actor.position, targetPos, targeting)) {
            coveredCellKeys.add(`${item.x},${item.y}`);
            shapes.push(cellPolygon(board, scene, item.x, item.y, mode === 'self' ? 'aoe self-area' : 'aoe', 0.04));
          }
          const marker = mode === 'self' ? 'dest cell-pick' : 'aoe-center';
          shapes.push(cellPolygon(board, scene, targetPos.x, targetPos.y, marker));
        }
      }
    } else if (cell) {
      shapes.push(cellPolygon(board, scene, cell.x, cell.y, hoveredUnit ? 'dest' : 'dest cell-pick'));
    }
  } else if (cell && !hoveredUnit) {
    const canMoveHover = canAct() && !ui.dockInspectId && ui.dockOpen !== false && resource(actor, 'MOVE').current > 0;
    shapes.push(cellPolygon(board, scene, cell.x, cell.y, canMoveHover ? 'dest' : 'dest subtle'));
  }

  const mode = selected?.targeting.mode ?? null;
  if (mode === 'cell') {
    for (const marker of markers.values()) {
      const { x, y } = marker.target;
      shapes.push(cellPolygon(board, scene, x, y, 'target-picked'));
      const tile = board.tiles[y * board.width + x];
      const z = (tile ? tile.renderLevel : 0) * scene.heightScale;
      const [px, py] = scene.project(x + 0.85, y + 0.25, z);
      shapes.push(`<text class="target-pick-label" x="${px.toFixed(1)}" y="${py.toFixed(1)}">${targetMarkerLabel(marker, selected.targeting)}</text>`);
    }
  }

  overlay.innerHTML = shapes.join('');

  applyTokenTargetingClasses({
    coveredCellKeys,
    selected,
    mode,
    actor,
    hoveredUnit,
    markers,
  });
}

export function renderProjectedHeightLabels(board, scene) {
  const heightLabels = $('#height-labels');
  if (!heightLabels) return;
  const { battle, hoveredCell } = ui;
  // 3D 立体模式下不显示格子高度数字，2D 俯视且开启高度图时保留正式版浮字
  const is3D = ui.viewMode === 'raised' || (scene && scene.progress > 0.01);
  if (!battle || !board || !scene || is3D || !ui.heightMap.enabled || !hoveredCell) {
    heightLabels.replaceChildren();
    return;
  }

  heightLabels.setAttribute('viewBox', `0 0 ${scene.screenWidth} ${scene.screenHeight}`);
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
      const opacity = isCenter ? 1 : 0.82;
      const [cx, cy, pxPerCell] = scene.project(x + 0.5, y + 0.5, 0);
      const cellScale = Math.max(0.45, Math.min(1.4, pxPerCell / 60));
      const baseFont = (isCenter ? 20 : 16) * cellScale;
      const fontSize = label.length >= 5 ? baseFont * 0.74 : label.length >= 4 ? baseFont * 0.84 : baseFont;

      parts.push(`<text class="hm-lbl${isCenter ? ' center' : ''}" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" ` +
        `font-size="${fontSize.toFixed(1)}" fill="#000000" opacity="${opacity}">${html(label)}</text>`);
      if (isCenter) {
        const terrain = terrainAt(x, y, battle);
        const surfaces = surfacesAt(x, y, battle);
        const tags = [terrain?.name, ...surfaces.map(s => s.name)].filter(Boolean);
        if (tags.length) {
          parts.push(`<text class="move-preview-warn" x="${cx.toFixed(1)}" y="${(cy + 18).toFixed(1)}" text-anchor="middle">${html(tags.join(' · '))}</text>`);
        }
      }
    }
  }
  heightLabels.innerHTML = parts.join('');
}
