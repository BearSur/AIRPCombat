import { icon } from '../icons.js';
import {
  $,
  PILL_COMPACT_LINGER_MS,
  PILL_FADE_OUT_MS,
  PILL_TITLE_THROTTLE_MS,
  currentUnit,
  findUnit,
  hooks,
  runtime,
  saveAiPillOpen,
  ui,
} from '../state.js';

let aiElapsedTimer = null;
let aiTypewriterRaf = null;
let pillTitleTimer = null;
let pillDismissTimer = null;
let pillFadeTimer = null;

export function clearPillDismissTimers() {
  clearTimeout(pillDismissTimer);
  clearTimeout(pillFadeTimer);
  pillDismissTimer = null;
  pillFadeTimer = null;
  ui.ai.fading = false;
}

export function stopAiClock() {
  clearInterval(aiElapsedTimer);
  aiElapsedTimer = null;
}

export function stopAiTypewriter() {
  if (aiTypewriterRaf !== null) {
    cancelAnimationFrame(aiTypewriterRaf);
    aiTypewriterRaf = null;
  }
}

export function resetAiHistory() {
  stopAiClock();
  stopAiTypewriter();
  clearPillDismissTimers();
  clearTimeout(pillTitleTimer);
  pillTitleTimer = null;
  ui.ai.active = false;
  ui.ai.settled = false;
  ui.ai.fading = false;
  ui.ai.lastError = '';
  ui.ai.runs = [];
  ui.ai.currentRunId = null;
  ui.ai.pinnedToBottom = true;
  ui.ai.compactTitle = '';
  ui.ai.compactKind = '';
  ui.ai.pendingTitle = null;
  const timeline = $('#ai-pill-wrap [data-pill-timeline]');
  if (timeline) timeline.replaceChildren();
  renderAiPill();
}

export function currentAiRun() {
  if (ui.ai.currentRunId !== null) {
    const found = ui.ai.runs.find(run => run.id === ui.ai.currentRunId);
    if (found) return found;
  }
  return ui.ai.runs.at(-1) ?? null;
}

export function ensureAiRun(scope = 'battle', label = '', actorId = null) {
  let run = currentAiRun();
  if (run && ui.ai.active) return run;
  const id = ++ui.ai.nextRunSeq;
  const round = ui.battle?.round;
  const actor = actorId ? findUnit(actorId) : currentUnit();
  const autoTitle = scope === 'setup'
    ? '构建战场'
    : round > 0 && actor
      ? `第 ${round} 轮 · ${actor.name}`
      : round > 0
        ? `第 ${round} 轮`
        : label || '战斗结算';
  run = {
    id,
    scope,
    label: label || autoTitle,
    meta: scope === 'setup' ? '开局准备' : (round > 0 ? `第 ${round} 轮` : '结算'),
    startedAt: performance.now(),
    elapsedSec: 0,
    error: '',
    entries: [],
  };
  ui.ai.runs = [run];
  ui.ai.currentRunId = id;
  const timeline = $('#ai-pill-wrap [data-pill-timeline]');
  if (timeline) timeline.replaceChildren();
  return run;
}

export function findAiToolEntry(toolCallId) {
  for (let i = ui.ai.runs.length - 1; i >= 0; i--) {
    const entry = ui.ai.runs[i].entries.find(candidate => candidate.kind === 'tool' && candidate.toolCallId === toolCallId);
    if (entry) return entry;
  }
  return null;
}

export function flushAiTypewriter(run = currentAiRun()) {
  if (!run) return;
  let changed = false;
  for (const entry of run.entries) {
    if ((entry.kind === 'think' || entry.kind === 'text') && entry.shownLen < entry.text.length) {
      entry.shownLen = entry.text.length;
      changed = true;
    }
  }
  if (changed) syncAiTimelineDom();
}

export function scheduleAiTypewriter() {
  if (aiTypewriterRaf !== null) return;
  aiTypewriterRaf = requestAnimationFrame(() => {
    aiTypewriterRaf = null;
    let hasMore = false;
    let progressed = false;
    for (const run of ui.ai.runs) {
      for (const entry of run.entries) {
        if (entry.kind !== 'think' && entry.kind !== 'text') continue;
        const remaining = entry.text.length - entry.shownLen;
        if (remaining <= 0) continue;
        const step = remaining > 240 ? Math.ceil(remaining / 10)
          : remaining > 80 ? Math.ceil(remaining / 14)
          : remaining > 24 ? 4
          : 2;
        entry.shownLen = Math.min(entry.text.length, entry.shownLen + step);
        progressed = true;
        if (entry.shownLen < entry.text.length) hasMore = true;
      }
    }
    if (progressed) syncAiTimelineDom();
    if (hasMore) scheduleAiTypewriter();
  });
}

export function startAiClock() {
  if (aiElapsedTimer) return;
  if (!ui.ai.startedAt) ui.ai.startedAt = performance.now();
  aiElapsedTimer = setInterval(() => {
    if (!ui.ai.active && !ui.playing && !ui.battle?.busy) {
      stopAiClock();
      return;
    }
    ui.ai.elapsedSec = (performance.now() - ui.ai.startedAt) / 1000;
    const run = currentAiRun();
    if (run) run.elapsedSec = ui.ai.elapsedSec;
    const el = $('#ai-pill-wrap .elapsed');
    if (el) el.textContent = `${ui.ai.elapsedSec.toFixed(1)}s`;
    const runTimeEl = run ? $(`#ai-pill-wrap [data-run-id="${run.id}"] .run-time`) : null;
    if (runTimeEl && run) runTimeEl.textContent = `${run.elapsedSec.toFixed(1)}s`;
  }, 100);
}

export function setCompactPillTitle(title, kind = '', immediate = false) {
  const now = performance.now();
  const elapsed = now - ui.ai.lastTitleAt;
  if (immediate || !ui.ai.compactTitle || elapsed >= PILL_TITLE_THROTTLE_MS) {
    clearTimeout(pillTitleTimer);
    pillTitleTimer = null;
    ui.ai.compactTitle = title;
    ui.ai.compactKind = kind;
    ui.ai.lastTitleAt = now;
    ui.ai.pendingTitle = null;
    renderAiPill();
    return;
  }
  ui.ai.pendingTitle = { title, kind };
  if (!pillTitleTimer) {
    pillTitleTimer = setTimeout(() => {
      pillTitleTimer = null;
      if (ui.ai.pendingTitle) {
        const next = ui.ai.pendingTitle;
        ui.ai.pendingTitle = null;
        setCompactPillTitle(next.title, next.kind, true);
      }
    }, PILL_TITLE_THROTTLE_MS - elapsed);
  }
}

function pillTagForTool(toolName) {
  if (toolName === 'roll_dice') return { tag: '掷骰', cls: 'dice' };
  if (toolName === 'execute_operations') return { tag: '操作', cls: 'exec' };
  if (toolName === 'speak') return { tag: '发言', cls: 'speak' };
  if (toolName === 'issue_command') return { tag: '指令', cls: 'cmd' };
  if (toolName === 'preview_move_path') return { tag: '寻路', cls: 'tool' };
  return { tag: '查询', cls: 'tool' };
}

export function dismissAiPill() {
  clearPillDismissTimers();
  clearTimeout(pillTitleTimer);
  pillTitleTimer = null;
  ui.ai.settled = false;
  ui.ai.fading = false;
  ui.ai.pendingTitle = null;
  renderAiPill();
}

export function scheduleCompactPillDismiss() {
  clearPillDismissTimers();
  if (!ui.ai.settled || ui.pillOpen || ui.ai.active || ui.playing || runtime.playbackQueue.length > 0) return;
  pillDismissTimer = setTimeout(() => {
    pillDismissTimer = null;
    if (!ui.ai.settled || ui.pillOpen || ui.ai.active || ui.playing || runtime.playbackQueue.length > 0) return;
    ui.ai.fading = true;
    renderAiPill();
    pillFadeTimer = setTimeout(() => {
      pillFadeTimer = null;
      if (!ui.ai.settled || ui.pillOpen || ui.ai.active || ui.playing || runtime.playbackQueue.length > 0) return;
      ui.ai.settled = false;
      ui.ai.fading = false;
      renderAiPill();
    }, PILL_FADE_OUT_MS);
  }, PILL_COMPACT_LINGER_MS);
}

export function finishAiPillIfIdle() {
  if (ui.ai.active || ui.playing || runtime.playbackQueue.length > 0) return;
  stopAiClock();
  clearTimeout(pillTitleTimer);
  pillTitleTimer = null;
  ui.ai.pendingTitle = null;
  const run = currentAiRun();
  if (run) {
    run.elapsedSec = ui.ai.elapsedSec || run.elapsedSec;
    run.error = ui.ai.lastError;
    flushAiTypewriter(run);
  }
  const hasContent = ui.ai.runs.some(candidate => candidate.entries.length > 0);
  if (!hasContent) {
    ui.ai.settled = false;
    renderAiPill();
    return;
  }
  ui.ai.settled = true;
  ui.ai.fading = false;
  ui.ai.compactTitle = ui.ai.lastError ? '✕ 结算中断' : '✓ 结算完成';
  ui.ai.compactKind = ui.ai.lastError ? 'err' : 'idle';
  renderAiPill();
  if (!ui.pillOpen) {
    scheduleCompactPillDismiss();
  }
}

function ensureAiPillShell(wrap) {
  if (wrap.dataset.shellReady === '1') return;
  wrap.dataset.shellReady = '1';
  wrap.innerHTML = `<div class="ai-pill">
      <button type="button" class="ai-pill-main" data-pill-toggle aria-expanded="false">
        <i class="ai-dot" data-pill-dot></i>
        <span class="stage" data-pill-stage></span>
        <span class="elapsed" data-pill-elapsed></span>
        <span class="chev">${icon('chevR')}</span>
      </button>
      <button type="button" class="ai-skip-btn" data-skip-playback hidden>跳过</button>
      <button type="button" class="ai-dismiss-btn" data-pill-dismiss aria-label="收起记录面板" title="收起面板" hidden>✕</button>
    </div>
    <div class="ai-pill-drawer" data-pill-drawer>
      <div class="pill-timeline" data-pill-timeline></div>
      <button type="button" class="ai-scroll-bottom" data-pill-scroll-bottom hidden>↓ 回到底部</button>
    </div>`;

  const drawer = wrap.querySelector('[data-pill-drawer]');
  const jumpBtn = wrap.querySelector('[data-pill-scroll-bottom]');

  drawer.addEventListener('scroll', () => {
    const gap = drawer.scrollHeight - drawer.scrollTop - drawer.clientHeight;
    ui.ai.pinnedToBottom = gap <= 28;
    jumpBtn.hidden = ui.ai.pinnedToBottom;
  }, { passive: true });

  jumpBtn.onclick = () => {
    ui.ai.pinnedToBottom = true;
    jumpBtn.hidden = true;
    drawer.scrollTo({ top: drawer.scrollHeight, behavior: 'smooth' });
  };

  wrap.querySelector('[data-pill-toggle]').onclick = () => {
    const nextOpen = !ui.pillOpen;
    ui.pillOpen = nextOpen;
    saveAiPillOpen(nextOpen);
    clearPillDismissTimers();
    renderAiPill();
    if (nextOpen) {
      ui.ai.pinnedToBottom = true;
      jumpBtn.hidden = true;
      requestAnimationFrame(() => {
        drawer.scrollTop = drawer.scrollHeight;
      });
    } else if (ui.ai.settled && !ui.ai.active && !ui.playing && runtime.playbackQueue.length === 0) {
      scheduleCompactPillDismiss();
    }
  };
  wrap.querySelector('[data-skip-playback]').onclick = () => hooks.skipPlayback();
  wrap.querySelector('[data-pill-dismiss]').onclick = () => {
    ui.pillOpen = false;
    saveAiPillOpen(false);
    dismissAiPill();
  };
}

export function syncAiTimelineDom() {
  const wrap = $('#ai-pill-wrap');
  if (!wrap || wrap.dataset.shellReady !== '1') return;
  const timeline = wrap.querySelector('[data-pill-timeline]');
  const drawer = wrap.querySelector('[data-pill-drawer]');
  const jumpBtn = wrap.querySelector('[data-pill-scroll-bottom]');
  if (!timeline || !drawer) return;

  if (ui.ai.runs.length === 0) {
    if (!timeline.querySelector('.pill-empty')) {
      timeline.innerHTML = '<div class="pill-ev pill-empty"><div class="ev-tx">正在等待模型响应…</div></div>';
    }
    return;
  }
  const emptyNode = timeline.querySelector('.pill-empty');
  if (emptyNode) emptyNode.remove();

  const activeRun = ui.ai.active ? currentAiRun() : null;
  const activeLastEntry = activeRun?.entries.at(-1) ?? null;

  for (const run of ui.ai.runs) {
    let runEl = timeline.querySelector(`[data-run-id="${run.id}"]`);
    if (!runEl) {
      runEl = document.createElement('section');
      runEl.className = 'pill-run';
      runEl.dataset.runId = String(run.id);
      runEl.innerHTML = `<header class="pill-run-h"><span class="run-ttl"></span><span class="run-time"></span></header><div class="pill-run-body"></div>`;
      timeline.appendChild(runEl);
    }
    runEl.classList.toggle('active', activeRun?.id === run.id);
    runEl.querySelector('.run-ttl').textContent = run.label;
    runEl.querySelector('.run-time').textContent = run.elapsedSec > 0 ? `${run.elapsedSec.toFixed(1)}s` : '';

    const bodyEl = runEl.querySelector('.pill-run-body');
    if (run.entries.length === 0 && activeRun?.id === run.id) {
      if (!bodyEl.querySelector('.pill-wait')) {
        bodyEl.innerHTML = '<div class="pill-ev pill-wait"><div class="ev-tx">正在思考与推演…</div></div>';
      }
      continue;
    }
    const waitNode = bodyEl.querySelector('.pill-wait');
    if (waitNode) waitNode.remove();

    for (const entry of run.entries) {
      let entryEl = bodyEl.querySelector(`[data-entry-id="${entry.id}"]`);
      if (entry.kind === 'think') {
        const isSpoiler = entry.scope === 'decision_ai'
          && ui.decisionAi?.spoilerFree
          && !ui.decisionAi.revealedThinkIds.has(entry.id);
        if (!entryEl) {
          entryEl = document.createElement('div');
          entryEl.className = 'pill-think-block';
          entryEl.dataset.entryId = entry.id;
          entryEl.innerHTML = `<div class="think-head"><span class="ai-tag think">思考</span><button type="button" class="peek-btn" data-pill-peek hidden>偷看</button></div><div class="think-body"><span class="think-text"></span><span class="ai-caret" hidden></span></div>`;
          bodyEl.appendChild(entryEl);
        }
        const tagEl = entryEl.querySelector('.think-head .ai-tag');
        if (tagEl) tagEl.textContent = entry.scope === 'decision_ai' ? (entry.agentName ? `${entry.agentName} · 思考` : '决策思考') : '思考';
        const peekBtn = entryEl.querySelector('[data-pill-peek]');
        if (peekBtn) {
          peekBtn.hidden = !isSpoiler;
          peekBtn.onclick = () => {
            ui.decisionAi.revealedThinkIds.add(entry.id);
            syncAiTimelineDom();
            hooks.renderDecisionAiOverlays?.();
          };
        }
        const textNode = entryEl.querySelector('.think-text');
        const nextText = isSpoiler ? '敌方内心推演已隐藏（防剧透）' : entry.text.slice(0, entry.shownLen);
        if (textNode.textContent !== nextText) textNode.textContent = nextText;
        entryEl.classList.toggle('is-spoiler', isSpoiler);
        const streaming = !isSpoiler && (activeLastEntry?.id === entry.id || entry.shownLen < entry.text.length);
        entryEl.classList.toggle('streaming', streaming);
        entryEl.querySelector('.ai-caret').hidden = !streaming;
      } else if (entry.kind === 'text') {
        if (!entryEl) {
          entryEl = document.createElement('div');
          entryEl.className = 'pill-ev pill-reply';
          entryEl.dataset.entryId = entry.id;
          entryEl.innerHTML = `<span class="ai-tag text">回复</span><div class="ev-tx"><span class="reply-text"></span><span class="ai-caret" hidden></span></div>`;
          bodyEl.appendChild(entryEl);
        }
        const textNode = entryEl.querySelector('.reply-text');
        const nextText = entry.text.slice(0, entry.shownLen);
        if (textNode.textContent !== nextText) textNode.textContent = nextText;
        const streaming = activeLastEntry?.id === entry.id || entry.shownLen < entry.text.length;
        entryEl.querySelector('.ai-caret').hidden = !streaming;
      } else if (entry.kind === 'tool') {
        const { tag, cls } = pillTagForTool(entry.toolName);
        const isErr = entry.status === 'err';
        const isCur = entry.status === 'plan' || entry.status === 'running' || entry.status === 'playing';
        const stateText = entry.status === 'plan' ? '拟定中…'
          : entry.status === 'running' ? '执行中…'
          : entry.status === 'playing' ? '⚔ 演出中'
          : entry.status === 'err' ? '✕ 回滚'
          : '✓';
        const stateCls = entry.status === 'done' ? 'ok' : isErr ? 'err' : entry.status === 'playing' ? 'play' : '';
        if (!entryEl) {
          entryEl = document.createElement('div');
          entryEl.className = 'pill-ev';
          entryEl.dataset.entryId = entry.id;
          entryEl.innerHTML = `<span class="ai-tag"></span><div class="ev-tx"><b></b><div class="ev-sub" hidden></div></div><span class="ev-st"></span>`;
          bodyEl.appendChild(entryEl);
        }
        entryEl.className = `pill-ev${isCur ? ' cur' : ''}${isErr ? ' err' : ''}`;
        const tagEl = entryEl.querySelector('.ai-tag');
        tagEl.className = `ai-tag ${isErr ? 'err' : cls}`;
        tagEl.textContent = tag;
        entryEl.querySelector('.ev-tx b').textContent = entry.label;
        const subEl = entryEl.querySelector('.ev-sub');
        subEl.hidden = !entry.summary;
        if (entry.summary) subEl.textContent = entry.summary;
        const stEl = entryEl.querySelector('.ev-st');
        stEl.className = `ev-st ${stateCls}`;
        stEl.textContent = stateText;
      }
    }
  }

  if (ui.pillOpen && ui.ai.pinnedToBottom) {
    drawer.scrollTop = drawer.scrollHeight;
    if (jumpBtn) jumpBtn.hidden = true;
  } else if (ui.pillOpen && jumpBtn) {
    const gap = drawer.scrollHeight - drawer.scrollTop - drawer.clientHeight;
    jumpBtn.hidden = gap <= 28;
  }
}

export function renderAiPill() {
  const wrap = $('#ai-pill-wrap');
  if (!wrap) return;
  const isLive = ui.ai.active || ui.playing || Boolean(ui.battle?.busy);
  const visible = isLive || ui.ai.settled;
  wrap.hidden = !visible;
  if (!visible) {
    wrap.classList.remove('fading', 'idle-dock');
    return;
  }

  ensureAiPillShell(wrap);
  wrap.classList.toggle('open', ui.pillOpen);
  wrap.classList.toggle('fading', ui.ai.fading);
  wrap.classList.toggle('quiet', Boolean(ui.decisionAi?.activeThinking?.active && !ui.pillOpen));
  wrap.classList.remove('idle-dock');

  const titleText = ui.ai.compactTitle || (ui.ai.scope === 'setup' ? '正在构建战场…' : 'AI 正在结算…');
  const dotKind = ui.ai.compactKind || '';

  const toggleBtn = wrap.querySelector('[data-pill-toggle]');
  toggleBtn.setAttribute('aria-expanded', String(ui.pillOpen));
  toggleBtn.title = ui.pillOpen ? '点击折叠思考条（结算后自动隐藏）' : '点击展开查看本次 AI 完整思考与操作';
  wrap.querySelector('[data-pill-dot]').className = `ai-dot ${dotKind}`;
  wrap.querySelector('[data-pill-stage]').textContent = titleText;
  const elapsedEl = wrap.querySelector('[data-pill-elapsed]');
  elapsedEl.textContent = isLive || ui.ai.elapsedSec > 0 ? `${ui.ai.elapsedSec.toFixed(1)}s` : '';
  elapsedEl.hidden = false;
  wrap.querySelector('[data-skip-playback]').hidden = !ui.playing;
  wrap.querySelector('[data-pill-dismiss]').hidden = !ui.pillOpen && !ui.ai.settled;

  syncAiTimelineDom();
}
