import { escapeRegExp, html } from '../icons.js';
import {
  $,
  currentUnit,
  findUnit,
  hooks,
  isFriendly,
  resource,
  ui,
  unitRelation,
} from '../state.js';

export const CURRENT_NODE_ID = '__current__';

const ALLY_NAME_CLASSES = ['rt-ally-erin', 'rt-ally-reyn', 'rt-ally-sera', 'rt-ally'];
const SHARD_SHAPES = [
  'polygon(50% 0%, 100% 62%, 34% 100%, 0% 38%)',
  'polygon(18% 0%, 100% 24%, 72% 100%, 0% 70%)',
  'polygon(50% 0%, 92% 45%, 54% 100%, 8% 58%)',
  'polygon(0% 18%, 84% 0%, 100% 76%, 24% 100%)',
  'polygon(50% 0%, 100% 100%, 12% 82%)',
  'polygon(8% 0%, 100% 42%, 44% 100%)',
];

let trackScrollRaf = 0;
let renderedSignature = '';
let skipActiveShatter = null;
let toastTimer = null;

export function showSlToast(text) {
  const el = $('#sl-toast');
  if (!el || !text) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

export function formatRollbackToast(target) {
  if (!target) return '已回溯';
  const roundPart = Number.isInteger(target.round) && target.round > 0 ? `第 ${target.round} 轮 · ` : '';
  return `已回溯 · ${roundPart}${target.title || '指定时刻'}`;
}

export function isSameBattleRollback(prevBattle, nextBattle) {
  if (!prevBattle || !nextBattle) return false;
  if (prevBattle.battleId !== nextBattle.battleId) return false;
  return (nextBattle.rollbackSeq ?? 0) !== (prevBattle.rollbackSeq ?? 0);
}

export function resetTransientPlaybackState(rt, state, { clearTrail, resetAsk, dismissPill } = {}) {
  rt.playbackToken += 1;
  rt.playbackQueue = [];
  rt.pendingFinalBattle = null;
  rt.pendingQuestion = null;
  clearTrail?.();
  rt.animatingUnitIds.clear();
  rt.animatedPoses.clear();
  state.playing = false;
  state.settleOpen = false;
  resetAsk?.();
  dismissPill?.();
}

export function resolveQuickUndoTarget(battle) {
  const checkpoints = Array.isArray(battle?.checkpoints) ? battle.checkpoints : [];
  if (!checkpoints.length) return null;
  if (checkpoints.length === 1 && !battle.busy && battle.phase !== 'finished' && !battle.error) {
    return null;
  }
  return checkpoints[checkpoints.length - 1];
}

function buildCurrentLiveEntry(battle) {
  const now = currentUnit(battle);
  const actorName = now?.name ?? battle.title ?? '当前';
  const lastNarrationRaw = battle.narrations?.[battle.narrations.length - 1];
  const narration = typeof lastNarrationRaw === 'string'
    ? lastNarrationRaw
    : (lastNarrationRaw?.text ?? '当前战场状态');
  const units = (battle.units ?? []).map(unit => {
    const hp = resource(unit, 'HP');
    return {
      id: unit.id,
      name: unit.name,
      teamId: unit.teamId ?? '',
      hp: hp.current,
      maxHp: hp.max,
    };
  });
  const hasHazardSurface = Boolean(battle.checkpoints?.[battle.checkpoints.length - 1]?.hasHazardSurface);
  return {
    id: CURRENT_NODE_ID,
    seq: (battle.checkpoints?.length ?? 0),
    round: battle.round ?? 1,
    actorId: now?.id ?? null,
    actorName,
    title: '此刻',
    actionLabel: `${actorName} · 此刻`,
    narration,
    isAnchor: false,
    pinned: false,
    hasHazardSurface,
    units,
    isCurrent: true,
  };
}

export function buildTimelineEntries(battle, { filterPinned = false } = {}) {
  const checkpoints = Array.isArray(battle?.checkpoints) ? battle.checkpoints : [];
  if (!checkpoints.length) return [];
  const all = checkpoints.map(cp => ({ ...cp, isCurrent: false }));
  all.push(buildCurrentLiveEntry(battle));
  return all.filter(entry => !filterPinned || entry.isAnchor || entry.pinned || entry.isCurrent);
}

function actorNameClass(actorId, battle = ui.battle) {
  if (!actorId || !battle) return 'rt-ally';
  const unit = findUnit(actorId, battle);
  if (!unit) return 'rt-ally';
  if (unitRelation(unit, battle) === 'foe') return 'rt-foe';
  const friendlyIds = (battle.units ?? []).filter(u => isFriendly(u, battle)).map(u => u.id);
  const idx = friendlyIds.indexOf(actorId);
  return idx >= 0 ? ALLY_NAME_CLASSES[idx % ALLY_NAME_CLASSES.length] : 'rt-ally';
}

function renderRichText(rawText, battle = ui.battle) {
  let out = html(rawText ?? '');
  if (!out) return '';
  out = out.replace(/【([^】]+)】/g, '<span class="rt-skill">【$1】</span>');
  out = out.replace(/「([^」]+)」/g, '<span class="rt-skill">「$1」</span>');
  out = out.replace(/\(\s*\d+\s*,\s*\d+\s*\)/g, '<span class="rt-coord">$&</span>');
  out = out.replace(/(\d+\s*点[\u4e00-\u9fa5A-Za-z]{0,4}伤害|\d+\s*HP)/g, '<span class="rt-dmg">$1</span>');
  out = out.replace(/(灼烧|燃烧|火焰|火球)/g, '<span class="rt-fire">$1</span>');
  out = out.replace(/(阵亡|倒地|倒下|暴击)/g, '<span class="rt-dmg">$1</span>');
  const units = battle?.units ?? [];
  if (units.length) {
    const sorted = [...units].sort((a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0));
    for (const unit of sorted) {
      if (!unit.name) continue;
      const cls = actorNameClass(unit.id, battle);
      const escapedName = html(unit.name);
      const pattern = new RegExp(`(?<!["'>])${escapeRegExp(escapedName)}`, 'g');
      out = out.replace(pattern, `<span class="${cls}">${escapedName}</span>`);
    }
  }
  return out;
}

function diffInlineHtml(targetEntry, battle = ui.battle) {
  const targetUnits = Array.isArray(targetEntry?.units) ? targetEntry.units : [];
  if (!targetUnits.length) return '';
  const liveById = new Map((battle?.units ?? []).map(u => [u.id, resource(u, 'HP')]));
  return targetUnits.map((u, idx) => {
    const liveHp = liveById.get(u.id)?.current ?? u.hp;
    const diff = u.hp - liveHp;
    let hpHtml = `<span class="muted">${u.hp}/${u.maxHp}</span>`;
    if (diff > 0) hpHtml = `<span>${u.hp}/${u.maxHp}</span> <span class="delta-up">+${diff}</span>`;
    else if (diff < 0) hpHtml = `<span>${u.hp}/${u.maxHp}</span> <span class="delta-down">${diff}</span>`;
    const sep = idx > 0 ? '<span class="sl-diff-sep">·</span>' : '';
    const cls = actorNameClass(u.id, battle);
    return `${sep}<span class="sl-diff-item"><span class="${cls}">${html(u.name)}</span>${hpHtml}</span>`;
  }).join('');
}

function animateTrackScroll(track, targetLeft, duration = 440) {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trackScrollRaf);
  const maxScroll = Math.max(0, (track.scrollWidth ?? 0) - (track.clientWidth ?? 0));
  const to = Math.max(0, Math.min(maxScroll, targetLeft));
  const from = track.scrollLeft ?? 0;
  if (Math.abs(to - from) < 1 || typeof requestAnimationFrame !== 'function') {
    track.scrollLeft = to;
    return;
  }
  const start = performance.now();
  const easeOutQuart = t => 1 - Math.pow(1 - t, 4);
  function step(now) {
    const p = Math.min(1, (now - start) / duration);
    track.scrollLeft = from + (to - from) * easeOutQuart(p);
    if (p < 1) trackScrollRaf = requestAnimationFrame(step);
  }
  trackScrollRaf = requestAnimationFrame(step);
}

function syncBackdropState(active) {
  const view = $('#view');
  if (view) view.classList.toggle('sl-blurred', active);
  const hud = $('#hud');
  if (hud) hud.classList.toggle('hud-dim-a', active);
}

function syncFocus(instant = false) {
  const el = $('#sl-timeline');
  const track = $('#sl-a-track');
  const inner = el?.querySelector('.sl-a-track-inner');
  const cursor = el?.querySelector('.sl-a-cursor');
  if (!track || !inner || !cursor) return;

  const selectedId = ui.timeline.selectedId;
  const hasSel = selectedId !== null;
  inner.classList.toggle('has-selection', hasSel);
  for (const node of inner.querySelectorAll('[data-cp-id]')) {
    node.classList.toggle('selected', node.dataset.cpId === selectedId);
  }

  const selNode = hasSel
    ? [...inner.querySelectorAll('[data-cp-id]')].find(n => n.dataset.cpId === selectedId) ?? null
    : null;
  if (selNode) {
    const centerX = (selNode.offsetLeft ?? 0) + (selNode.offsetWidth ?? 0) / 2;
    const wasVisible = cursor.classList.contains('visible');
    if (instant || !wasVisible) {
      cursor.style.transition = 'none';
      cursor.style.transform = `translate3d(${centerX}px, 0, 0)`;
      void cursor.offsetWidth;
      cursor.style.transition = '';
      cursor.classList.add('visible');
    } else {
      cursor.style.transform = `translate3d(${centerX}px, 0, 0)`;
      cursor.classList.add('visible');
    }
    const targetLeft = centerX - (track.clientWidth ?? 0) / 2;
    if (instant) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trackScrollRaf);
      track.scrollLeft = Math.max(0, targetLeft);
    } else {
      animateTrackScroll(track, targetLeft, 480);
    }
  } else {
    cursor.classList.remove('visible');
  }
}

function updateDetail(entries) {
  const el = $('#sl-timeline');
  const wrap = el?.querySelector('.sl-a-detail-wrap');
  const detailHost = el?.querySelector('.sl-a-detail-clip');
  if (!wrap || !detailHost) return;

  const selectedId = ui.timeline.selectedId;
  const sel = selectedId === null ? null : entries.find(entry => entry.id === selectedId) ?? null;

  if (!sel) {
    wrap.classList.remove('open');
    return;
  }

  const wasOpen = wrap.classList.contains('open');
  const showPin = !sel.isAnchor && !sel.isCurrent;
  const showCommit = !sel.isCurrent;
  detailHost.innerHTML = `<div class="sl-a-detail${wasOpen ? ' swap' : ''}">
    <div class="sl-a-detail-grid">
      <div class="sl-a-detail-l">
        <div class="sl-a-detail-head">
          <strong>第 ${html(sel.round)} 轮 · ${renderRichText(sel.actionLabel)}</strong>
          ${sel.hasHazardSurface ? '<span class="sl-a-env"><span class="rt-fire">🔥 危险地表</span></span>' : ''}
        </div>
        <div class="sl-a-detail-quote">${renderRichText(sel.narration || '战斗推进中…')}</div>
        <div class="sl-unit-diffs">${diffInlineHtml(sel)}</div>
      </div>
      <div class="sl-a-actions">
        ${showPin ? `<button type="button" class="sl-a-link-btn${sel.pinned ? ' pinned' : ''}" data-pin="${html(sel.id)}" title="${sel.pinned ? '取消钉住' : '钉住'}" aria-label="${sel.pinned ? '取消钉住' : '钉住'}">${sel.pinned ? '★' : '☆'}</button>` : ''}
        ${showCommit ? `<button type="button" class="sl-a-commit-btn" data-confirm="${html(sel.id)}"${ui.timeline.committing ? ' disabled' : ''}>回溯</button>` : ''}
      </div>
    </div>
  </div>`;

  const pinBtn = detailHost.querySelector('[data-pin]');
  if (pinBtn) {
    pinBtn.onclick = () => {
      void hooks.toggleCheckpointPin(pinBtn.dataset.pin);
    };
  }
  const confirmBtn = detailHost.querySelector('[data-confirm]');
  if (confirmBtn) {
    confirmBtn.onclick = event => {
      event.stopPropagation();
      void commitTimelineRollback(confirmBtn.dataset.confirm);
    };
  }

  if (!wasOpen) {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => wrap.classList.add('open'));
    } else {
      wrap.classList.add('open');
    }
  }
}

function spawnNodeShards(inner, nodeEl) {
  const cx = (nodeEl.offsetLeft ?? 0) + (nodeEl.offsetWidth ?? 0) / 2;
  const tones = ['gold', 'gold', 'bone', 'dark'];
  const count = 13;
  for (let i = 0; i < count; i += 1) {
    const isDiamond = i < 7;
    const shard = document.createElement('div');
    shard.className = `sl-a-shard ${tones[i % tones.length]}`;
    const size = isDiamond ? 5 + Math.random() * 8 : 6 + Math.random() * 9;
    const ox = isDiamond ? (Math.random() - 0.5) * 14 : (Math.random() - 0.5) * 76;
    const oy = isDiamond ? 8.5 + (Math.random() - 0.5) * 12 : 46 + Math.random() * 44;
    const angle = (Math.random() - 0.5) * Math.PI * 1.45;
    const dist = 28 + Math.random() * 68;
    const dx = Math.cos(angle) * dist + 14;
    const dy = Math.sin(angle) * dist - 14;
    const fall = 26 + Math.random() * 38;
    const r0 = `${Math.round(Math.random() * 180)}deg`;
    const dr = `${Math.round((Math.random() > 0.5 ? 1 : -1) * (95 + Math.random() * 185))}deg`;
    const dur = `${Math.round(1720 + Math.random() * 680)}ms`;
    shard.style.left = `${cx + ox}px`;
    shard.style.top = `${oy}px`;
    shard.style.width = `${size}px`;
    shard.style.height = `${size * (0.65 + Math.random() * 0.7)}px`;
    shard.style.clipPath = SHARD_SHAPES[i % SHARD_SHAPES.length];
    shard.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    shard.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    shard.style.setProperty('--fall', `${fall.toFixed(1)}px`);
    shard.style.setProperty('--r0', r0);
    shard.style.setProperty('--dr', dr);
    shard.style.setProperty('--dur', dur);
    inner.appendChild(shard);
  }
}

export async function commitTimelineRollback(checkpointId) {
  if (!checkpointId || checkpointId === CURRENT_NODE_ID) {
    closeTimeline();
    return false;
  }
  if (ui.timeline.shattering || ui.timeline.committing) return false;
  const target = (ui.battle?.checkpoints ?? []).find(cp => cp.id === checkpointId);
  if (!target) return false;

  const el = $('#sl-timeline');
  const track = $('#sl-a-track');
  const inner = el?.querySelector('.sl-a-track-inner');
  const allNodes = inner ? [...inner.querySelectorAll('[data-cp-id]')] : [];
  const targetIdx = allNodes.findIndex(node => node.dataset.cpId === checkpointId);
  const targetNode = targetIdx >= 0 ? allNodes[targetIdx] : null;
  const shatterStartIdx = target.isAnchor ? targetIdx + 1 : targetIdx;
  const futureNodes = targetIdx >= 0 ? allNodes.slice(shatterStartIdx) : [];

  const visibleRight = track ? (track.scrollLeft ?? 0) + (track.clientWidth ?? 0) + 24 : 0;
  const visibleFutureNodes = [];
  for (const nodeEl of futureNodes) {
    if ((nodeEl.offsetLeft ?? 0) < visibleRight) {
      visibleFutureNodes.push(nodeEl);
    } else {
      nodeEl.style.visibility = 'hidden';
    }
  }

  // 无可见未来节点或无完整 DOM（如单测/快捷撤回）时直接执行回档。
  if (!ui.timeline.open || !el || !track || !inner || !targetNode || !visibleFutureNodes.length || !track.clientWidth) {
    ui.timeline.committing = true;
    try {
      const ok = await hooks.rollbackToCheckpoint(checkpointId, { target });
      if (ok) {
        ui.timeline.open = false;
        ui.timeline.selectedId = null;
        renderTimeline();
      }
      return ok;
    } finally {
      ui.timeline.committing = false;
    }
  }

  ui.timeline.shattering = true;
  ui.timeline.committing = true;
  el.classList.add('is-shattering');

  const requestPromise = hooks.rollbackToCheckpoint(checkpointId, { target, deferClose: true });

  const timers = [];
  const schedule = (fn, ms) => {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  };

  let animDone = false;
  let resolveAnim = () => {};
  const animPromise = new Promise(resolve => {
    resolveAnim = resolve;
  });

  const finishAnim = () => {
    if (animDone) return;
    animDone = true;
    for (const id of timers) clearTimeout(id);
    timers.length = 0;
    skipActiveShatter = null;
    resolveAnim();
  };

  schedule(() => { skipActiveShatter = finishAnim; }, 120);

  const centerX = (targetNode.offsetLeft ?? 0) + (targetNode.offsetWidth ?? 0) / 2;
  const shock = document.createElement('div');
  shock.className = 'sl-a-shock';
  shock.style.left = `${centerX}px`;
  inner.appendChild(shock);

  const prevNode = !target.isAnchor && targetIdx > 0 ? allNodes[targetIdx - 1] : null;
  const cutX = prevNode
    ? (prevNode.offsetLeft ?? 0) + (prevNode.offsetWidth ?? 0) / 2 + 16
    : (target.isAnchor ? centerX + 16 : Math.max(0, centerX - 16));
  const railCut = document.createElement('div');
  railCut.className = 'sl-a-rail-cut';
  railCut.style.left = `${cutX}px`;
  inner.appendChild(railCut);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => railCut.classList.add('active'));
  } else {
    railCut.classList.add('active');
  }

  const wrap = el.querySelector('.sl-a-detail-wrap');
  if (wrap) wrap.classList.remove('open');

  const sepsAfter = [...inner.querySelectorAll('.sl-a-round-sep')]
    .filter(sep => (sep.offsetLeft ?? 0) > cutX);
  for (const sep of sepsAfter) {
    if ((sep.offsetLeft ?? 0) < visibleRight) {
      schedule(() => sep.classList.add('is-shattered'), 35);
    } else {
      sep.style.visibility = 'hidden';
    }
  }

  const stagger = 180;
  visibleFutureNodes.forEach((nodeEl, order) => {
    schedule(() => {
      nodeEl.classList.add('is-shattered');
      spawnNodeShards(inner, nodeEl);
    }, 60 + order * stagger);
  });

  const lastNodeStart = 60 + (visibleFutureNodes.length - 1) * stagger;
  const visualEndMs = lastNodeStart + 1440;
  const lingerMs = 600;
  schedule(finishAnim, visualEndMs + lingerMs);

  const ok = await requestPromise;
  if (!ok) {
    finishAnim();
    el.classList.remove('is-shattering', 'is-exiting');
    ui.timeline.shattering = false;
    ui.timeline.committing = false;
    renderedSignature = '';
    renderTimeline();
    return false;
  }

  await animPromise;
  el.classList.add('is-exiting');
  await new Promise(resolve => setTimeout(resolve, 260));
  el.classList.remove('is-shattering', 'is-exiting');
  ui.timeline.shattering = false;
  ui.timeline.committing = false;
  ui.timeline.open = false;
  ui.timeline.selectedId = null;
  renderedSignature = '';
  renderTimeline();
  hooks.renderBattle();
  showSlToast(formatRollbackToast(target));
  return true;
}

export function openTimeline(state = ui) {
  if (state.timeline.shattering) return false;
  const checkpoints = state.battle?.checkpoints ?? [];
  if (!checkpoints.length) return false;
  state.timeline.open = true;
  state.timeline.selectedId = null;
  if (state === ui) {
    renderTimeline();
    hooks.renderMapTools();
  }
  return true;
}

export function closeTimeline(state = ui) {
  if (state.timeline.shattering) return false;
  if (!state.timeline.open) return false;
  state.timeline.open = false;
  state.timeline.selectedId = null;
  if (state === ui) {
    renderTimeline();
    hooks.renderMapTools();
  }
  return true;
}

export function toggleTimeline(nextOpen = !ui.timeline.open, state = ui) {
  return nextOpen ? openTimeline(state) : closeTimeline(state);
}

export function selectTimelineNode(id, state = ui) {
  if (state.timeline.shattering) return null;
  state.timeline.selectedId = state.timeline.selectedId === id ? null : id;
  if (state === ui) renderTimeline();
  return state.timeline.selectedId;
}

export function setTimelineFilterPinned(filterPinned, state = ui) {
  if (state.timeline.shattering) return;
  state.timeline.filterPinned = Boolean(filterPinned);
  const entries = buildTimelineEntries(state.battle, { filterPinned: state.timeline.filterPinned });
  if (state.timeline.selectedId !== null && !entries.some(e => e.id === state.timeline.selectedId)) {
    state.timeline.selectedId = null;
  }
  if (state === ui) renderTimeline();
}

export function resetTimelineState(state = ui) {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trackScrollRaf);
  skipActiveShatter = null;
  renderedSignature = '';
  state.timeline.open = false;
  state.timeline.selectedId = null;
  state.timeline.filterPinned = false;
  state.timeline.shattering = false;
  state.timeline.committing = false;
  if (state === ui) syncBackdropState(false);
}

export function handleTimelineKeydown(event, state = ui) {
  if (!state.timeline.open) return false;
  if (state.timeline.shattering) {
    if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      skipActiveShatter?.();
    }
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    closeTimeline(state);
    return true;
  }
  const entries = buildTimelineEntries(state.battle, { filterPinned: state.timeline.filterPinned });
  if (!entries.length) return true;

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const curIdx = entries.findIndex(e => e.id === state.timeline.selectedId);
    const nextIdx = curIdx === -1
      ? (event.key === 'ArrowLeft' ? Math.max(0, entries.length - 2) : entries.length - 1)
      : Math.max(0, Math.min(entries.length - 1, curIdx + (event.key === 'ArrowRight' ? 1 : -1)));
    state.timeline.selectedId = entries[nextIdx].id;
    if (state === ui) renderTimeline();
    return true;
  }
  if (event.key === 'Enter' && state.timeline.selectedId && state.timeline.selectedId !== CURRENT_NODE_ID) {
    event.preventDefault();
    if (state === ui) void commitTimelineRollback(state.timeline.selectedId);
    return true;
  }
  return false;
}

export function renderTimeline() {
  const el = $('#sl-timeline');
  if (!el) return;
  const active = Boolean(ui.timeline.open && ui.battle?.checkpoints?.length);
  if (!active && !ui.timeline.shattering) {
    if (ui.timeline.open && !ui.battle?.checkpoints?.length) ui.timeline.open = false;
    el.hidden = true;
    syncBackdropState(false);
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trackScrollRaf);
    renderedSignature = '';
    el.onclick = null;
    el.replaceChildren();
    return;
  }

  el.hidden = false;
  syncBackdropState(true);

  if (ui.timeline.shattering) return;

  const entries = buildTimelineEntries(ui.battle, { filterPinned: ui.timeline.filterPinned });
  if (ui.timeline.selectedId !== null && !entries.some(e => e.id === ui.timeline.selectedId)) {
    ui.timeline.selectedId = null;
  }

  const sig = `${ui.battle.battleId}|${ui.battle.rollbackSeq ?? 0}|${ui.timeline.filterPinned ? 1 : 0}|${entries.map(e => `${e.id}:${e.pinned ? 1 : 0}:${e.round}`).join(',')}`;
  const needRebuild = sig !== renderedSignature || !el.querySelector('.sl-a-stage');

  if (needRebuild) {
    const prevTrack = $('#sl-a-track');
    const savedScroll = prevTrack ? prevTrack.scrollLeft : null;
    renderedSignature = sig;

    let prevRound = null;
    const nodesHtml = entries.map(entry => {
      const isNewRound = entry.round !== prevRound;
      const roundSep = isNewRound && prevRound !== null
        ? '<div class="sl-a-round-sep" aria-hidden="true"></div>'
        : '';
      prevRound = entry.round;

      const cls = [
        'sl-a-node',
        entry.isAnchor ? 'is-anchor' : '',
        entry.pinned ? 'is-pinned' : '',
        entry.isCurrent ? 'is-current' : '',
      ].filter(Boolean).join(' ');

      const flagHtml = entry.pinned && !entry.isAnchor && !entry.isCurrent
        ? '<span class="sl-a-flag pin" aria-label="已钉住">★</span>'
        : '';

      const nameCls = actorNameClass(entry.actorId);
      return `${roundSep}<div class="${cls}" data-cp-id="${html(entry.id)}">
        ${isNewRound ? `<div class="sl-a-round-tag">第 ${html(entry.round)} 轮</div>` : ''}
        ${flagHtml}
        <div class="sl-a-dot"></div>
        <div class="sl-a-stem"></div>
        <div class="sl-a-actor ${nameCls}">${html(entry.actorName)}</div>
        <div class="sl-a-label">${renderRichText(entry.title)}</div>
      </div>`;
    }).join('');

    el.innerHTML = `<div class="sl-a-stage" role="dialog" aria-modal="true" aria-label="时溯时间轴">
      <div class="sl-a-head">
        <div class="sl-a-title-wrap">
          <div class="sl-a-title">时溯</div>
        </div>
        <div class="sl-a-head-r">
          <div class="sl-text-tabs">
            <button type="button" class="${!ui.timeline.filterPinned ? 'on' : ''}" data-filter="all">全部</button>
            <button type="button" class="${ui.timeline.filterPinned ? 'on' : ''}" data-filter="pinned" title="仅看钉住" aria-label="仅看钉住">★</button>
          </div>
          <button type="button" class="sl-ghost-close" data-close aria-label="关闭">✕</button>
        </div>
      </div>

      <div class="sl-a-track-shell">
        <div class="sl-a-track" id="sl-a-track">
          <div class="sl-a-track-inner">
            <div class="sl-a-cursor" aria-hidden="true">
              <div class="sl-a-cursor-flare"></div>
              <div class="sl-a-cursor-ring"></div>
              <div class="sl-a-cursor-aura"></div>
            </div>
            ${nodesHtml}
          </div>
        </div>
      </div>

      <div class="sl-a-detail-slot">
        <div class="sl-a-detail-wrap"><div class="sl-a-detail-clip"></div></div>
      </div>
    </div>`;

    el.onclick = event => {
      if (ui.timeline.shattering) {
        skipActiveShatter?.();
        return;
      }
      if (event.target === el || event.target.classList?.contains('sl-a-stage')) {
        closeTimeline();
      }
    };
    const closeBtn = el.querySelector('[data-close]');
    if (closeBtn) closeBtn.onclick = () => closeTimeline();
    for (const btn of el.querySelectorAll('[data-filter]')) {
      btn.onclick = () => setTimelineFilterPinned(btn.dataset.filter === 'pinned');
    }
    for (const node of el.querySelectorAll('[data-cp-id]')) {
      node.onclick = () => selectTimelineNode(node.dataset.cpId);
      node.ondblclick = () => {
        if (node.dataset.cpId !== CURRENT_NODE_ID) {
          void commitTimelineRollback(node.dataset.cpId);
        }
      };
    }

    const track = $('#sl-a-track');
    if (track) {
      track.onwheel = event => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
          event.preventDefault();
          if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(trackScrollRaf);
          track.scrollLeft += event.deltaY;
        }
      };
      if (savedScroll !== null) {
        track.scrollLeft = savedScroll;
      } else {
        const focusIdx = Math.max(0, entries.length - 2);
        const focusId = entries[focusIdx]?.id;
        const focusNode = focusId
          ? [...track.querySelectorAll('[data-cp-id]')].find(n => n.dataset.cpId === focusId)
          : null;
        if (focusNode) {
          track.scrollLeft = Math.max(
            0,
            (focusNode.offsetLeft ?? 0) + (focusNode.offsetWidth ?? 0) / 2 - (track.clientWidth ?? 0) / 2,
          );
        }
      }
    }
  }

  syncFocus(needRebuild && ui.timeline.selectedId !== null);
  updateDetail(entries);
}
