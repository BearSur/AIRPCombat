import { BEAR_TIPS } from '../../assets/assistant/bear-tips.js';
import { html } from '../icons.js';
import { notifyHostAssistantHidden } from '../transport.js';
import {
  $,
  alive,
  hooks,
  isPlayer,
  resource,
  saveAssistantHidden,
  saveAssistantPos,
  saveAssistantTipsMuted,
  ui,
  unitRelation,
} from '../state.js';

export const BEAR_SHEET_COLS = 16;
export const BEAR_MOBILE_BREAKPOINT = 680;
export const BEAR_DESKTOP_SIZE = 148;
export const BEAR_MOBILE_SIZE = 88;
export const BEAR_SLEEP_IDLE_MS = 90_000;
export const BEAR_TIP_MIN_MS = 45_000;
export const BEAR_TIP_MAX_MS = 60_000;
export const BEAR_TIP_SHOW_MS = 5_200;

export const BEAR_FRAMES = {
  idle: { start: 0, end: 2, fps: 2, loop: true },
  tip: { start: 3, end: 4, fps: 3, loop: true },
  think: { start: 5, end: 6, fps: 2, loop: true },
  act: { start: 7, end: 8, fps: 4, loop: true },
  notice: { start: 9, end: 10, fps: 3, loop: false },
  happy: { start: 11, end: 12, fps: 3, loop: true },
  sleep: { start: 13, end: 14, fps: 1, loop: true },
  sorry: { start: 15, end: 15, fps: 1, loop: false },
};

const WRITE_TOOL_NAMES = new Set([
  'issue_player_command',
  'issue_god_command',
  'set_unit_control',
  'set_reaction_policy',
]);

const GEAR_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <circle cx="12" cy="12" r="3"/>
  <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33h.01a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v.01a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"/>
</svg>`;

let tipHideTimer = null;
let tipLoopTimer = null;
let moodTimer = null;
let spriteTimer = null;
let sleepCheckTimer = null;
let currentSpriteMood = null;
let currentFrameOffset = 0;
let dragState = null;
let logResizeObserver = null;
let observedLogEl = null;

export function getBearSize(viewportWidth = globalThis.innerWidth || 1280) {
  return viewportWidth <= BEAR_MOBILE_BREAKPOINT ? BEAR_MOBILE_SIZE : BEAR_DESKTOP_SIZE;
}

export function getDefaultBearPos(
  viewportWidth = globalThis.innerWidth || 1280,
  viewportHeight = globalThis.innerHeight || 800,
) {
  const size = getBearSize(viewportWidth);
  const mobile = viewportWidth <= BEAR_MOBILE_BREAKPOINT;
  const seatOverlap = mobile ? 10 : 16;
  const sideInset = mobile ? 2 : 6;
  const logEl = $('#log');
  const rect = typeof logEl?.getBoundingClientRect === 'function' ? logEl.getBoundingClientRect() : null;
  if (rect && rect.width > 0 && rect.height > 0) {
    return clampBearPos(
      rect.right - size - sideInset,
      rect.top - size + seatOverlap,
      viewportWidth,
      viewportHeight,
    );
  }
  const rightMargin = viewportWidth <= 560 ? 8 : 16;
  const logBottom = viewportWidth <= 560
    ? 218
    : viewportWidth <= 680
      ? 224
      : viewportWidth <= 1059
        ? 153
        : viewportWidth <= 1450
          ? 177
          : 16;
  const logHeight = viewportWidth <= 560 ? 102 : 148;
  return clampBearPos(
    viewportWidth - rightMargin - size - sideInset,
    viewportHeight - logBottom - logHeight - size + seatOverlap,
    viewportWidth,
    viewportHeight,
  );
}

export function clampBearPos(
  x,
  y,
  viewportWidth = globalThis.innerWidth || 1280,
  viewportHeight = globalThis.innerHeight || 800,
) {
  const size = getBearSize(viewportWidth);
  const pad = 8;
  return {
    x: Math.max(pad, Math.min(Math.max(pad, viewportWidth - size - pad), Math.round(x))),
    y: Math.max(pad, Math.min(Math.max(pad, viewportHeight - size - pad), Math.round(y))),
  };
}

export function computeFloatPanelGeometry(
  bearPos,
  viewportWidth = globalThis.innerWidth || 1280,
  viewportHeight = globalThis.innerHeight || 800,
) {
  const mobile = viewportWidth <= BEAR_MOBILE_BREAKPOINT;
  const size = getBearSize(viewportWidth);
  const panelW = mobile ? Math.min(340, Math.max(240, viewportWidth - 24)) : 340;
  const panelH = mobile
    ? Math.min(340, Math.max(220, Math.round(viewportHeight * 0.46)))
    : Math.min(380, Math.max(240, viewportHeight - 220));
  const px = Math.max(12, Math.min(Math.max(12, viewportWidth - panelW - 12), bearPos.x));
  const preferTop = bearPos.y - panelH - 8;
  const flippedBelow = preferTop < 12;
  const py = flippedBelow
    ? Math.min(Math.max(12, viewportHeight - panelH - 12), bearPos.y + size + 8)
    : preferTop;
  return { left: Math.round(px), top: Math.round(Math.max(12, py)), width: Math.round(panelW), height: Math.round(panelH), flippedBelow };
}

export function createTipBag(tips = BEAR_TIPS, rng = Math.random) {
  const bag = [...tips].filter(item => typeof item === 'string' && item.trim().length > 0);
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

export function drawNextRandomTip(state = ui.assistant, tips = BEAR_TIPS, rng = Math.random) {
  if (!Array.isArray(tips) || tips.length === 0) return '';
  if (!Array.isArray(state.tipBag) || state.tipBag.length === 0) {
    state.tipBag = createTipBag(tips, rng);
  }
  return state.tipBag.pop() ?? '';
}

function hasCriticalAlly(battle) {
  if (!battle?.units?.length) return false;
  return battle.units.some(unit => {
    if (!isPlayer(unit, battle) || !alive(unit)) return false;
    const hp = resource(unit, 'HP');
    return hp.max > 0 && (hp.current / hp.max) <= 0.3;
  });
}

function isVictoryBattle(battle) {
  if (!battle || battle.phase !== 'finished') return false;
  const playersAlive = (battle.units ?? []).some(u => isPlayer(u, battle) && alive(u));
  return playersAlive;
}

/**
 * 8 组表情严格优先级：
 * act > think > notice > sorry > happy > tip > sleep > idle
 */
export function resolveBearMood(assistant = ui.assistant, battle = ui.battle, now = Date.now()) {
  const busy = Boolean(assistant.streaming || battle?.assistantBusy || assistant.sending);
  if (assistant.activeWriteTool) return 'act';
  if (busy) return 'think';

  const overrideActive = assistant.moodOverride && assistant.moodOverrideUntil > now
    ? assistant.moodOverride
    : null;

  if (battle?.pendingQuestion || overrideActive === 'notice' || hasCriticalAlly(battle)) return 'notice';
  if (overrideActive === 'sorry' || Boolean(assistant.lastError)) return 'sorry';
  if (overrideActive === 'happy' || isVictoryBattle(battle)) return 'happy';
  if (assistant.activeTip && !assistant.open) return 'tip';
  if (assistant.tipsMuted || (now - (assistant.lastInteractAt || now) >= BEAR_SLEEP_IDLE_MS && !assistant.open)) {
    return 'sleep';
  }
  return 'idle';
}

export function triggerBearMood(mood, durationMs = 3000) {
  ui.assistant.moodOverride = mood;
  ui.assistant.moodOverrideUntil = Date.now() + durationMs;
  clearTimeout(moodTimer);
  moodTimer = setTimeout(() => {
    if (ui.assistant.moodOverride === mood && Date.now() >= ui.assistant.moodOverrideUntil) {
      ui.assistant.moodOverride = null;
      ui.assistant.moodOverrideUntil = 0;
      syncBearSpriteMood();
    }
  }, durationMs + 40);
  syncBearSpriteMood();
}

export function touchBearInteraction() {
  ui.assistant.lastInteractAt = Date.now();
  if (ui.assistant.moodOverride === 'sorry') {
    ui.assistant.moodOverride = null;
    ui.assistant.moodOverrideUntil = 0;
  }
}

function applySpriteFrame(spriteEl, frameIndex) {
  if (!spriteEl) return;
  const pct = BEAR_SHEET_COLS > 1 ? (frameIndex / (BEAR_SHEET_COLS - 1)) * 100 : 0;
  spriteEl.style.backgroundPosition = `${pct}% 0%`;
  spriteEl.dataset.frame = String(frameIndex);
}

export function syncBearSpriteMood() {
  const dock = $('#bear-dock');
  const sprite = dock?.querySelector('.bear-sprite');
  const mood = resolveBearMood(ui.assistant, ui.battle);
  if (dock) dock.dataset.mood = mood;
  if (!sprite) return;

  if (mood === currentSpriteMood && spriteTimer) return;
  clearInterval(spriteTimer);
  spriteTimer = null;
  currentSpriteMood = mood;
  currentFrameOffset = 0;

  const spec = BEAR_FRAMES[mood] ?? BEAR_FRAMES.idle;
  const total = Math.max(1, spec.end - spec.start + 1);
  applySpriteFrame(sprite, spec.start);

  if (total <= 1) return;
  const intervalMs = Math.max(120, Math.round(1000 / (spec.fps || 2)));
  spriteTimer = setInterval(() => {
    const el = $('#bear-dock .bear-sprite');
    if (!el || currentSpriteMood !== mood) {
      clearInterval(spriteTimer);
      spriteTimer = null;
      return;
    }
    currentFrameOffset += 1;
    if (currentFrameOffset >= total) {
      if (!spec.loop) {
        currentFrameOffset = total - 1;
        clearInterval(spriteTimer);
        spriteTimer = null;
        return;
      }
      currentFrameOffset = 0;
    }
    applySpriteFrame(el, spec.start + currentFrameOffset);
  }, intervalMs);
}

export function clearBearTip(rerender = true) {
  clearTimeout(tipHideTimer);
  tipHideTimer = null;
  if (ui.assistant.activeTip) {
    ui.assistant.activeTip = '';
    if (rerender) renderBearDock();
  }
}

export function showBearTip(customText) {
  if (ui.assistant.tipsMuted && !customText) return false;
  if (ui.assistant.open || ui.assistant.hidden || !ui.battle?.assistantEnabled) return false;
  const text = customText || drawNextRandomTip(ui.assistant);
  if (!text) return false;
  clearTimeout(tipHideTimer);
  ui.assistant.activeTip = text;
  renderBearDock();
  tipHideTimer = setTimeout(() => clearBearTip(true), BEAR_TIP_SHOW_MS);
  return true;
}

export function scheduleNextBearTip() {
  clearTimeout(tipLoopTimer);
  tipLoopTimer = null;
  if (typeof globalThis.setTimeout !== 'function') return;
  const delay = BEAR_TIP_MIN_MS + Math.floor(Math.random() * (BEAR_TIP_MAX_MS - BEAR_TIP_MIN_MS));
  tipLoopTimer = setTimeout(() => {
    const busy = Boolean(ui.assistant.streaming || ui.battle?.assistantBusy || ui.assistant.sending);
    if (ui.battle?.assistantEnabled && !ui.assistant.hidden && !ui.assistant.open && !ui.assistant.tipsMuted && !busy && !ui.battle?.pendingQuestion) {
      showBearTip();
    }
    scheduleNextBearTip();
  }, delay);
}

export function ensureBearTimers() {
  if (!tipLoopTimer) scheduleNextBearTip();
  if (!sleepCheckTimer && typeof globalThis.setInterval === 'function') {
    sleepCheckTimer = setInterval(() => {
      if (ui.battle?.assistantEnabled && !ui.assistant.hidden) syncBearSpriteMood();
    }, 15_000);
  }
}

export function resetAssistantTransient(clearError = true) {
  ui.assistant.streaming = false;
  ui.assistant.sending = false;
  ui.assistant.activeWriteTool = false;
  ui.assistant.statusText = '';
  ui.assistant.streamText = '';
  ui.assistant.streamTools = [];
  if (clearError) ui.assistant.lastError = '';
}

export function handleAssistantStreamEvent(event) {
  if (!event || event.scope !== 'assistant') return false;
  const assistant = ui.assistant;
  touchBearInteraction();

  if (event.type === 'activity_start') {
    assistant.streaming = true;
    assistant.lastError = '';
    assistant.activeWriteTool = false;
    assistant.streamText = '';
    assistant.streamTools = [];
    assistant.statusText = event.label || '小熊思考中…';
    clearBearTip(false);
    renderAssistantBear();
    return true;
  }
  if (event.type === 'thinking_delta') {
    assistant.streaming = true;
    if (!assistant.activeWriteTool) assistant.statusText = '小熊分析战局中…';
    renderBearDock();
    return true;
  }
  if (event.type === 'text_delta') {
    if (!event.delta) return true;
    assistant.streaming = true;
    assistant.streamText += event.delta;
    assistant.statusText = '小熊回复中…';
    renderAssistantBear();
    return true;
  }
  if (event.type === 'tool_plan' || event.type === 'tool_start') {
    assistant.streaming = true;
    const isWrite = WRITE_TOOL_NAMES.has(event.toolName);
    if (isWrite) assistant.activeWriteTool = true;
    const label = event.label || event.toolName || '执行操作';
    assistant.statusText = isWrite ? `执行 · ${label}` : `查图 · ${label}`;
    let entry = assistant.streamTools.find(item => item.toolCallId === event.toolCallId);
    if (!entry) {
      entry = {
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        label,
        status: 'running',
      };
      assistant.streamTools.push(entry);
    } else {
      entry.label = label;
      entry.status = 'running';
    }
    renderAssistantBear();
    return true;
  }
  if (event.type === 'tool_end') {
    const entry = assistant.streamTools.find(item => item.toolCallId === event.toolCallId);
    if (entry) {
      entry.status = event.isError ? 'aborted' : 'done';
      if (event.summary) entry.summary = event.summary;
    }
    if (WRITE_TOOL_NAMES.has(event.toolName)) {
      assistant.activeWriteTool = assistant.streamTools.some(
        item => item.status === 'running' && WRITE_TOOL_NAMES.has(item.toolName),
      );
    }
    if (event.isError) triggerBearMood('sorry', 2800);
    renderAssistantBear();
    return true;
  }
  if (event.type === 'activity_end') {
    assistant.streaming = false;
    assistant.sending = false;
    assistant.activeWriteTool = false;
    assistant.statusText = '';
    if (event.error) {
      assistant.lastError = event.error;
      triggerBearMood('sorry', 3200);
    } else {
      assistant.streamText = '';
      assistant.streamTools = [];
      triggerBearMood('happy', 2400);
    }
    renderAssistantBear();
    return true;
  }
  return false;
}

function ensureLogObserver() {
  if (typeof ResizeObserver !== 'function') return;
  const logEl = $('#log');
  if (!logEl || logEl === observedLogEl) return;
  logResizeObserver?.disconnect();
  observedLogEl = logEl;
  logResizeObserver = new ResizeObserver(() => {
    if (!dragState) syncBearGeometry();
  });
  logResizeObserver.observe(logEl);
}

function isBearSittingOnLog(pos, viewportWidth = globalThis.innerWidth || 1280) {
  if (!ui.assistant.pos) return true;
  const size = getBearSize(viewportWidth);
  const logEl = $('#log');
  const rect = typeof logEl?.getBoundingClientRect === 'function' ? logEl.getBoundingClientRect() : null;
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return pos.x + size >= viewportWidth - 200;
  }
  const bearCenterX = pos.x + size / 2;
  const bearBottom = pos.y + size;
  return bearCenterX >= rect.left - 32 && bearCenterX <= rect.right + 32
    && bearBottom >= rect.top - 120 && pos.y <= rect.top + 36;
}

export function syncBearGeometry() {
  const dock = $('#bear-dock');
  const hud = $('#hud');
  if (!dock || dock.hidden) {
    if (hud) delete hud.dataset.bearOnLog;
    return;
  }
  ensureLogObserver();
  const viewportWidth = globalThis.innerWidth || 1280;
  const viewportHeight = globalThis.innerHeight || 800;
  const size = getBearSize(viewportWidth);
  const raw = ui.assistant.pos ?? getDefaultBearPos(viewportWidth, viewportHeight);
  const pos = clampBearPos(raw.x, raw.y, viewportWidth, viewportHeight);
  if (ui.assistant.pos) ui.assistant.pos = pos;
  dock.style.left = `${pos.x}px`;
  dock.style.top = `${pos.y}px`;
  if (hud) hud.dataset.bearOnLog = isBearSittingOnLog(pos, viewportWidth) ? 'true' : 'false';

  const tipEl = dock.querySelector('#bear-tip');
  if (tipEl) {
    tipEl.classList.toggle('below', pos.y < 110);
    tipEl.classList.toggle('align-right', pos.x + size / 2 > viewportWidth - 150);
    tipEl.classList.toggle('align-left', pos.x + size / 2 < 150);
  }

  const floatEl = $('#bear-panel-float');
  if (floatEl && !floatEl.hidden) {
    const geom = computeFloatPanelGeometry(pos, viewportWidth, viewportHeight);
    floatEl.style.left = `${geom.left}px`;
    floatEl.style.top = `${geom.top}px`;
    floatEl.style.width = `${geom.width}px`;
    floatEl.style.height = `${geom.height}px`;
  }
}

export function resetBearPosition() {
  ui.assistant.pos = null;
  saveAssistantPos(null);
  ui.assistant.gearMenuOpen = false;
  touchBearInteraction();
  renderAssistantBear();
}

export function toggleBearTipsMuted() {
  ui.assistant.tipsMuted = !ui.assistant.tipsMuted;
  saveAssistantTipsMuted(ui.assistant.tipsMuted);
  if (ui.assistant.tipsMuted) clearBearTip(false);
  ui.assistant.gearMenuOpen = false;
  touchBearInteraction();
  renderAssistantBear();
}

export function setBearHidden(hidden) {
  const next = Boolean(hidden);
  ui.assistant.hidden = next;
  saveAssistantHidden(next);
  if (next) {
    ui.assistant.open = false;
    ui.assistant.gearMenuOpen = false;
    clearBearTip(false);
  } else {
    touchBearInteraction();
  }
  notifyHostAssistantHidden(next);
  renderAssistantBear();
  hooks.renderMapTools?.();
}

export function toggleBearHidden(forceHidden) {
  if (!ui.battle?.assistantEnabled) return;
  const next = typeof forceHidden === 'boolean' ? forceHidden : !ui.assistant.hidden;
  setBearHidden(next);
}

export function toggleBearPanel(forceOpen) {
  if (!ui.battle?.assistantEnabled) return;
  const next = typeof forceOpen === 'boolean' ? forceOpen : !ui.assistant.open;
  if (next && ui.assistant.hidden) {
    ui.assistant.hidden = false;
    saveAssistantHidden(false);
    notifyHostAssistantHidden(false);
    hooks.renderMapTools?.();
  }
  ui.assistant.open = next;
  ui.assistant.gearMenuOpen = false;
  if (next) clearBearTip(false);
  touchBearInteraction();
  renderAssistantBear();
  if (next) {
    const input = $('#bear-panel-float [data-chat-input]');
    input?.focus();
  }
}

export function closeBearGearMenu() {
  if (!ui.assistant.gearMenuOpen) return;
  ui.assistant.gearMenuOpen = false;
  renderBearPanel();
}

function bindBearDrag(dock, btn) {
  if (!btn || btn.dataset.dragBound === '1') return;
  btn.dataset.dragBound = '1';

  let lastTapAt = 0;

  btn.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const raw = ui.assistant.pos ?? getDefaultBearPos();
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: raw.x,
      originY: raw.y,
      moved: false,
    };
    btn.setPointerCapture?.(event.pointerId);
  });

  btn.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= 6) {
      dragState.moved = true;
      dock.classList.add('dragging');
      clearBearTip(false);
    }
    if (!dragState.moved) return;
    ui.assistant.pos = clampBearPos(dragState.originX + dx, dragState.originY + dy);
    syncBearGeometry();
  });

  const finishDrag = event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    dragState = null;
    dock.classList.remove('dragging');
    btn.releasePointerCapture?.(event.pointerId);
    if (wasMoved) {
      saveAssistantPos(ui.assistant.pos);
      touchBearInteraction();
      return;
    }
    const now = Date.now();
    if (now - lastTapAt < 340) {
      triggerBearMood('happy', 1800);
    }
    lastTapAt = now;
    toggleBearPanel();
  };

  btn.addEventListener('pointerup', finishDrag);
  btn.addEventListener('pointercancel', finishDrag);
  btn.addEventListener('contextmenu', event => {
    event.preventDefault();
    toggleBearTipsMuted();
  });
}

export function renderBearDock() {
  const dock = $('#bear-dock');
  if (!dock) return;
  const enabled = Boolean(ui.battle?.assistantEnabled && !ui.assistant.hidden);
  dock.hidden = !enabled;
  if (!enabled) {
    clearInterval(spriteTimer);
    spriteTimer = null;
    currentSpriteMood = null;
    const hud = $('#hud');
    if (hud) delete hud.dataset.bearOnLog;
    return;
  }

  ensureBearTimers();
  if (!dock.querySelector('#bear-btn')) {
    dock.innerHTML = `
      <div class="bear-tip-bubble" id="bear-tip" hidden></div>
      <button type="button" class="bear-btn" id="bear-btn" title="单击打开/收起小熊助手 · 拖动自由移动 · 右键静音小贴士">
        <span class="bear-status-pill" id="bear-status" hidden><i class="dot"></i><span id="bear-status-txt"></span></span>
        <span class="bear-sprite" aria-label="小熊战术副官"></span>
        <span class="bear-mute-tag" id="bear-mute-tag" hidden>已静音</span>
      </button>`;
    bindBearDrag(dock, dock.querySelector('#bear-btn'));
  }

  const btn = dock.querySelector('#bear-btn');
  const muteTag = dock.querySelector('#bear-mute-tag');
  const statusEl = dock.querySelector('#bear-status');
  const statusTxt = dock.querySelector('#bear-status-txt');
  const tipEl = dock.querySelector('#bear-tip');

  const busy = Boolean(ui.assistant.streaming || ui.battle?.assistantBusy || ui.assistant.sending);
  btn.classList.toggle('muted', ui.assistant.tipsMuted);
  if (muteTag) muteTag.hidden = !ui.assistant.tipsMuted;

  const showStatus = busy && !ui.assistant.open;
  if (statusEl) statusEl.hidden = !showStatus;
  if (showStatus && statusTxt) {
    statusTxt.textContent = ui.assistant.statusText || '小熊思考中…';
  }

  const showTip = Boolean(ui.assistant.activeTip) && !ui.assistant.open && !busy;
  if (tipEl) {
    tipEl.hidden = !showTip;
    if (showTip) {
      tipEl.textContent = ui.assistant.activeTip;
      tipEl.onclick = () => clearBearTip(true);
    }
  }

  syncBearGeometry();
  syncBearSpriteMood();
}

function buildRenderedMessages() {
  const serverMessages = Array.isArray(ui.battle?.assistantMessages) ? ui.battle.assistantMessages : [];
  const items = serverMessages.length > 0
    ? serverMessages
    : [{
      id: 'bear_welcome',
      role: 'assistant',
      text: '嗷，我就坐在战报上边守着呢！量射程、看路线、帮排连招都行，有变故我会立刻收爪喊你。',
    }];

  const list = [...items];
  const busy = Boolean(ui.assistant.streaming || ui.battle?.assistantBusy || ui.assistant.sending);
  if (busy && (ui.assistant.streamText || ui.assistant.streamTools.length > 0)) {
    list.push({
      id: 'bear_streaming',
      role: 'assistant',
      text: ui.assistant.streamText || (ui.assistant.statusText || '小熊思考中…'),
      steps: ui.assistant.streamTools,
      streaming: true,
    });
  } else if (busy) {
    list.push({
      id: 'bear_streaming',
      role: 'assistant',
      text: ui.assistant.statusText || '小熊思考中…',
      streaming: true,
    });
  }
  if (!busy && ui.assistant.lastError) {
    list.push({
      id: 'bear_error',
      role: 'system_notice',
      text: `出错了：${ui.assistant.lastError}`,
    });
  }
  return list;
}

function renderBearUnitRef(unit, battle) {
  const relation = unitRelation(unit, battle);
  const side = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally-ai' : 'ally';
  return `<button type="button" class="unit-ref ${side}" data-inspect="${html(unit.id)}">${html(unit.name)}</button>`;
}

function formatBearInline(rawLine, battle) {
  const tokens = [];
  const stash = snippet => {
    const idx = tokens.length;
    tokens.push(snippet);
    return `\uE000T${idx}\uE001`;
  };
  let text = String(rawLine ?? '').replace(/`([^`\n]+)`/g, (_, code) =>
    stash(`<code class="bm-code">${html(code)}</code>`));

  const units = battle?.units ?? [];
  if (units.length > 0) {
    const byId = new Map(units.map(unit => [unit.id, unit]));
    text = text.replace(/\[\[([^\]]+)\]\]/g, (full, unitId) => {
      const unit = byId.get(unitId);
      return unit ? stash(renderBearUnitRef(unit, battle)) : full;
    });
  }

  let out = html(text);
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  out = out.replace(/(^|[\s([（【「])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[\s.,!?;:)\]}）】」，。！？；：])/g, '$1<em>$2</em>');
  out = out.replace(/【([^】]+)】/g, '<span class="lg-skill">【$1】</span>');
  out = out.replace(/「([^」]+)」/g, '<span class="lg-buff">「$1」</span>');
  return out.replace(/\uE000T(\d+)\uE001/g, (_, idx) => tokens[Number(idx)] ?? '');
}

/**
 * 小熊气泡轻量 Markdown + 战棋标签渲染（XSS 安全，适配流式文本）。
 */
export function formatBearMessageHtml(rawText, battle = ui.battle) {
  const normalized = String(rawText ?? '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return '';
  const lines = normalized.split('\n');
  const blocks = [];
  let para = [];
  let listType = null;
  let listItems = [];
  let quoteLines = [];
  let inFence = false;
  let fenceLines = [];

  const flushPara = () => {
    if (!para.length) return;
    blocks.push(`<p class="bm-p">${para.map(line => formatBearInline(line, battle)).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (!listItems.length) return;
    const tag = listType === 'ol' ? 'ol' : 'ul';
    blocks.push(`<${tag} class="bm-list">${listItems.map(item => `<li>${formatBearInline(item, battle)}</li>`).join('')}</${tag}>`);
    listType = null;
    listItems = [];
  };
  const flushQuote = () => {
    if (!quoteLines.length) return;
    blocks.push(`<blockquote class="bm-quote">${quoteLines.map(line => formatBearInline(line, battle)).join('<br>')}</blockquote>`);
    quoteLines = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (inFence) {
        blocks.push(`<pre class="bm-pre"><code>${html(fenceLines.join('\n'))}</code></pre>`);
        fenceLines = [];
        inFence = false;
      } else {
        flushAll();
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    const heading = line.match(/^\s*#{1,4}\s+(.+)$/);
    if (heading) {
      flushAll();
      blocks.push(`<div class="bm-h">${formatBearInline(heading[1].trim(), battle)}</div>`);
      continue;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushPara();
      flushList();
      quoteLines.push(quote[1]);
      continue;
    }
    const ul = line.match(/^\s*[-*•]\s+(.+)$/);
    if (ul) {
      flushPara();
      flushQuote();
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(ul[1]);
      continue;
    }
    const ol = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (ol) {
      flushPara();
      flushQuote();
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(ol[1]);
      continue;
    }
    flushList();
    flushQuote();
    para.push(line);
  }
  if (inFence) {
    blocks.push(`<pre class="bm-pre"><code>${html(fenceLines.join('\n'))}</code></pre>`);
  }
  flushAll();
  return blocks.join('');
}

function renderMessagesHtml(list) {
  return list.map(m => {
    if (m.role === 'system_notice') {
      return `<div class="bm-notice">${html(m.text)}</div>`;
    }
    const stepsHtml = m.steps?.length
      ? `<div class="bm-tools">${m.steps.map(s => `<div class="bm-step ${html(s.status || 'done')}"><i class="st-dot"></i><span>${html(s.label)}</span></div>`).join('')}</div>`
      : '';
    const godHtml = m.usedGodMode
      ? `<div class="bm-god-badge">✦ 已按你的要求直接修改战局</div>`
      : '';
    const bodyHtml = m.role === 'assistant'
      ? `<div class="bm-md">${formatBearMessageHtml(m.text)}</div>`
      : html(m.text);
    return `<div class="bm-msg ${html(m.role)}${m.streaming ? ' is-streaming' : ''}">
      <div class="bm-bubble">${stepsHtml}${bodyHtml}${godHtml}</div>
    </div>`;
  }).join('');
}

function gearMenuHtml() {
  return `<div class="bp-gear-menu"${ui.assistant.gearMenuOpen ? '' : ' hidden'}>
    <button type="button" class="bp-menu-item" data-gear-tips>
      <span>自动小贴士</span>
      <small class="${ui.assistant.tipsMuted ? 'off' : ''}">${ui.assistant.tipsMuted ? '关' : '开'}</small>
    </button>
    <button type="button" class="bp-menu-item" data-gear-clear><span>清空对话记忆</span></button>
    <button type="button" class="bp-menu-item" data-gear-home><span>小熊回到战报上方</span></button>
    <button type="button" class="bp-menu-item" data-gear-hide><span>收起小熊</span></button>
  </div>`;
}

export function renderBearPanel() {
  const floatEl = $('#bear-panel-float');
  if (!floatEl) return;
  const show = Boolean(ui.battle?.assistantEnabled && !ui.assistant.hidden && ui.assistant.open);
  floatEl.hidden = !show;
  if (!show) return;

  const prevInput = floatEl.querySelector('[data-chat-input]');
  const wasFocused = typeof document !== 'undefined' && document.activeElement === prevInput;
  const selStart = prevInput?.selectionStart ?? null;
  const selEnd = prevInput?.selectionEnd ?? null;

  const busy = Boolean(ui.assistant.streaming || ui.battle?.assistantBusy || ui.assistant.sending);
  const actionBtnHtml = busy
    ? `<button type="button" class="bp-abort-btn" data-abort>⏹ 停手</button>`
    : `<button type="button" class="bp-send" data-chat-send>发送</button>`;
  const gearBtnHtml = `<button type="button" class="bp-gear-btn${ui.assistant.gearMenuOpen ? ' on' : ''}" data-gear-toggle title="小熊设置" aria-expanded="${ui.assistant.gearMenuOpen}">${GEAR_SVG}</button>`;

  floatEl.innerHTML = `
    <div class="bp-messages" data-msg-scroll>${renderMessagesHtml(buildRenderedMessages())}</div>
    <div class="bp-input-wrap">
      ${gearMenuHtml()}
      <div class="bp-input-row">
        ${gearBtnHtml}
        <input type="text" class="bp-input" data-chat-input placeholder="问战局态势，或让我帮你批量出招…" value="${html(ui.assistant.draftText)}">
        ${actionBtnHtml}
      </div>
    </div>`;

  const sc = floatEl.querySelector('[data-msg-scroll]');
  if (sc) sc.scrollTop = sc.scrollHeight;
  for (const el of floatEl.querySelectorAll('[data-inspect]')) {
    const unitId = el.dataset.inspect;
    el.onclick = () => hooks.inspectUnitInDock?.(unitId);
  }

  const input = floatEl.querySelector('[data-chat-input]');
  const submit = () => {
    const val = (input?.value ?? '').trim();
    if (!val || busy) return;
    ui.assistant.draftText = '';
    ui.assistant.gearMenuOpen = false;
    touchBearInteraction();
    void hooks.sendAssistantChat(val);
  };

  if (input) {
    input.oninput = () => { ui.assistant.draftText = input.value; };
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    };
    if (wasFocused) {
      input.focus();
      if (selStart !== null && selEnd !== null) {
        try { input.setSelectionRange(selStart, selEnd); } catch {}
      }
    }
  }

  const sendBtn = floatEl.querySelector('[data-chat-send]');
  if (sendBtn) sendBtn.onclick = submit;

  const abortBtn = floatEl.querySelector('[data-abort]');
  if (abortBtn) {
    abortBtn.onclick = () => {
      ui.assistant.gearMenuOpen = false;
      touchBearInteraction();
      void hooks.abortAssistant();
    };
  }

  const gearBtn = floatEl.querySelector('[data-gear-toggle]');
  if (gearBtn) {
    gearBtn.onclick = event => {
      event.stopPropagation();
      ui.assistant.gearMenuOpen = !ui.assistant.gearMenuOpen;
      renderBearPanel();
    };
  }

  const tipsBtn = floatEl.querySelector('[data-gear-tips]');
  if (tipsBtn) {
    tipsBtn.onclick = event => {
      event.stopPropagation();
      toggleBearTipsMuted();
    };
  }

  const clearBtn = floatEl.querySelector('[data-gear-clear]');
  if (clearBtn) {
    clearBtn.onclick = event => {
      event.stopPropagation();
      ui.assistant.gearMenuOpen = false;
      touchBearInteraction();
      void hooks.clearAssistant();
    };
  }

  const homeBtn = floatEl.querySelector('[data-gear-home]');
  if (homeBtn) {
    homeBtn.onclick = event => {
      event.stopPropagation();
      resetBearPosition();
    };
  }

  const hideBtn = floatEl.querySelector('[data-gear-hide]');
  if (hideBtn) {
    hideBtn.onclick = event => {
      event.stopPropagation();
      setBearHidden(true);
    };
  }

  syncBearGeometry();
}

export function renderAssistantBear() {
  renderBearDock();
  renderBearPanel();
}
