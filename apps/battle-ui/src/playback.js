import { clamp } from './icons.js';
import {
  $,
  CELL_WIDTH,
  alive,
  findUnit,
  hooks,
  isFriendly,
  runtime,
  ui,
} from './state.js';
import { findGridPath } from './targeting.js';
import { cellCenterPx, lookAt, renderTokens } from './board/boardStage.js';
import {
  findAiToolEntry,
  finishAiPillIfIdle,
  renderAiPill,
  setCompactPillTitle,
  startAiClock,
} from './hud/aiPill.js';

export function clearMoveTrail() {
  const trailOverlay = $('#trail-overlay');
  if (trailOverlay) trailOverlay.innerHTML = '';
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

export function renderWalkTrail(path, doneIdx, foe, fading = false) {
  const trailOverlay = $('#trail-overlay');
  if (!trailOverlay || !path || path.length < 2) {
    clearMoveTrail();
    return;
  }
  const pts = path.map(cellCenterPx);
  const toPoints = arr => arr.map(p => `${p.cx},${p.cy}`).join(' ');
  const donePts = pts.slice(0, Math.min(pts.length, doneIdx + 1));
  const remPts = pts.slice(Math.max(0, doneIdx));
  const start = pts[0];
  const dest = path[path.length - 1];
  const destPt = pts[pts.length - 1];
  const nodes = pts.slice(1, -1).map((p, i) =>
    `<circle class="move-node${i + 1 <= doneIdx ? ' done' : ''}" cx="${p.cx}" cy="${p.cy}" r="3.2"/>`,
  ).join('');
  trailOverlay.innerHTML = `<g class="${foe ? 'move-trail-foe' : ''}${fading ? ' trail-fade' : ''}">
    <rect class="move-dest" x="${dest.x * CELL_WIDTH + 5}" y="${dest.y * runtime.cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${runtime.cellHeight - 10}"/>
    <polyline class="move-trail-bg" points="${toPoints(pts)}"/>
    ${donePts.length >= 2 ? `<polyline class="move-trail-done" points="${toPoints(donePts)}"/>` : ''}
    ${remPts.length >= 2 ? `<polyline class="move-trail-rem" points="${toPoints(remPts)}"/>` : ''}
    <circle class="move-origin" cx="${start.cx}" cy="${start.cy}" r="7"/>
    ${nodes}
    <text class="move-dist" x="${destPt.cx}" y="${dest.y * runtime.cellHeight - 6}">${path.length - 1} 格</text>
  </g>`;
}

export function spawnFloatAt(unitId, text, cls) {
  const fxLayer = $('#fx');
  if (!fxLayer) return;
  const unit = findUnit(unitId);
  if (!unit) return;
  const el = document.createElement('div');
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${(unit.position.x + 0.5) * CELL_WIDTH}px`;
  el.style.top = `${(unit.position.y + 0.25) * runtime.cellHeight}px`;
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

export async function playMovement(movement, token) {
  const trailOverlay = $('#trail-overlay');
  const { unitId, from, to, style = 'walk' } = movement;
  if (!from || !to || (from.x === to.x && from.y === to.y)) return;
  const unit = findUnit(unitId);
  const foe = unit ? !isFriendly(unit) : false;
  const p1 = cellCenterPx(from);
  const p2 = cellCenterPx(to);
  const tokenEl = () => $(`#tokens .token[data-unit-id="${CSS.escape(unitId)}"]`);

  runtime.animatingUnitIds.add(unitId);
  lookAt({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true);
  try {
    const startEl = tokenEl();
    if (startEl) {
      startEl.style.left = `${p1.cx}px`;
      startEl.style.top = `${p1.cy}px`;
    }

    if (style === 'teleport') {
      const mx = (p1.cx + p2.cx) / 2;
      const my = Math.min(p1.cy, p2.cy) - 56;
      const drawTp = (fading = false) => {
        if (!trailOverlay) return;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="tp-ring" cx="${p1.cx}" cy="${p1.cy}" r="18"/>
          <circle class="tp-ring" cx="${p2.cx}" cy="${p2.cy}" r="22"/>
          <path class="tp-arc" d="M ${p1.cx} ${p1.cy} Q ${mx} ${my} ${p2.cx} ${p2.cy}"/>
        </g>`;
      };
      drawTp(false);
      startEl?.classList.add('blink-out');
      await sleepPlayback(240, token);
      if (startEl) {
        startEl.classList.remove('blink-out');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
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
      const dx = p2.cx - p1.cx;
      const dy = p2.cy - p1.cy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const drawCharge = (t, fading = false) => {
        if (!trailOverlay) return;
        const cx = p1.cx + dx * t;
        const cy = p1.cy + dy * t;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="charge-wake" x1="${p1.cx + nx * 10}" y1="${p1.cy + ny * 10}" x2="${cx + nx * 6}" y2="${cy + ny * 6}"/>
          <line class="charge-wake" x1="${p1.cx - nx * 10}" y1="${p1.cy - ny * 10}" x2="${cx - nx * 6}" y2="${cy - ny * 6}"/>
          <line class="charge-line" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * runtime.cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${runtime.cellHeight - 10}"/>
        </g>`;
      };
      drawCharge(0);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = t < 0.82 ? Math.pow(t / 0.82, 0.55) * 1.04 : 1.04 - ((t - 0.82) / 0.18) * 0.04;
        if (startEl) {
          startEl.style.left = `${p1.cx + dx * ease}px`;
          startEl.style.top = `${p1.cy + dy * ease}px`;
          startEl.style.transform = `scale(${t < 0.85 ? 1.08 : 1}, ${t < 0.85 ? 0.94 : 1})`;
        }
        drawCharge(clamp(ease, 0, 1));
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring" cx="${p2.cx}" cy="${p2.cy}" r="24"/>`;
      await sleepPlayback(220, token);
      drawCharge(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'jump') {
      const mx = (p1.cx + p2.cx) / 2;
      const peakLift = 88;
      const my = Math.min(p1.cy, p2.cy) - peakLift;
      const drawJump = (gx, gy, lift, fading = false) => {
        if (!trailOverlay) return;
        const sc = clamp(1 - lift / 180, 0.55, 1);
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${p1.cx}" y1="${p1.cy}" x2="${p2.cx}" y2="${p2.cy}"/>
          <path class="jump-arc" d="M ${p1.cx} ${p1.cy} Q ${mx} ${my} ${p2.cx} ${p2.cy}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * runtime.cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${runtime.cellHeight - 10}"/>
          ${!fading ? `<ellipse class="air-shadow" cx="${gx}" cy="${gy + 18}" rx="${20 * sc}" ry="${9 * sc}"/>` : ''}
        </g>`;
      };
      drawJump(p1.cx, p1.cy, 0);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(520, token, t => {
        const inv = 1 - t;
        const gx = p1.cx + (p2.cx - p1.cx) * t;
        const gy = p1.cy + (p2.cy - p1.cy) * t;
        const arcX = inv * inv * p1.cx + 2 * inv * t * mx + t * t * p2.cx;
        const arcY = inv * inv * p1.cy + 2 * inv * t * my + t * t * p2.cy;
        const lift = Math.max(0, gy - arcY);
        if (startEl) {
          startEl.style.left = `${arcX}px`;
          startEl.style.top = `${arcY}px`;
          startEl.style.transform = `scale(${(1 + (lift / peakLift) * 0.26).toFixed(3)})`;
        }
        drawJump(gx, gy, lift);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
        startEl.classList.add('land-pop');
      }
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring" cx="${p2.cx}" cy="${p2.cy}" r="26"/>`;
      await sleepPlayback(240, token);
      startEl?.classList.remove('land-pop');
      drawJump(p2.cx, p2.cy, 0, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'fly') {
      const mx = (p1.cx + p2.cx) / 2;
      const my = (p1.cy + p2.cy) / 2 - 40;
      const drawFly = (gx, gy, alt, fading = false) => {
        if (!trailOverlay) return;
        const sc = clamp(1 - alt / 160, 0.62, 1);
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${p1.cx}" y1="${p1.cy + 16}" x2="${p2.cx}" y2="${p2.cy + 16}"/>
          <path class="fly-arc" d="M ${p1.cx} ${p1.cy - 18} Q ${mx} ${my - 18} ${p2.cx} ${p2.cy - 18}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * runtime.cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${runtime.cellHeight - 10}" style="stroke:#99d3f7;fill:rgba(153,211,247,.1)"/>
          ${!fading ? `<ellipse class="air-shadow" cx="${gx}" cy="${gy + 22}" rx="${21 * sc}" ry="${9 * sc}"/>` : ''}
        </g>`;
      };
      drawFly(p1.cx, p1.cy, 10);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(700, token, t => {
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const gx = p1.cx + (p2.cx - p1.cx) * ease;
        const gy = p1.cy + (p2.cy - p1.cy) * ease;
        const env = Math.sin(Math.PI * ease);
        const alt = 28 * Math.pow(env, 0.55) + Math.sin(t * Math.PI * 4) * 3.5 * env;
        if (startEl) {
          startEl.style.left = `${gx}px`;
          startEl.style.top = `${gy - alt}px`;
          startEl.style.transform = `scale(${(1 + 0.15 * Math.pow(env, 0.55)).toFixed(3)})`;
        }
        drawFly(gx, gy, alt);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      await sleepPlayback(200, token);
      drawFly(p2.cx, p2.cy, 0, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'burrow') {
      const drawBurrow = (prog, fading = false) => {
        if (!trailOverlay) return;
        const cx = p1.cx + (p2.cx - p1.cx) * prog;
        const cy = p1.cy + (p2.cy - p1.cy) * prog;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="burrow-dust" cx="${p1.cx}" cy="${p1.cy}" r="20"/>
          <circle class="burrow-dust" cx="${p2.cx}" cy="${p2.cy}" r="20" opacity="${prog > 0.85 ? 1 : 0.35}"/>
          ${prog > 0.02 ? `<line class="burrow-tunnel" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/><line class="burrow-crack" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/>` : ''}
          ${!fading && prog > 0.02 && prog < 0.99 ? `<circle class="burrow-mound" cx="${cx}" cy="${cy}" r="13"/>` : ''}
        </g>`;
      };
      drawBurrow(0);
      startEl?.classList.add('dig-in');
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring earth" cx="${p1.cx}" cy="${p1.cy}" r="22"/>`;
      await sleepPlayback(260, token);
      await animatePlaybackRaf(580, token, t => drawBurrow(t));
      if (startEl) {
        startEl.classList.remove('dig-in');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
        startEl.classList.add('dig-out');
      }
      drawBurrow(1);
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring earth" cx="${p2.cx}" cy="${p2.cy}" r="26"/>`;
      await sleepPlayback(280, token);
      startEl?.classList.remove('dig-out');
      drawBurrow(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'forced') {
      const dx = p2.cx - p1.cx;
      const dy = p2.cy - p1.cy;
      const drawForced = (t, fading = false) => {
        if (!trailOverlay) return;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="shock-ring foe" cx="${p1.cx}" cy="${p1.cy}" r="20"/>
          <line class="forced-line" x1="${p1.cx}" y1="${p1.cy}" x2="${p1.cx + dx * t}" y2="${p1.cy + dy * t}"/>
        </g>`;
      };
      startEl?.classList.add('hit');
      drawForced(0.05);
      await sleepPlayback(120, token);
      startEl?.classList.remove('hit');
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = 1 - Math.pow(1 - t, 3.2);
        const shake = (1 - t) * Math.sin(t * 28) * 3.5;
        if (startEl) {
          startEl.style.left = `${p1.cx + dx * ease}px`;
          startEl.style.top = `${p1.cy + dy * ease + shake}px`;
        }
        drawForced(ease);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      await sleepPlayback(220, token);
      drawForced(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    const path = findGridPath(from, to, unitId);
    const totalSteps = path.length - 1;
    const stepMs = totalSteps > 5 ? 115 : 145;
    const stepPauseMs = totalSteps > 5 ? 45 : 75;
    renderWalkTrail(path, 0, foe, false);
    await sleepPlayback(160, token);
    if (startEl) {
      startEl.classList.add('walking');
      startEl.style.setProperty('--step-ms', `${stepMs}ms`);
    }
    for (let i = 1; i < path.length; i++) {
      const pt = cellCenterPx(path[i]);
      if (startEl) {
        startEl.style.left = `${pt.cx}px`;
        startEl.style.top = `${pt.cy}px`;
      }
      renderWalkTrail(path, i, foe, false);
      await sleepPlayback(stepMs, token);
      if (i < path.length - 1) {
        await sleepPlayback(stepPauseMs, token);
      }
    }
    startEl?.classList.remove('walking');
    await sleepPlayback(200, token);
    renderWalkTrail(path, path.length - 1, foe, true);
    await sleepPlayback(260, token);
    clearMoveTrail();
  } finally {
    const el = tokenEl();
    if (el) {
      el.classList.remove('walking', 'manual-anim', 'blink-out', 'blink-in', 'dig-in', 'dig-out', 'land-pop');
      el.style.transform = '';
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
      const dist = Math.hypot(primaryTarget.position.x - actor.position.x, primaryTarget.position.y - actor.position.y);
      const isHarm = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta < 0);
      const isHeal = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta > 0);
      if (isHarm && dist <= 1.6 && otherTargetIds.length === 1) {
        return { kind: 'lunge', actorId, target: primaryTarget, aura: spentMp ? 'arcane' : 'glow' };
      }
      return { kind: 'cast', actorId, aura: isHeal ? 'heal' : spentMp ? 'arcane' : 'glow' };
    }
  }

  if (op.narration?.tone === 'miss') {
    const foes = (ui.battle?.units ?? []).filter(u => alive(u) && isFriendly(u) !== isFriendly(actor));
    const nearest = foes
      .map(u => ({ unit: u, dist: Math.hypot(u.position.x - actor.position.x, u.position.y - actor.position.y) }))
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
  const trailOverlay = $('#trail-overlay');
  if (!trailOverlay) return;
  const unit = findUnit(unitId);
  if (!unit) return;
  const { cx, cy } = cellCenterPx(unit.position);
  const ringClass = aura === 'arcane' ? 'cast-ring arcane' : aura === 'heal' ? 'cast-ring heal' : 'cast-ring';
  trailOverlay.innerHTML = `<circle class="${ringClass}" cx="${cx}" cy="${cy}" r="28"/>`;
}

export async function playActorActionAnimation(op, token, onImpact) {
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

  try {
    el.classList.add('manual-anim', auraClass);

    if (cue.kind === 'lunge' && cue.target) {
      const actor = findUnit(cue.actorId);
      const fromPt = cellCenterPx(actor.position);
      const toPt = cellCenterPx(cue.target.position);
      const dx = toPt.cx - fromPt.cx;
      const dy = toPt.cy - fromPt.cy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      await animatePlaybackRaf(85, token, t => {
        const pull = 7 * Math.sin(t * Math.PI * 0.5);
        el.style.transform = `translate(${(-ux * pull).toFixed(1)}px, ${(-uy * pull).toFixed(1)}px) scale(${(1 + 0.04 * t).toFixed(3)})`;
      });
      await animatePlaybackRaf(95, token, t => {
        const ease = t * t;
        const reach = -7 + 31 * ease;
        el.style.transform = `translate(${(ux * reach).toFixed(1)}px, ${(uy * reach).toFixed(1)}px) scale(${(1.04 + 0.08 * ease).toFixed(3)})`;
      });
      triggerImpact();
      await animatePlaybackRaf(165, token, t => {
        const ease = 1 - Math.pow(1 - t, 2.4);
        const reach = 24 * (1 - ease);
        el.style.transform = `translate(${(ux * reach).toFixed(1)}px, ${(uy * reach).toFixed(1)}px) scale(${(1.12 - 0.12 * ease).toFixed(3)})`;
      });
      return;
    }

    if (cue.kind === 'cast') {
      showCastRing(cue.actorId, cue.aura);
      await animatePlaybackRaf(170, token, t => {
        const ease = Math.sin(t * Math.PI * 0.5);
        el.style.transform = `translateY(${(-3 * ease).toFixed(1)}px) scale(${(1 + 0.13 * ease).toFixed(3)})`;
      });
      triggerImpact();
      await animatePlaybackRaf(160, token, t => {
        const ease = 1 - t;
        el.style.transform = `translateY(${(-3 * ease).toFixed(1)}px) scale(${(1 + 0.13 * ease).toFixed(3)})`;
      });
      clearMoveTrail();
      return;
    }

    showCastRing(cue.actorId, cue.aura);
    await animatePlaybackRaf(140, token, t => {
      const ease = Math.sin(t * Math.PI * 0.5);
      el.style.transform = `translateY(${(-5 * ease).toFixed(1)}px) scale(${(1 + 0.1 * ease).toFixed(3)})`;
    });
    triggerImpact();
    await animatePlaybackRaf(150, token, t => {
      const ease = 1 - t;
      el.style.transform = `translateY(${(-5 * ease).toFixed(1)}px) scale(${(1 + 0.1 * ease).toFixed(3)})`;
    });
    clearMoveTrail();
  } finally {
    el.classList.remove('manual-anim', 'cast-glow', 'cast-arcane', 'cast-heal');
    el.style.transform = '';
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

      for (const movement of op.movements ?? []) {
        await playMovement(movement, token);
      }
      await playActorActionAnimation(op, token, () => {
        if (op.snapshot) {
          let snapshot = op.snapshot;
          if (runtime.pendingAutoControlCount > 0 && ui.battle?.battleId === snapshot.battleId) {
            snapshot = { ...snapshot, aiControlledPlayerUnitIds: ui.battle.aiControlledPlayerUnitIds };
          } else if (runtime.pendingFinalBattle && runtime.pendingFinalBattle.battleId === snapshot.battleId
            && (runtime.pendingFinalBattle.revision ?? 0) >= (snapshot.revision ?? 0)) {
            snapshot = { ...snapshot, aiControlledPlayerUnitIds: runtime.pendingFinalBattle.aiControlledPlayerUnitIds };
          }
          hooks.applyBattle(snapshot);
          hooks.renderBattle();
        }
        playOperationFeedback(op);
      });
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
    ui.playing = false;
    if (runtime.pendingFinalBattle) {
      const finalBattle = runtime.pendingFinalBattle;
      runtime.pendingFinalBattle = null;
      hooks.applyBattle(finalBattle);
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
  ui.playing = false;
  if (runtime.pendingFinalBattle) {
    const finalBattle = runtime.pendingFinalBattle;
    runtime.pendingFinalBattle = null;
    hooks.applyBattle(finalBattle);
  }
  if (!ui.ai.active) {
    finishAiPillIfIdle();
  }
  hooks.renderBattle();
}
