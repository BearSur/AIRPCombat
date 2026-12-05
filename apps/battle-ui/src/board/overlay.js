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
  resolveJumpPreview,
  resolveMovePreview,
  resolveSelectedAction,
  sameCell,
  selectedTargetMarkers,
  targetMarkerLabel,
} from '../targeting.js';
import { quad, toRenderLevel } from './camera.js';
import { buildPluginOverlayShapes, surfacesAt } from './pluginLayers.js';
import { applyTokenTargetingClasses } from './tokens.js';

function cellPolygon(board, scene, x, y, cls, inset = 0.08, battle = ui.battle) {
  const tile = board.tiles[y * board.width + x];
  const z = (tile ? tile.renderLevel : toRenderLevel(cellHeightAt(x, y, battle))) * scene.heightScale;
  const corners = quad(scene.project, x + inset, y + inset, z, 1 - inset * 2, 1 - inset * 2);
  const points = corners.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  return `<polygon class="${cls}" points="${points}"/>`;
}

function unreachableMarkerSvg(x, y, pxPerCell = 60) {
  const r = Math.max(7, Math.min(13, pxPerCell * 0.18));
  const x1 = (x - r).toFixed(1);
  const y1 = (y - r).toFixed(1);
  const x2 = (x + r).toFixed(1);
  const y2 = (y + r).toFixed(1);
  return `<g class="move-unreachable-x" aria-hidden="true">`
    + `<line class="x-outline" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`
    + `<line class="x-outline" x1="${x2}" y1="${y1}" x2="${x1}" y2="${y2}"/>`
    + `<line class="x-stroke" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`
    + `<line class="x-stroke" x1="${x2}" y1="${y1}" x2="${x1}" y2="${y2}"/>`
    + `</g>`;
}

function dangerBadgeSvg(cx, cy) {
  const top = `${cx.toFixed(1)},${(cy - 6.5).toFixed(1)}`;
  const bl = `${(cx - 6.8).toFixed(1)},${(cy + 5.2).toFixed(1)}`;
  const br = `${(cx + 6.8).toFixed(1)},${(cy + 5.2).toFixed(1)}`;
  return `<g class="move-danger-badge" aria-hidden="true">`
    + `<polygon points="${top} ${br} ${bl}"/>`
    + `<line x1="${cx.toFixed(1)}" y1="${(cy - 2.3).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + 1.4).toFixed(1)}"/>`
    + `<circle cx="${cx.toFixed(1)}" cy="${(cy + 3.4).toFixed(1)}" r="0.95"/>`
    + `</g>`;
}

export function buildMovePreviewShapes(board, scene, actor, targetCell, battle = ui.battle) {
  const shapes = [];
  if (!board || !scene || !actor || !targetCell || !inMap(targetCell, battle)) return shapes;

  const preview = resolveMovePreview(actor, targetCell, battle);
  if (!preview.reachable) {
    shapes.push(cellPolygon(board, scene, targetCell.x, targetCell.y, 'dest bad', 0.06, battle));
    const tile = board.tiles[targetCell.y * board.width + targetCell.x];
    const z = (tile ? tile.renderLevel : toRenderLevel(cellHeightAt(targetCell.x, targetCell.y, battle))) * scene.heightScale;
    const [px, py, pxPerCell] = scene.project(targetCell.x + 0.5, targetCell.y + 0.5, z);
    shapes.push(unreachableMarkerSvg(px, py, pxPerCell));
    return shapes;
  }

  if (preview.path.length >= 2) {
    const pts = preview.path.map(step => {
      const st = board.tiles[step.y * board.width + step.x];
      const sz = (st ? st.renderLevel : toRenderLevel(cellHeightAt(step.x, step.y, battle))) * scene.heightScale;
      const [px, py] = scene.project(step.x + 0.5, step.y + 0.5, sz);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    }).join(' ');
    const lineCls = preview.hasDanger ? 'move-preview-line is-warn' : 'move-preview-line';
    shapes.push(`<polyline class="${lineCls}" points="${pts}"/>`);
  }

  const dest = preview.destCell;
  shapes.push(cellPolygon(board, scene, dest.x, dest.y, 'dest preview-dest', 0.06, battle));

  // 沿途特殊地形浮字、额外移动消耗 (+1/+2) 与红色危险标（普通平坦安全地面不显示）
  for (let i = 1; i < preview.stepDetails.length; i++) {
    const step = preview.stepDetails[i];
    const names = [...step.terrainNames];
    if (step.opportunityAttackers.length > 0 && !names.includes('借机')) {
      names.push('借机');
    }
    const nameText = names.slice(0, 2).join('·');
    const costText = step.extraCost > 0 ? `+${step.extraCost}` : '';
    if (!nameText && !costText && !step.isDanger) continue;

    const st = board.tiles[step.y * board.width + step.x];
    const sz = (st ? st.renderLevel : toRenderLevel(cellHeightAt(step.x, step.y, battle))) * scene.heightScale;
    const [px, py] = scene.project(step.x + 0.5, step.y + 0.5, sz);
    const labelY = py - 10;

    if (nameText || costText) {
      const spans = [
        nameText ? `<tspan>${html(nameText)}</tspan>` : '',
        costText ? `<tspan class="move-step-cost${step.isDanger ? ' is-danger' : ''}">${nameText ? ' ' : ''}${html(costText)}</tspan>` : '',
      ].join('');
      shapes.push(
        `<text class="move-step-label${step.isDanger ? ' is-danger' : ''}" x="${px.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle">${spans}</text>`,
      );
    }
    if (step.isDanger) {
      const badgeY = (nameText || costText) ? labelY - 15 : labelY - 4;
      shapes.push(dangerBadgeSvg(px, badgeY));
    }
  }

  return shapes;
}

function sampleJumpArcPoints(board, scene, fromCell, toCell, battle = ui.battle, samples = 20) {
  const tileLevel = cell => {
    const t = board.tiles[cell.y * board.width + cell.x];
    return t ? t.renderLevel : toRenderLevel(cellHeightAt(cell.x, cell.y, battle));
  };
  const rl1 = tileLevel(fromCell);
  const rl2 = tileLevel(toCell);
  const dist = Math.hypot(toCell.x - fromCell.x, toCell.y - fromCell.y);
  const peakExtraZ = Math.min(2.4, Math.max(0.7, 0.45 + dist * 0.22)) * (scene.heightScale || 0.5);
  const peak2dLiftPx = Math.min(54, Math.max(20, 14 + dist * 7));
  const turn = scene.turn ?? 0;
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = fromCell.x + 0.5 + (toCell.x - fromCell.x) * t;
    const y = fromCell.y + 0.5 + (toCell.y - fromCell.y) * t;
    const rl = rl1 + (rl2 - rl1) * t;
    const arc = Math.sin(Math.PI * t);
    const [sx, sy] = scene.project(x, y, rl * scene.heightScale + arc * peakExtraZ);
    const lift2d = (1 - turn) * arc * peak2dLiftPx;
    pts.push(`${sx.toFixed(1)},${(sy - lift2d).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function buildJumpPreviewShapes(board, scene, actor, targetCell, battle = ui.battle, isHover = false) {
  const shapes = [];
  if (!board || !scene || !actor || !targetCell || !inMap(targetCell, battle)) return shapes;

  const preview = resolveJumpPreview(actor, targetCell, battle);
  const cellCenter = cell => {
    const tile = board.tiles[cell.y * board.width + cell.x];
    const z = (tile ? tile.renderLevel : toRenderLevel(cellHeightAt(cell.x, cell.y, battle))) * scene.heightScale;
    return scene.project(cell.x + 0.5, cell.y + 0.5, z);
  };

  if (!preview.reachable) {
    shapes.push(cellPolygon(board, scene, targetCell.x, targetCell.y, 'dest bad', 0.06, battle));
    const [tx, ty, pxPerCell] = cellCenter(targetCell);
    if (preview.blockedAt && !sameCell(preview.blockedAt, targetCell)) {
      const [fx, fy] = cellCenter(actor.position);
      const [bx, by] = cellCenter(preview.blockedAt);
      shapes.push(`<line class="jump-blocked-line" x1="${fx.toFixed(1)}" y1="${fy.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}"/>`);
      shapes.push(`<circle class="jump-block-dot" cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.5"/>`);
    }
    shapes.push(unreachableMarkerSvg(tx, ty, pxPerCell));
    return shapes;
  }

  const dest = preview.destCell;
  const arcPts = sampleJumpArcPoints(board, scene, actor.position, dest, battle);
  const arcCls = 'jump-preview-arc' + (preview.hasDanger ? ' is-warn' : '') + (isHover ? ' is-hover' : '');
  shapes.push(`<polyline class="${arcCls}" points="${arcPts}"/>`);

  // 被阻挡或超预算截断时，从截断落点向原目标/阻挡点画红色虚线指示受阻位置
  if (preview.clipped) {
    const endCell = preview.blockedAt ?? targetCell;
    const [dx, dy] = cellCenter(dest);
    const [bx, by] = cellCenter(endCell);
    shapes.push(`<line class="jump-blocked-line" x1="${dx.toFixed(1)}" y1="${dy.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}"/>`);
    shapes.push(`<circle class="jump-block-dot" cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.2"/>`);
    if (!sameCell(targetCell, dest)) {
      shapes.push(cellPolygon(board, scene, targetCell.x, targetCell.y, 'dest bad', 0.08, battle));
    }
  }

  shapes.push(cellPolygon(board, scene, dest.x, dest.y, 'dest preview-dest', 0.06, battle));

  // 中间格不显示任何浮字；仅起跳格（触发借机时）与落点格显示状态
  if (preview.takeoffOpportunityAttackers.length > 0) {
    const [fx, fy] = cellCenter(actor.position);
    const ly = fy - 14;
    shapes.push(`<text class="move-step-label is-danger" x="${fx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle">起跳借机</text>`);
    shapes.push(dangerBadgeSvg(fx, ly - 15));
  }

  const [dx, dy] = cellCenter(dest);
  const parts = [];
  const terrainText = preview.landingTerrainNames.slice(0, 2).join('·');
  if (terrainText) parts.push(terrainText);
  if (preview.fallDamageDice > 0) parts.push(`坠伤 ${preview.fallDamageDice}d3`);
  const costText = preview.climbCost > 0 ? `跃 ${preview.moveCost} (爬+${preview.climbCost})` : `跃 ${preview.moveCost}`;
  const isLandingDanger = preview.landingDangerLabels.length > 0;
  const labelY = dy - 10;
  const spans = [
    parts.length ? `<tspan>${html(parts.join(' · '))}</tspan>` : '',
    `<tspan class="move-step-cost${isLandingDanger ? ' is-danger' : ''}">${parts.length ? ' ' : ''}${html(costText)}</tspan>`,
  ].join('');
  shapes.push(
    `<text class="move-step-label${isLandingDanger ? ' is-danger' : ''}" x="${dx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle">${spans}</text>`,
  );
  if (isLandingDanger) {
    shapes.push(dangerBadgeSvg(dx, labelY - 15));
  }

  return shapes;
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

  // 两步移动：第 1 下预览预算内最速路径与沿途地形/消耗/危险浮标，不可达时直接打红 X
  if (!selected && ui.pendingMoveCell && inMap(ui.pendingMoveCell)) {
    shapes.push(...buildMovePreviewShapes(board, scene, actor, ui.pendingMoveCell, ui.battle));
  }

  if (selected) {
    const { targeting } = selected;
    const { mode } = targeting;
    const isJump = selected.kind === 'skill' && selected.entry.kind === 'jump';
    if (isJump) {
      if (ui.pendingJumpCell && inMap(ui.pendingJumpCell)) {
        shapes.push(...buildJumpPreviewShapes(board, scene, actor, ui.pendingJumpCell, ui.battle, false));
      } else if (cell && !sameCell(cell, actor?.position)) {
        shapes.push(...buildJumpPreviewShapes(board, scene, actor, cell, ui.battle, true));
      }
    } else if (mode === 'unit') {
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
        const surfaces = surfacesAt(x, y, battle);
        const tags = surfaces.map(s => s.name).filter(Boolean);
        if (tags.length) {
          parts.push(`<text class="move-preview-warn" x="${cx.toFixed(1)}" y="${(cy + 18).toFixed(1)}" text-anchor="middle">${html(tags.join(' · '))}</text>`);
        }
      }
    }
  }
  heightLabels.innerHTML = parts.join('');
}
