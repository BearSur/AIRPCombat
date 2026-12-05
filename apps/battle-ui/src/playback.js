import { clamp } from './icons.js';
import {
  $,
  alive,
  cellHeightAt,
  findUnit,
  hooks,
  isFriendly,
  runtime,
  ui,
} from './state.js';
import { findGridPath } from './targeting.js';
import { HEIGHT_PER_LEVEL, quad, toRenderLevel } from './board/camera.js';
import { TOKEN_3D_LIFT } from './board/tokens.js';
import {
  cellCenterPx,
  getStageBoard,
  getStageScene,
  lookAt,
  projectWorld,
  renderTokens,
  scheduleDraw,
} from './board/boardStage.js';
import {
  findAiToolEntry,
  finishAiPillIfIdle,
  renderAiPill,
  setCompactPillTitle,
  startAiClock,
} from './hud/aiPill.js';

let activeTrailDrawer = null;

function setActiveTrail(drawer) {
  activeTrailDrawer = drawer;
  redrawActiveTrail();
}

export function redrawActiveTrail(scene = getStageScene(), board = getStageBoard()) {
  const trailOverlay = $('#trail-overlay');
  if (!trailOverlay) return;
  if (!activeTrailDrawer || !scene || !board) {
    trailOverlay.innerHTML = '';
    return;
  }
  trailOverlay.setAttribute('viewBox', `0 0 ${scene.screenWidth} ${scene.screenHeight}`);
  trailOverlay.innerHTML = activeTrailDrawer(scene, board) || '';
}

export function clearMoveTrail() {
  activeTrailDrawer = null;
  const trailOverlay = $('#trail-overlay');
  if (trailOverlay) trailOverlay.innerHTML = '';
}

function tileRenderLevel(board, cell) {
  if (board) {
    const cx = clamp(Math.floor(cell.x), 0, board.width - 1);
    const cy = clamp(Math.floor(cell.y), 0, board.height - 1);
    const tile = board.tiles[cy * board.width + cx];
    if (tile) return tile.renderLevel;
  }
  return toRenderLevel(cellHeightAt(cell.x, cell.y));
}

function projectedDestPolygon(board, scene, cell, extraStyle = '') {
  const z = tileRenderLevel(board, cell) * scene.heightScale;
  const pts = quad(scene.project, cell.x + 0.08, cell.y + 0.08, z, 0.84, 0.84)
    .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  return `<polygon class="move-dest" points="${pts}"${extraStyle ? ` style="${extraStyle}"` : ''}/>`;
}

function projectPointAtLevel(scene, x, y, renderLevel, extraZ = 0) {
  return scene.project(x, y, renderLevel * scene.heightScale + extraZ);
}

function sampleArcPolyline(scene, p1, p2, peakExtraZ, peak2dLiftPx, samples = 18) {
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = p1.x + (p2.x - p1.x) * t;
    const y = p1.y + (p2.y - p1.y) * t;
    const rl = p1.rl + (p2.rl - p1.rl) * t;
    const arc = Math.sin(Math.PI * t);
    const extraZ = arc * peakExtraZ;
    const [sx, sy] = projectPointAtLevel(scene, x, y, rl, extraZ);
    // 2D 俯视时没有 Z 透视抬升，用轻微屏幕向上偏移保留弹跳弧线观感；3D 时靠真实 Z 轴呈现
    const lift2d = (1 - scene.turn) * arc * peak2dLiftPx;
    pts.push(`${sx.toFixed(1)},${(sy - lift2d).toFixed(1)}`);
  }
  return pts.join(' ');
}

function sleepPlayback(ms, token) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (token !== runtime.playbackToken) reject('skipped');
      else resolve();
    }, ms);
    if (token !== runtime.playbackToken) {
      clearTimeout(timer);
      reject('skipped');
    }
  });
}

function animatePlaybackRaf(durationMs, token, onFrame) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    function tick(now) {
      if (token !== runtime.playbackToken) { reject('skipped'); return; }
      const t = clamp((now - started) / Math.max(1, durationMs), 0, 1);
      onFrame(t);
      if (t >= 1) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

function setPose(unitId, pose) {
  runtime.animatedPoses.set(unitId, pose);
  scheduleDraw(false);
}

function clearPose(unitId) {
  runtime.animatedPoses.delete(unitId);
  scheduleDraw(false);
}

export function renderWalkTrail(path, doneIdx, foe, fading = false) {
  if (!path || path.length < 2) {
    clearMoveTrail();
    return;
  }
  setActiveTrail((scene, board) => {
    const pts = path.map(cell => {
      const z = tileRenderLevel(board, cell) * scene.heightScale;
      const [cx, cy] = scene.project(cell.x + 0.5, cell.y + 0.5, z);
      return { cx, cy };
    });
    const toPoints = arr => arr.map(p => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(' ');
    const donePts = pts.slice(0, Math.min(pts.length, doneIdx + 1));
    const remPts = pts.slice(Math.max(0, doneIdx));
    const start = pts[0];
    const dest = path[path.length - 1];
    const destPt = pts[pts.length - 1];
    const nodes = pts.slice(1, -1).map((p, i) =>
      `<circle class="move-node${i + 1 <= doneIdx ? ' done' : ''}" cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="3.2"/>`,
    ).join('');
    return `<g class="${foe ? 'move-trail-foe' : ''}${fading ? ' trail-fade' : ''}">
      ${projectedDestPolygon(board, scene, dest)}
      <polyline class="move-trail-bg" points="${toPoints(pts)}"/>
      ${donePts.length >= 2 ? `<polyline class="move-trail-done" points="${toPoints(donePts)}"/>` : ''}
      ${remPts.length >= 2 ? `<polyline class="move-trail-rem" points="${toPoints(remPts)}"/>` : ''}
      <circle class="move-origin" cx="${start.cx.toFixed(1)}" cy="${start.cy.toFixed(1)}" r="6.5"/>
      ${nodes}
      <text class="move-dist" x="${destPt.cx.toFixed(1)}" y="${(destPt.cy - 22).toFixed(1)}">${path.length - 1} 格</text>
    </g>`;
  });
}

function effectiveUnitPos(unit) {
  if (!unit) return null;
  const pose = runtime.animatedPoses.get(unit.id);
  if (pose) {
    return { x: pose.x - 0.5, y: pose.y - 0.5, renderLevel: pose.renderLevel };
  }
  return { x: unit.position.x, y: unit.position.y };
}

export function spawnFloatAt(unitId, text, cls) {
  const fxLayer = $('#fx');
  if (!fxLayer) return;
  const unit = findUnit(unitId);
  if (!unit) return;
  const scene = getStageScene();
  const pos = effectiveUnitPos(unit);
  const [sx, sy, pxPerCell] = projectWorld(pos.x + 0.5, pos.y + 0.5, 0);
  const scale = clamp(pxPerCell / 60, 0.45, 1.4);
  const lift = (TOKEN_3D_LIFT * (scene?.turn ?? 0) + 18) * scale;
  const el = document.createElement('div');
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${sx.toFixed(1)}px`;
  el.style.top = `${(sy - lift).toFixed(1)}px`;
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

export async function playMovement(movement, token, { keepEndPose = false } = {}) {
  const { unitId, from, to, style = 'walk', path: serverPath } = movement;
  if (!from || !to || (from.x === to.x && from.y === to.y)) return;
  const unit = findUnit(unitId);
  const foe = unit ? !isFriendly(unit) : false;
  const board = getStageBoard();
  const rl1 = tileRenderLevel(board, from);
  const rl2 = tileRenderLevel(board, to);
  const p1 = { x: from.x + 0.5, y: from.y + 0.5, rl: rl1 };
  const p2 = { x: to.x + 0.5, y: to.y + 0.5, rl: rl2 };
  const tokenEl = () => $(`#tokens .token[data-unit-id="${CSS.escape(unitId)}"]`);

  runtime.animatingUnitIds.add(unitId);
  lookAt({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true);
  try {
    setPose(unitId, { x: p1.x, y: p1.y, renderLevel: rl1 });
    const startEl = tokenEl();

    if (style === 'teleport') {
      const drawTp = (fading = false) => setActiveTrail((scene) => {
        const [x1, y1, s1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const [x2, y2, s2] = projectPointAtLevel(scene, p2.x, p2.y, rl2);
        const r1 = clamp(s1 * 0.32, 12, 24);
        const r2 = clamp(s2 * 0.38, 14, 28);
        const arcPts = sampleArcPolyline(scene, p1, p2, 2.2 * HEIGHT_PER_LEVEL, 52);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="tp-ring" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="${r1.toFixed(1)}"/>
          <circle class="tp-ring" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${r2.toFixed(1)}"/>
          <polyline class="tp-arc" points="${arcPts}"/>
        </g>`;
      });
      drawTp(false);
      startEl?.classList.add('blink-out');
      await sleepPlayback(240, token);
      if (startEl) {
        startEl.classList.remove('blink-out');
        setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
        startEl.classList.add('blink-in');
      }
      await sleepPlayback(260, token);
      startEl?.classList.remove('blink-in');
      drawTp(true);
      await sleepPlayback(280, token);
      clearMoveTrail();
      return;
    }

    if (style === 'charge') {
      let prog = 0;
      let shock = false;
      const drawCharge = (fading = false) => setActiveTrail((scene, b) => {
        const [x1, y1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const cxW = p1.x + (p2.x - p1.x) * prog;
        const cyW = p1.y + (p2.y - p1.y) * prog;
        const rlW = rl1 + (rl2 - rl1) * prog;
        const [cx, cy] = projectPointAtLevel(scene, cxW, cyW, rlW);
        const dx = cx - x1;
        const dy = cy - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const [x2, y2, s2] = projectPointAtLevel(scene, p2.x, p2.y, rl2);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <line class="charge-wake" x1="${(x1 + nx * 9).toFixed(1)}" y1="${(y1 + ny * 9).toFixed(1)}" x2="${(cx + nx * 5).toFixed(1)}" y2="${(cy + ny * 5).toFixed(1)}"/>
          <line class="charge-wake" x1="${(x1 - nx * 9).toFixed(1)}" y1="${(y1 - ny * 9).toFixed(1)}" x2="${(cx - nx * 5).toFixed(1)}" y2="${(cy - ny * 5).toFixed(1)}"/>
          <line class="charge-line" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}"/>
          ${projectedDestPolygon(b, scene, to)}
          ${shock ? `<circle class="shock-ring" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${clamp(s2 * 0.42, 14, 28).toFixed(1)}"/>` : ''}
        </g>`;
      });
      drawCharge(false);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = t < 0.82 ? Math.pow(t / 0.82, 0.55) * 1.04 : 1.04 - ((t - 0.82) / 0.18) * 0.04;
        prog = clamp(ease, 0, 1);
        setPose(unitId, {
          x: p1.x + (p2.x - p1.x) * ease,
          y: p1.y + (p2.y - p1.y) * ease,
          renderLevel: rl1 + (rl2 - rl1) * prog,
          scaleX: t < 0.85 ? 1.08 : 1,
          scaleY: t < 0.85 ? 0.94 : 1,
        });
        redrawActiveTrail();
      });
      startEl?.classList.remove('manual-anim');
      setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
      prog = 1;
      shock = true;
      redrawActiveTrail();
      await sleepPlayback(220, token);
      drawCharge(true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'jump') {
      const peakWorldZ = (2.4 + Math.min(2, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.28)) * HEIGHT_PER_LEVEL;
      const peak2dPx = 56;
      let curT = 0;
      let shock = false;
      const drawJump = (fading = false) => setActiveTrail((scene, b) => {
        const [x1, y1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const [x2, y2, s2] = projectPointAtLevel(scene, p2.x, p2.y, rl2);
        const gxW = p1.x + (p2.x - p1.x) * curT;
        const gyW = p1.y + (p2.y - p1.y) * curT;
        const grl = rl1 + (rl2 - rl1) * curT;
        const [gx, gy, gs] = projectPointAtLevel(scene, gxW, gyW, grl);
        const arc = Math.sin(Math.PI * curT);
        const sc = clamp(1 - arc * 0.42, 0.55, 1) * clamp(gs / 60, 0.5, 1.3);
        const arcPts = sampleArcPolyline(scene, p1, p2, peakWorldZ, peak2dPx);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>
          <polyline class="jump-arc" points="${arcPts}"/>
          ${projectedDestPolygon(b, scene, to)}
          ${!fading && !shock ? `<ellipse class="air-shadow" cx="${gx.toFixed(1)}" cy="${(gy + 8).toFixed(1)}" rx="${(20 * sc).toFixed(1)}" ry="${(9 * sc).toFixed(1)}"/>` : ''}
          ${shock ? `<circle class="shock-ring" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${clamp(s2 * 0.44, 16, 30).toFixed(1)}"/>` : ''}
        </g>`;
      });
      drawJump(false);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(520, token, t => {
        curT = t;
        const scene = getStageScene();
        const arc = Math.sin(Math.PI * t);
        const extraZ = arc * peakWorldZ;
        const lift2d = (1 - (scene?.turn ?? 0)) * arc * peak2dPx;
        const scalePop = 1 + arc * 0.24;
        setPose(unitId, {
          x: p1.x + (p2.x - p1.x) * t,
          y: p1.y + (p2.y - p1.y) * t,
          renderLevel: rl1 + (rl2 - rl1) * t,
          extraZ,
          offsetY: -lift2d,
          scaleX: scalePop,
          scaleY: scalePop,
        });
        redrawActiveTrail();
      });
      startEl?.classList.remove('manual-anim');
      setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
      startEl?.classList.add('land-pop');
      curT = 1;
      shock = true;
      redrawActiveTrail();
      await sleepPlayback(240, token);
      startEl?.classList.remove('land-pop');
      drawJump(true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'fly') {
      const peakWorldZ = 2.0 * HEIGHT_PER_LEVEL;
      const peak2dPx = 32;
      let curEase = 0;
      let curEnv = 0;
      const drawFly = (fading = false) => setActiveTrail((scene, b) => {
        const [x1, y1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const [x2, y2] = projectPointAtLevel(scene, p2.x, p2.y, rl2);
        const gxW = p1.x + (p2.x - p1.x) * curEase;
        const gyW = p1.y + (p2.y - p1.y) * curEase;
        const grl = rl1 + (rl2 - rl1) * curEase;
        const [gx, gy, gs] = projectPointAtLevel(scene, gxW, gyW, grl);
        const sc = clamp(1 - curEnv * 0.34, 0.62, 1) * clamp(gs / 60, 0.5, 1.3);
        const arcPts = sampleArcPolyline(scene, p1, p2, peakWorldZ, peak2dPx);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${x1.toFixed(1)}" y1="${(y1 + 6).toFixed(1)}" x2="${x2.toFixed(1)}" y2="${(y2 + 6).toFixed(1)}"/>
          <polyline class="fly-arc" points="${arcPts}"/>
          ${projectedDestPolygon(b, scene, to, 'stroke:#99d3f7;fill:rgba(153,211,247,.1)')}
          ${!fading ? `<ellipse class="air-shadow" cx="${gx.toFixed(1)}" cy="${(gy + 10).toFixed(1)}" rx="${(21 * sc).toFixed(1)}" ry="${(9 * sc).toFixed(1)}"/>` : ''}
        </g>`;
      });
      drawFly(false);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(700, token, t => {
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const env = Math.sin(Math.PI * ease);
        curEase = ease;
        curEnv = env;
        const scene = getStageScene();
        const extraZ = (Math.pow(env, 0.55) * peakWorldZ) + Math.sin(t * Math.PI * 4) * 0.14 * env;
        const lift2d = (1 - (scene?.turn ?? 0)) * (peak2dPx * Math.pow(env, 0.55) + Math.sin(t * Math.PI * 4) * 3.5 * env);
        const pop = 1 + 0.15 * Math.pow(env, 0.55);
        setPose(unitId, {
          x: p1.x + (p2.x - p1.x) * ease,
          y: p1.y + (p2.y - p1.y) * ease,
          renderLevel: rl1 + (rl2 - rl1) * ease,
          extraZ,
          offsetY: -lift2d,
          scaleX: pop,
          scaleY: pop,
        });
        redrawActiveTrail();
      });
      startEl?.classList.remove('manual-anim');
      setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
      await sleepPlayback(200, token);
      drawFly(true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'burrow') {
      let prog = 0;
      let startRing = true;
      let endRing = false;
      const drawBurrow = (fading = false) => setActiveTrail((scene) => {
        const [x1, y1, s1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const [x2, y2, s2] = projectPointAtLevel(scene, p2.x, p2.y, rl2);
        const [cx, cy] = projectPointAtLevel(scene, p1.x + (p2.x - p1.x) * prog, p1.y + (p2.y - p1.y) * prog, rl1 + (rl2 - rl1) * prog);
        const r1 = clamp(s1 * 0.36, 12, 24);
        const r2 = clamp(s2 * 0.4, 14, 28);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="burrow-dust" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="${r1.toFixed(1)}"/>
          <circle class="burrow-dust" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${r1.toFixed(1)}" opacity="${prog > 0.85 ? 1 : 0.35}"/>
          ${prog > 0.02 ? `<line class="burrow-tunnel" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}"/><line class="burrow-crack" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}"/>` : ''}
          ${!fading && prog > 0.02 && prog < 0.99 ? `<circle class="burrow-mound" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12"/>` : ''}
          ${startRing ? `<circle class="shock-ring earth" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="${r1.toFixed(1)}"/>` : ''}
          ${endRing ? `<circle class="shock-ring earth" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${r2.toFixed(1)}"/>` : ''}
        </g>`;
      });
      drawBurrow(false);
      startEl?.classList.add('dig-in');
      await sleepPlayback(260, token);
      startRing = false;
      await animatePlaybackRaf(580, token, t => {
        prog = t;
        redrawActiveTrail();
      });
      if (startEl) {
        startEl.classList.remove('dig-in');
        setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
        startEl.classList.add('dig-out');
      }
      prog = 1;
      endRing = true;
      redrawActiveTrail();
      await sleepPlayback(280, token);
      startEl?.classList.remove('dig-out');
      endRing = false;
      drawBurrow(true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'forced') {
      let prog = 0.05;
      const drawForced = (fading = false) => setActiveTrail((scene) => {
        const [x1, y1, s1] = projectPointAtLevel(scene, p1.x, p1.y, rl1);
        const [cx, cy] = projectPointAtLevel(scene, p1.x + (p2.x - p1.x) * prog, p1.y + (p2.y - p1.y) * prog, rl1 + (rl2 - rl1) * prog);
        return `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="shock-ring foe" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="${clamp(s1 * 0.34, 12, 24).toFixed(1)}"/>
          <line class="forced-line" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}"/>
        </g>`;
      });
      startEl?.classList.add('hit');
      drawForced(false);
      await sleepPlayback(120, token);
      startEl?.classList.remove('hit');
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = 1 - Math.pow(1 - t, 3.2);
        const shake = (1 - t) * Math.sin(t * 28) * 3.5;
        prog = ease;
        setPose(unitId, {
          x: p1.x + (p2.x - p1.x) * ease,
          y: p1.y + (p2.y - p1.y) * ease,
          renderLevel: rl1 + (rl2 - rl1) * ease,
          offsetY: shake,
        });
        redrawActiveTrail();
      });
      startEl?.classList.remove('manual-anim');
      setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
      await sleepPlayback(220, token);
      drawForced(true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    // 默认 walk：优先采用后端最速路径（防穿陡崖），兜底走同口径前端最速寻路
    const path = Array.isArray(serverPath) && serverPath.length >= 2
      ? serverPath
      : findGridPath(from, to, unitId);
    const totalSteps = path.length - 1;
    const stepMs = totalSteps > 5 ? 115 : 145;
    const stepPauseMs = totalSteps > 5 ? 40 : 65;
    renderWalkTrail(path, 0, foe, false);
    await sleepPlayback(150, token);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      const rla = tileRenderLevel(board, a);
      const rlb = tileRenderLevel(board, b);
      await animatePlaybackRaf(stepMs, token, t => {
        const ease = 1 - Math.pow(1 - t, 2.2);
        const hopZ = Math.sin(Math.PI * t) * 0.14 * HEIGHT_PER_LEVEL;
        setPose(unitId, {
          x: a.x + 0.5 + (b.x - a.x) * ease,
          y: a.y + 0.5 + (b.y - a.y) * ease,
          renderLevel: rla + (rlb - rla) * ease,
          extraZ: hopZ,
        });
      });
      renderWalkTrail(path, i, foe, false);
      if (i < path.length - 1) {
        await sleepPlayback(stepPauseMs, token);
      }
    }
    await sleepPlayback(180, token);
    renderWalkTrail(path, path.length - 1, foe, true);
    await sleepPlayback(240, token);
    clearMoveTrail();
  } finally {
    const el = tokenEl();
    if (el) {
      el.classList.remove('walking', 'manual-anim', 'blink-out', 'blink-in', 'dig-in', 'dig-out', 'land-pop');
    }
    if (keepEndPose) {
      setPose(unitId, { x: p2.x, y: p2.y, renderLevel: rl2 });
    } else {
      clearPose(unitId);
    }
    runtime.animatingUnitIds.delete(unitId);
  }
}

function resolveActorActionCue(op) {
  const actorId = op.actorId;
  if (!actorId) return null;
  const actor = findUnit(actorId);
  if (!actor) return null;

  const deltas = op.resourceDeltas ?? [];
  const buffs = op.buffChanges ?? [];
  const otherTargetIds = [];
  const pushTarget = id => {
    if (id && id !== actorId && !otherTargetIds.includes(id)) otherTargetIds.push(id);
  };
  for (const d of deltas) {
    if (d.resource === 'HP') pushTarget(d.unitId);
  }
  for (const b of buffs) {
    if (b.kind === 'add') pushTarget(b.unitId);
  }

  const spentMp = deltas.some(d => d.unitId === actorId && d.resource === 'MP' && d.delta < 0);
  const spentAction = deltas.some(d => d.unitId === actorId && (d.resource === 'ACTION' || d.resource === 'BONUS_ACTION' || d.resource === 'REACTION') && d.delta < 0);
  const selfHealed = deltas.some(d => d.unitId === actorId && d.resource === 'HP' && d.delta > 0);
  const selfBuffed = buffs.some(b => b.unitId === actorId && b.kind === 'add');
  const gainedMove = deltas.some(d => d.unitId === actorId && d.resource === 'MOVE' && d.delta > 0);

  if (otherTargetIds.length > 0) {
    const primaryTarget = findUnit(otherTargetIds[0]);
    if (primaryTarget) {
      const actorPos = effectiveUnitPos(actor);
      const targetPos = effectiveUnitPos(primaryTarget);
      const dist = Math.hypot(targetPos.x - actorPos.x, targetPos.y - actorPos.y);
      const isHarm = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta < 0);
      const isHeal = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta > 0);
      if (isHarm && dist <= 1.6 && otherTargetIds.length === 1) {
        return { kind: 'lunge', actorId, target: primaryTarget, aura: spentMp ? 'arcane' : 'glow' };
      }
      return { kind: 'cast', actorId, aura: isHeal ? 'heal' : spentMp ? 'arcane' : 'glow' };
    }
  }

  if (op.narration?.tone === 'miss') {
    const actorPos = effectiveUnitPos(actor);
    const foes = (ui.battle?.units ?? []).filter(u => alive(u) && isFriendly(u) !== isFriendly(actor));
    const nearest = foes
      .map(u => {
        const pos = effectiveUnitPos(u);
        return { unit: u, dist: Math.hypot(pos.x - actorPos.x, pos.y - actorPos.y) };
      })
      .sort((a, b) => a.dist - b.dist)[0];
    if (nearest && nearest.dist <= 1.6) {
      return { kind: 'lunge', actorId, target: nearest.unit, aura: 'glow' };
    }
    return { kind: 'cast', actorId, aura: spentMp ? 'arcane' : 'glow' };
  }

  if (spentAction && (selfHealed || selfBuffed || gainedMove)) {
    return { kind: 'self', actorId, aura: selfHealed ? 'heal' : spentMp ? 'arcane' : 'glow' };
  }
  return null;
}

function showCastRing(unitId, aura) {
  const ringClass = aura === 'arcane' ? 'cast-ring arcane' : aura === 'heal' ? 'cast-ring heal' : 'cast-ring';
  setActiveTrail((scene, board) => {
    const unit = findUnit(unitId);
    if (!unit) return '';
    const pos = effectiveUnitPos(unit);
    const rl = pos.renderLevel ?? tileRenderLevel(board, pos);
    const [cx, cy, pxPerCell] = projectPointAtLevel(scene, pos.x + 0.5, pos.y + 0.5, rl);
    const r = clamp(pxPerCell * 0.46, 16, 32);
    return `<circle class="${ringClass}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}"/>`;
  });
}

export async function playActorActionAnimation(op, token, onImpact, { keepActorPose = false } = {}) {
  const cue = resolveActorActionCue(op);
  if (!cue) {
    onImpact();
    return;
  }
  const el = $(`#tokens .token[data-unit-id="${CSS.escape(cue.actorId)}"]`);
  if (!el) {
    onImpact();
    return;
  }

  const auraClass = cue.aura === 'arcane' ? 'cast-arcane' : cue.aura === 'heal' ? 'cast-heal' : 'cast-glow';
  runtime.animatingUnitIds.add(cue.actorId);
  let impacted = false;
  const triggerImpact = () => {
    if (impacted) return;
    impacted = true;
    onImpact();
  };

  const actor = findUnit(cue.actorId);
  const board = getStageBoard();
  const actorStart = effectiveUnitPos(actor);
  const baseX = actorStart ? actorStart.x + 0.5 : 0;
  const baseY = actorStart ? actorStart.y + 0.5 : 0;
  const baseRl = actorStart ? (actorStart.renderLevel ?? tileRenderLevel(board, actorStart)) : 0;

  try {
    el.classList.add('manual-anim', auraClass);

    if (cue.kind === 'lunge' && cue.target && actor) {
      const targetPos = effectiveUnitPos(cue.target);
      const targetRl = targetPos.renderLevel ?? tileRenderLevel(board, targetPos);
      const dxW = targetPos.x - actorStart.x;
      const dyW = targetPos.y - actorStart.y;
      const lenW = Math.hypot(dxW, dyW) || 1;
      const uxW = dxW / lenW;
      const uyW = dyW / lenW;
      const dzRl = (targetRl - baseRl) * 0.35;

      await animatePlaybackRaf(85, token, t => {
        const pull = 0.14 * Math.sin(t * Math.PI * 0.5);
        const s = 1 + 0.04 * t;
        setPose(cue.actorId, {
          x: baseX - uxW * pull,
          y: baseY - uyW * pull,
          renderLevel: baseRl,
          scaleX: s,
          scaleY: s,
        });
      });
      await animatePlaybackRaf(95, token, t => {
        const ease = t * t;
        const reach = -0.14 + 0.54 * ease;
        const s = 1.04 + 0.08 * ease;
        setPose(cue.actorId, {
          x: baseX + uxW * reach,
          y: baseY + uyW * reach,
          renderLevel: baseRl + dzRl * ease,
          scaleX: s,
          scaleY: s,
        });
      });
      triggerImpact();
      await animatePlaybackRaf(165, token, t => {
        const ease = 1 - Math.pow(1 - t, 2.4);
        const reach = 0.40 * (1 - ease);
        const s = 1.12 - 0.12 * ease;
        setPose(cue.actorId, {
          x: baseX + uxW * reach,
          y: baseY + uyW * reach,
          renderLevel: baseRl + dzRl * (1 - ease),
          scaleX: s,
          scaleY: s,
        });
      });
      return;
    }

    if (cue.kind === 'cast' && actor) {
      showCastRing(cue.actorId, cue.aura);
      await animatePlaybackRaf(170, token, t => {
        const ease = Math.sin(t * Math.PI * 0.5);
        const s = 1 + 0.13 * ease;
        setPose(cue.actorId, {
          x: baseX,
          y: baseY,
          renderLevel: baseRl,
          offsetY: -3 * ease,
          scaleX: s,
          scaleY: s,
        });
      });
      triggerImpact();
      await animatePlaybackRaf(160, token, t => {
        const ease = 1 - t;
        const s = 1 + 0.13 * ease;
        setPose(cue.actorId, {
          x: baseX,
          y: baseY,
          renderLevel: baseRl,
          offsetY: -3 * ease,
          scaleX: s,
          scaleY: s,
        });
      });
      clearMoveTrail();
      return;
    }

    if (actor) {
      showCastRing(cue.actorId, cue.aura);
      await animatePlaybackRaf(140, token, t => {
        const ease = Math.sin(t * Math.PI * 0.5);
        const s = 1 + 0.1 * ease;
        setPose(cue.actorId, {
          x: baseX,
          y: baseY,
          renderLevel: baseRl,
          offsetY: -5 * ease,
          scaleX: s,
          scaleY: s,
        });
      });
      triggerImpact();
      await animatePlaybackRaf(150, token, t => {
        const ease = 1 - t;
        const s = 1 + 0.1 * ease;
        setPose(cue.actorId, {
          x: baseX,
          y: baseY,
          renderLevel: baseRl,
          offsetY: -5 * ease,
          scaleX: s,
          scaleY: s,
        });
      });
      clearMoveTrail();
    }
  } finally {
    el.classList.remove('manual-anim', 'cast-glow', 'cast-arcane', 'cast-heal');
    if (keepActorPose && actorStart) {
      setPose(cue.actorId, { x: baseX, y: baseY, renderLevel: baseRl });
    } else {
      clearPose(cue.actorId);
    }
    runtime.animatingUnitIds.delete(cue.actorId);
    renderTokens();
  }
}

export function playOperationFeedback(op) {
  for (const delta of op.resourceDeltas ?? []) {
    if (delta.resource === 'HP') {
      if (delta.delta < 0) {
        spawnFloatAt(delta.unitId, String(delta.delta), 'dmg');
        const el = $(`#tokens .token[data-unit-id="${CSS.escape(delta.unitId)}"]`);
        if (el) {
          el.classList.remove('hit');
          void el.offsetWidth;
          el.classList.add('hit');
        }
      } else if (delta.delta > 0) {
        spawnFloatAt(delta.unitId, `+${delta.delta}`, 'heal');
      }
    } else if (delta.resource === 'MP' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} MP`, 'mp');
    } else if (delta.resource === 'SP' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} SP`, 'sp');
    } else if (delta.resource === 'SHIELD' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} 盾`, 'shield');
    }
  }
  for (const buff of op.buffChanges ?? []) {
    if (buff.kind === 'add') {
      spawnFloatAt(buff.unitId, `+${buff.name}`, 'info');
    }
  }
  if (op.narration?.tone === 'miss' && op.actorId) {
    spawnFloatAt(op.actorId, '未命中', 'miss');
  }
}

function operationHasVisualBeat(op) {
  const deltas = op.resourceDeltas ?? [];
  return (op.movements?.length ?? 0) > 0
    || deltas.some(d => ['HP', 'MP', 'SP', 'SHIELD'].includes(d.resource))
    || (op.buffChanges?.length ?? 0) > 0
    || Boolean(op.narration);
}

function operationRestMs(op) {
  if (!operationHasVisualBeat(op)) return 0;
  const deltas = op.resourceDeltas ?? [];
  const hasDeath = op.narration?.tone === 'death'
    || deltas.some(d => d.resource === 'HP' && d.before > 0 && d.current <= 0);
  if (hasDeath) return 800;
  const hasHeavyOutcome = deltas.some(d => d.resource === 'HP' && d.delta !== 0)
    || (op.buffChanges?.some(b => b.kind === 'add') ?? false)
    || op.narration?.tone === 'miss';
  if (hasHeavyOutcome) return 650;
  return 400;
}

export async function drainPlaybackQueue() {
  if (ui.playing) return;
  ui.playing = true;
  startAiClock();
  const token = runtime.playbackToken;
  let lastVisualActorId = null;
  let lastRestMs = 0;
  try {
    while (runtime.playbackQueue.length > 0) {
      const op = runtime.playbackQueue.shift();
      const hasVisual = operationHasVisualBeat(op);
      const item = findAiToolEntry(op.toolCallId);
      if (item) item.status = 'playing';

      if (hasVisual && op.actorId && lastVisualActorId && op.actorId !== lastVisualActorId) {
        const nextActor = findUnit(op.actorId);
        if (nextActor) lookAt(nextActor.position, true);
        const turnSwitchWaitMs = Math.max(420, 900 - lastRestMs);
        await sleepPlayback(turnSwitchWaitMs, token);
      }

      if (op.actorId) ui.ai.actorId = op.actorId;
      if (hasVisual) setCompactPillTitle(`执行 · ${op.name}`, 'exec', true);
      hooks.renderDock();

      const allMovements = op.movements ?? [];
      const preMovements = allMovements.filter(m => !m.afterAction);
      const postMovements = allMovements.filter(m => Boolean(m.afterAction));
      const postPinByUnit = new Map();
      for (const m of postMovements) {
        if (!postPinByUnit.has(m.unitId) && m.from) {
          postPinByUnit.set(m.unitId, m.from);
        }
      }

      // 1. 先播放行动前的移动，并将棋子保持在落点，避免快照到达前瞬移回原点
      for (const movement of preMovements) {
        await playMovement(movement, token, { keepEndPose: true });
      }

      // 2. 播放攻击/施法/自身动作；若之后还有后置移动，应用快照时临时固定这些单位在移动起点，防止提前瞬移
      const hasActorPostMove = Boolean(op.actorId && postPinByUnit.has(op.actorId));
      await playActorActionAnimation(op, token, () => {
        const board = getStageBoard();
        for (const [unitId, fromPos] of postPinByUnit.entries()) {
          setPose(unitId, {
            x: fromPos.x + 0.5,
            y: fromPos.y + 0.5,
            renderLevel: tileRenderLevel(board, fromPos),
          });
        }
        if (op.snapshot) {
          let snapshot = op.snapshot;
          if (runtime.pendingAutoControlCount > 0 && ui.battle?.battleId === snapshot.battleId) {
            snapshot = { ...snapshot, aiControlledPlayerUnitIds: ui.battle.aiControlledPlayerUnitIds };
          } else if (runtime.pendingFinalBattle && runtime.pendingFinalBattle.battleId === snapshot.battleId
            && (runtime.pendingFinalBattle.revision ?? 0) >= (snapshot.revision ?? 0)) {
            snapshot = { ...snapshot, aiControlledPlayerUnitIds: runtime.pendingFinalBattle.aiControlledPlayerUnitIds };
          }
          if (runtime.pendingReactionCount > 0 && ui.battle?.battleId === snapshot.battleId) {
            const reactionMap = new Map((ui.battle.units ?? []).map(u => [u.id, u.reactions]));
            snapshot = {
              ...snapshot,
              units: snapshot.units.map(u => (reactionMap.has(u.id) ? { ...u, reactions: reactionMap.get(u.id) } : u)),
            };
          }
          hooks.applyBattle(snapshot);
          hooks.renderBattle();
        }
        playOperationFeedback(op);
      }, { keepActorPose: hasActorPostMove });

      // 3. 播放行动后的移动（例如先施放魔法飞弹再移动，或推挤击退）
      for (const movement of postMovements) {
        await playMovement(movement, token, { keepEndPose: true });
      }

      // 本条操作的所有演出与快照已完全对齐，释放临时固定姿态
      for (const movement of allMovements) {
        clearPose(movement.unitId);
      }
      renderTokens();
      if (item) item.status = 'done';
      renderAiPill();

      const restMs = operationRestMs(op);
      if (hasVisual && op.actorId) lastVisualActorId = op.actorId;
      lastRestMs = restMs;
      if (restMs > 0) {
        await sleepPlayback(restMs, token);
      }
    }
  } catch (reason) {
    if (reason !== 'skipped') console.error('战斗演出播放异常', reason);
  } finally {
    clearMoveTrail();
    runtime.animatingUnitIds.clear();
    runtime.animatedPoses.clear();
    ui.playing = false;
    if (runtime.pendingFinalBattle) {
      const finalBattle = runtime.pendingFinalBattle;
      runtime.pendingFinalBattle = null;
      hooks.applyBattle(finalBattle);
    }
    if (runtime.pendingQuestion && ui.battle?.busy && !ui.battle.pendingQuestion) {
      ui.battle = { ...ui.battle, pendingQuestion: runtime.pendingQuestion };
      runtime.pendingQuestion = null;
    }
    if (!ui.ai.active) {
      finishAiPillIfIdle();
    }
    hooks.renderBattle();
  }
}

export function skipPlayback() {
  runtime.playbackToken += 1;
  const lastQueued = runtime.playbackQueue.at(-1);
  runtime.playbackQueue = [];
  if (!runtime.pendingFinalBattle && lastQueued?.snapshot) {
    runtime.pendingFinalBattle = lastQueued.snapshot;
  }
  for (const run of ui.ai.runs) {
    for (const item of run.entries) {
      if (item.kind === 'tool' && item.status === 'playing') item.status = 'done';
    }
  }
  clearMoveTrail();
  runtime.animatingUnitIds.clear();
  runtime.animatedPoses.clear();
  ui.playing = false;
  if (runtime.pendingFinalBattle) {
    const finalBattle = runtime.pendingFinalBattle;
    runtime.pendingFinalBattle = null;
    hooks.applyBattle(finalBattle);
  }
  if (runtime.pendingQuestion && ui.battle?.busy && !ui.battle.pendingQuestion) {
    ui.battle = { ...ui.battle, pendingQuestion: runtime.pendingQuestion };
    runtime.pendingQuestion = null;
  }
  if (!ui.ai.active) {
    finishAiPillIfIdle();
  }
  hooks.renderBattle();
}
