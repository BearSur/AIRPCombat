import { clamp, html } from '../icons.js';
import {
  $,
  alive,
  currentUnit,
  findDecisionAgentForUnit,
  findUnit,
  hooks,
  isDecisionAiUnit,
  isPlayer,
  saveDecisionAiSpoilerFree,
  ui,
} from '../state.js';
import { getUnitScreenProjection } from '../board/tokens.js';

export const MAX_VISIBLE_BUBBLES = 2;
const BUBBLE_LEAVE_MS = 280;
const ADJACENT_DX_THRESHOLD = 196;
const ADJACENT_DY_THRESHOLD = 72;

export function bubbleDurationMs(text) {
  const len = Array.from(String(text ?? '')).length;
  return clamp(4400 + len * 45, 4500, 7200);
}

/**
 * 相邻自动左右避让：当两个气泡在屏幕坐标上距离过近时，按左右位置向两侧微移。
 */
export function computeBubbleAvoidance(items) {
  const shifts = new Map(items.map(item => [item.id, 0]));
  if (items.length < 2) return shifts;
  const [a, b] = items.slice(-2);
  if (!a || !b) return shifts;
  const dx = b.x - a.x;
  const dy = Math.abs(b.y - a.y);
  if (Math.abs(dx) < ADJACENT_DX_THRESHOLD && dy < ADJACENT_DY_THRESHOLD) {
    const push = Math.ceil((ADJACENT_DX_THRESHOLD - Math.abs(dx)) / 2) + 8;
    if (dx >= 0) {
      shifts.set(a.id, -push);
      shifts.set(b.id, push);
    } else {
      shifts.set(a.id, push);
      shifts.set(b.id, -push);
    }
  }
  return shifts;
}

function clearBubbleTimers(bubble) {
  if (bubble.timerId) {
    clearTimeout(bubble.timerId);
    bubble.timerId = null;
  }
  if (bubble.removeTimerId) {
    clearTimeout(bubble.removeTimerId);
    bubble.removeTimerId = null;
  }
}

export function dismissSpeechBubble(bubbleId, immediate = false) {
  const bubble = ui.decisionAi.bubbles.find(item => item.id === bubbleId);
  if (!bubble) return;
  clearBubbleTimers(bubble);
  if (immediate || typeof setTimeout !== 'function') {
    ui.decisionAi.bubbles = ui.decisionAi.bubbles.filter(item => item.id !== bubbleId);
    renderDecisionAiOverlays();
    return;
  }
  if (bubble.leaving) return;
  bubble.leaving = true;
  renderDecisionAiOverlays();
  bubble.removeTimerId = setTimeout(() => {
    ui.decisionAi.bubbles = ui.decisionAi.bubbles.filter(item => item.id !== bubbleId);
    renderDecisionAiOverlays();
  }, BUBBLE_LEAVE_MS);
}

function armBubbleTimer(bubble) {
  clearBubbleTimers(bubble);
  if (bubble.paused || bubble.leaving) return;
  bubble.startedAt = performance.now();
  bubble.timerId = setTimeout(() => {
    bubble.timerId = null;
    dismissSpeechBubble(bubble.id);
  }, Math.max(400, bubble.remainingMs));
}

export function pauseSpeechBubble(bubbleId) {
  const bubble = ui.decisionAi.bubbles.find(item => item.id === bubbleId);
  if (!bubble || bubble.paused || bubble.leaving) return;
  bubble.paused = true;
  if (bubble.timerId) {
    clearTimeout(bubble.timerId);
    bubble.timerId = null;
  }
  if (bubble.startedAt) {
    bubble.remainingMs = Math.max(800, bubble.remainingMs - (performance.now() - bubble.startedAt));
  }
}

export function resumeSpeechBubble(bubbleId) {
  const bubble = ui.decisionAi.bubbles.find(item => item.id === bubbleId);
  if (!bubble || !bubble.paused || bubble.leaving) return;
  bubble.paused = false;
  armBubbleTimer(bubble);
}

/**
 * 方案 B：纯无框柔影头顶气泡（不写 #log，不显示角色名/语气标签，同屏上限 2 个）。
 */
export function enqueueSpeechBubble(speech) {
  if (!speech || !speech.unitId || !String(speech.text ?? '').trim()) return null;
  const id = speech.id || `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (ui.decisionAi.seenSpeechIds.has(id)) return null;
  ui.decisionAi.seenSpeechIds.add(id);

  // 同一单位新发言替换其旧气泡
  for (const existing of ui.decisionAi.bubbles) {
    if (existing.unitId === speech.unitId && !existing.leaving) {
      dismissSpeechBubble(existing.id, true);
    }
  }

  // 同屏上限 2 个：第 3 个弹出时最早那条提前淡出
  const active = ui.decisionAi.bubbles.filter(item => !item.leaving);
  if (active.length >= MAX_VISIBLE_BUBBLES) {
    dismissSpeechBubble(active[0].id);
  }

  const text = String(speech.text).trim();
  const bubble = {
    id,
    unitId: speech.unitId,
    text,
    remainingMs: bubbleDurationMs(text),
    startedAt: 0,
    paused: false,
    leaving: false,
    timerId: null,
    removeTimerId: null,
  };
  ui.decisionAi.bubbles.push(bubble);
  armBubbleTimer(bubble);
  renderDecisionAiOverlays();
  return bubble;
}

export function clearDecisionAiThinking() {
  ui.decisionAi.activeThinking = {
    active: false,
    agentId: null,
    agentName: '',
    unitId: null,
    label: '',
    settling: false,
    squadUnitIds: [],
  };
  ui.decisionAi.popoverOpen = false;
  renderDecisionAiOverlays();
  hooks.renderTokens?.();
}

export function clearDecisionAiTransient(battle = ui.battle) {
  for (const bubble of ui.decisionAi.bubbles) clearBubbleTimers(bubble);
  ui.decisionAi.bubbles = [];
  ui.decisionAi.seenSpeechIds = new Set((battle?.speeches ?? []).map(item => item.id).filter(Boolean));
  ui.decisionAi.revealedThinkIds = new Set();
  ui.decisionAi.menuOpen = false;
  ui.decisionAi.dossierAgentId = null;
  clearDecisionAiThinking();
  renderDecisionAiMenu();
  renderDecisionAiDossier();
}

function resolveThinkingSquad(agentId, actorId) {
  const battle = ui.battle;
  const spec = (battle?.decisionAgents ?? []).find(item => item.id === agentId)
    ?? (actorId ? findDecisionAgentForUnit(actorId, battle) : null);
  const unitId = actorId && findUnit(actorId, battle)
    ? actorId
    : (battle?.currentUnitId && spec?.unitIds?.includes(battle.currentUnitId))
      ? battle.currentUnitId
      : (spec?.unitIds?.find(id => {
        const u = findUnit(id, battle);
        return u && alive(u);
      }) ?? battle?.currentUnitId ?? null);
  const squadUnitIds = (spec?.unitIds ?? []).filter(id => {
    if (id === unitId) return false;
    const u = findUnit(id, battle);
    return Boolean(u && alive(u));
  });
  return { spec, unitId, squadUnitIds };
}

function sameIdList(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isSameActiveThinking(a, b) {
  return Boolean(a && b)
    && a.active === b.active
    && a.agentId === b.agentId
    && a.agentName === b.agentName
    && a.unitId === b.unitId
    && a.label === b.label
    && a.settling === b.settling
    && sameIdList(a.squadUnitIds, b.squadUnitIds);
}

export function handleDecisionAiStreamEvent(event) {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'unit_spoke') {
    enqueueSpeechBubble(event.speech);
    return;
  }
  if (event.type === 'activity_end') {
    if (!event.scope || event.scope === 'battle') {
      clearDecisionAiThinking();
    }
    return;
  }
  if (event.scope === 'decision_ai') {
    const { spec, unitId, squadUnitIds } = resolveThinkingSquad(event.agentId, event.actorId);
    const prev = ui.decisionAi.activeThinking;
    const isCommand = (event.type === 'tool_plan' || event.type === 'tool_start') && event.toolName === 'issue_command';
    const isCommandDone = event.type === 'tool_end' && event.toolName === 'issue_command';
    const settling = isCommand ? true : isCommandDone ? false : prev.settling;
    const label = settling
      ? '⚖ 结算中'
      : squadUnitIds.length > 0
        ? '统筹行动'
        : '谋划中';
    const nextThinking = {
      active: true,
      agentId: event.agentId ?? spec?.id ?? prev.agentId,
      agentName: event.agentName ?? spec?.name ?? prev.agentName ?? '独立决策 AI',
      unitId,
      label,
      settling,
      squadUnitIds,
    };
    const changed = !isSameActiveThinking(prev, nextThinking);
    if (changed) {
      ui.decisionAi.activeThinking = nextThinking;
      renderDecisionAiOverlays();
      hooks.renderTokens?.();
    } else if (ui.decisionAi.popoverOpen) {
      renderDecisionAiOverlays();
    }
    return;
  }
  // 嵌套裁判活动（如 roll_dice / execute_operations）在决策 AI 活跃期间切换微标为「⚖ 结算中」
  if (event.scope === 'battle' && ui.decisionAi.activeThinking.active) {
    if (event.type === 'tool_plan' || event.type === 'tool_start') {
      const prev = ui.decisionAi.activeThinking;
      if (!prev.settling || prev.label !== '⚖ 结算中') {
        ui.decisionAi.activeThinking = {
          ...prev,
          settling: true,
          label: '⚖ 结算中',
        };
        renderDecisionAiOverlays();
      } else if (ui.decisionAi.popoverOpen) {
        renderDecisionAiOverlays();
      }
    } else if (event.type === 'tool_end' && ui.decisionAi.popoverOpen) {
      renderDecisionAiOverlays();
    }
  }
}

export function toggleDecisionAiSpoilerFree() {
  ui.decisionAi.spoilerFree = !ui.decisionAi.spoilerFree;
  saveDecisionAiSpoilerFree(ui.decisionAi.spoilerFree);
  renderDecisionAiOverlays();
  renderDecisionAiMenu();
  hooks.renderAiPill?.();
}

export function revealDecisionThink(entryId) {
  if (!entryId) return;
  ui.decisionAi.revealedThinkIds.add(entryId);
  renderDecisionAiOverlays();
  hooks.renderAiPill?.();
}

export function openDecisionAiDossier(agentId) {
  ui.decisionAi.menuOpen = false;
  ui.decisionAi.dossierAgentId = agentId || null;
  renderDecisionAiMenu();
  renderDecisionAiDossier();
}

export function closeDecisionAiDossier() {
  if (!ui.decisionAi.dossierAgentId) return;
  ui.decisionAi.dossierAgentId = null;
  renderDecisionAiDossier();
}

export function toggleDecisionAiMenu() {
  ui.decisionAi.menuOpen = !ui.decisionAi.menuOpen;
  renderDecisionAiMenu();
  hooks.renderMapTools?.();
}

export function closeDecisionAiMenu() {
  if (!ui.decisionAi.menuOpen) return;
  ui.decisionAi.menuOpen = false;
  renderDecisionAiMenu();
  hooks.renderMapTools?.();
}

function renderNestedPopoverEntries() {
  const run = ui.ai.runs.at(-1);
  if (!run || !run.entries.length) {
    return '<div class="nest-group"><div class="nest-head"><span class="nest-badge">独立决策</span><span>正在观察战局…</span></div></div>';
  }
  const blocks = [];
  let currentRefSub = [];

  const flushRefSub = () => {
    if (!currentRefSub.length) return;
    blocks.push(`<div class="nest-sub-ref"><div class="nest-head"><span class="nest-badge ref">⚖ 裁判结算</span></div>${currentRefSub.join('')}</div>`);
    currentRefSub = [];
  };

  for (const entry of run.entries) {
    const isDecision = entry.scope === 'decision_ai';
    if (!isDecision) {
      if (entry.kind === 'tool') {
        const tag = entry.toolName === 'roll_dice' ? '掷骰' : entry.toolName === 'execute_operations' ? '操作' : '裁判';
        const tagCls = entry.toolName === 'roll_dice' ? 'dice' : entry.toolName === 'execute_operations' ? 'exec' : 'tool';
        currentRefSub.push(`<div class="pill-ev"><span class="ai-tag ${tagCls}">${tag}</span><div class="ev-tx"><b>${html(entry.label)}</b>${entry.summary ? `<div class="ev-sub">${html(entry.summary)}</div>` : ''}</div></div>`);
      }
      continue;
    }
    flushRefSub();
    if (entry.kind === 'think') {
      const hidden = ui.decisionAi.spoilerFree && !ui.decisionAi.revealedThinkIds.has(entry.id);
      if (hidden) {
        blocks.push(`<div class="nest-spoiler"><span>敌方内心推演已隐藏（防剧透）</span><button type="button" class="peek-btn" data-peek-think="${html(entry.id)}">偷看</button></div>`);
      } else {
        const preview = entry.text.slice(0, entry.shownLen || entry.text.length);
        blocks.push(`<div class="pill-think-block"><div class="think-head"><span class="ai-tag think">思考</span></div><div class="think-body">${html(preview)}</div></div>`);
      }
    } else if (entry.kind === 'tool') {
      const tag = entry.toolName === 'speak' ? '发言' : entry.toolName === 'issue_command' ? '指令' : '观测';
      const tagCls = entry.toolName === 'speak' ? 'speak' : entry.toolName === 'issue_command' ? 'cmd' : 'tool';
      blocks.push(`<div class="pill-ev"><span class="ai-tag ${tagCls}">${tag}</span><div class="ev-tx"><b>${html(entry.label)}</b>${entry.summary ? `<div class="ev-sub">${html(entry.summary)}</div>` : ''}</div></div>`);
    }
  }
  flushRefSub();
  return `<div class="nest-group">${blocks.join('')}</div>`;
}

export function renderDecisionAiOverlays(projectUnit = getUnitScreenProjection) {
  const layer = $('#token-overlays');
  if (!layer) return;
  if (!ui.battle) {
    layer.replaceChildren();
    return;
  }

  const activeBubbles = ui.decisionAi.bubbles;
  const projectedBubbles = [];
  for (const bubble of activeBubbles) {
    const proj = projectUnit(bubble.unitId);
    if (!proj) continue;
    projectedBubbles.push({ bubble, x: proj.faceX, y: proj.faceY, id: bubble.id });
  }
  const shifts = computeBubbleAvoidance(projectedBubbles);
  const nonLeaving = projectedBubbles.filter(item => !item.bubble.leaving);
  const latestBubbleId = nonLeaving.at(-1)?.id ?? null;
  // 包含淡出中的气泡，避免发言刚进入 leaving 时思考微标立刻顶上来叠层闪烁
  const bubbleUnitIds = new Set(projectedBubbles.map(item => item.bubble.unitId));

  // 收集现有 DOM 节点进行增量复用，避免高频流式事件 / 帧刷新重建节点导致入场动画反复重播
  const existingBubbles = new Map();
  let existingBadge = null;
  let existingPopover = null;
  for (const child of Array.from(layer.children)) {
    const bubbleId = child.dataset?.bubbleId;
    if (bubbleId) {
      existingBubbles.set(bubbleId, child);
      continue;
    }
    const role = child.dataset?.daiRole;
    if (role === 'micro-badge') existingBadge = child;
    else if (role === 'mini-popover') existingPopover = child;
    else child.remove();
  }

  // 1. 无框柔影头顶发言气泡（按 bubble.id 复用 DOM）
  for (const { bubble, x, y } of projectedBubbles) {
    let el = existingBubbles.get(bubble.id);
    if (el) {
      existingBubbles.delete(bubble.id);
    } else {
      el = document.createElement('div');
      el.className = 'bark-bubble';
      el.dataset.bubbleId = bubble.id;
      el.dataset.unitId = bubble.unitId;
      el.innerHTML = `<span class="bark-text">${html(bubble.text)}</span><i class="bark-pause-dot" aria-hidden="true"></i>`;
      el.title = '悬停暂停消失 · 点击立即收起';
      el.onmouseenter = () => pauseSpeechBubble(bubble.id);
      el.onmouseleave = () => resumeSpeechBubble(bubble.id);
      el.onclick = event => {
        event.stopPropagation();
        dismissSpeechBubble(bubble.id);
      };
      layer.appendChild(el);
    }
    const isSecondary = !bubble.leaving && Boolean(latestBubbleId && bubble.id !== latestBubbleId);
    el.classList.toggle('is-secondary', isSecondary);
    el.classList.toggle('leaving', Boolean(bubble.leaving));
    const shiftX = shifts.get(bubble.id) ?? 0;
    const nextLeft = `${x.toFixed(1)}px`;
    const nextTop = `${y.toFixed(1)}px`;
    const nextShift = `${shiftX}px`;
    if (el.style.left !== nextLeft) el.style.left = nextLeft;
    if (el.style.top !== nextTop) el.style.top = nextTop;
    if (el.style.getPropertyValue('--shift-x') !== nextShift) {
      el.style.setProperty('--shift-x', nextShift);
    }
  }
  for (const stale of existingBubbles.values()) stale.remove();

  // 2. 头顶无框柔影思考微标（同单位出气泡时让位；同单位状态变化时原地复用，绝不闪现）
  const thinking = ui.decisionAi.activeThinking;
  const proj = thinking.active && thinking.unitId && !bubbleUnitIds.has(thinking.unitId)
    ? projectUnit(thinking.unitId)
    : null;

  if (proj) {
    const nextLeft = `${proj.faceX.toFixed(1)}px`;
    const nextTop = `${proj.faceY.toFixed(1)}px`;
    const nextLabel = thinking.label || '谋划中';
    let badge = existingBadge;
    if (badge && badge.dataset.unitId !== thinking.unitId) {
      badge.remove();
      badge = null;
    }
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'token-micro-badge';
      badge.dataset.daiRole = 'micro-badge';
      badge.dataset.unitId = thinking.unitId;
      badge.title = '点击查看独立决策 AI 推演透视卡';
      badge.innerHTML = `<i class="mb-dot" aria-hidden="true"></i><span class="mb-label"></span>`;
      badge.onclick = event => {
        event.stopPropagation();
        ui.decisionAi.popoverOpen = !ui.decisionAi.popoverOpen;
        renderDecisionAiOverlays();
      };
      layer.appendChild(badge);
    }
    if (badge.style.left !== nextLeft) badge.style.left = nextLeft;
    if (badge.style.top !== nextTop) badge.style.top = nextTop;
    const labelEl = badge.querySelector('.mb-label');
    if (labelEl && labelEl.textContent !== nextLabel) {
      labelEl.textContent = nextLabel;
    }

    if (ui.decisionAi.popoverOpen) {
      let pop = existingPopover;
      if (pop && pop.dataset.unitId !== thinking.unitId) {
        pop.remove();
        pop = null;
      }
      if (!pop) {
        pop = document.createElement('div');
        pop.className = 'token-mini-popover';
        pop.dataset.daiRole = 'mini-popover';
        pop.dataset.unitId = thinking.unitId;
        pop.innerHTML = `<div class="tmp-head">
          <b class="tmp-title"></b>
          <button type="button" class="tmp-close" data-close-pop aria-label="关闭透视卡">✕</button>
        </div><div class="tmp-body"></div>`;
        pop.onclick = event => event.stopPropagation();
        pop.querySelector('[data-close-pop]').onclick = () => {
          ui.decisionAi.popoverOpen = false;
          renderDecisionAiOverlays();
        };
        layer.appendChild(pop);
      }
      if (pop.style.left !== nextLeft) pop.style.left = nextLeft;
      if (pop.style.top !== nextTop) pop.style.top = nextTop;
      const titleEl = pop.querySelector('.tmp-title');
      const nextTitle = thinking.agentName || '独立决策 AI';
      if (titleEl && titleEl.textContent !== nextTitle) {
        titleEl.textContent = nextTitle;
      }
      const bodyEl = pop.querySelector('.tmp-body');
      const nextBodyHtml = renderNestedPopoverEntries();
      if (bodyEl && bodyEl.dataset.renderedHtml !== nextBodyHtml) {
        bodyEl.dataset.renderedHtml = nextBodyHtml;
        bodyEl.innerHTML = nextBodyHtml;
        for (const btn of bodyEl.querySelectorAll('[data-peek-think]')) {
          btn.onclick = () => revealDecisionThink(btn.dataset.peekThink);
        }
      }
    } else if (existingPopover) {
      existingPopover.remove();
    }
  } else {
    if (existingBadge) existingBadge.remove();
    if (existingPopover) existingPopover.remove();
  }
}

/**
 * 底部 #dock 检视态 .nm-row 内的零占地开关与档案按钮（仅对非玩家存活单位显示）。
 */
export function decisionAiDockControlsHtml(unit) {
  const battle = ui.battle;
  if (!battle?.decisionAiEnabled || !unit || isPlayer(unit, battle) || !alive(unit) || battle.phase === 'finished') {
    return '';
  }
  const enabled = isDecisionAiUnit(unit, battle);
  const spec = findDecisionAgentForUnit(unit.id, battle);
  const toggleTitle = enabled
    ? `当前由独立决策 AI 扮演 ${unit.name}，点击切回裁判托管`
    : `当前由裁判托管 ${unit.name}，点击启用独立决策 AI`;
  const dossierHtml = spec?.profile
    ? `<button type="button" class="dai-dossier-mini" data-dai-dossier="${html(spec.id)}" title="查看开局注入的专属扮演档案">档案</button>`
    : '';
  return `<span class="dock-dai-tools">
    <button type="button" class="dai-pill-btn${enabled ? ' on' : ''}" data-dai-toggle="${html(unit.id)}" aria-pressed="${enabled}" title="${html(toggleTitle)}"><i class="dot" aria-hidden="true"></i><span>${enabled ? '独立 AI' : '裁判托管'}</span></button>
    ${dossierHtml}
  </span>`;
}

export function bindDecisionAiDockControls(container) {
  if (!container) return;
  for (const btn of container.querySelectorAll('[data-dai-toggle]')) {
    btn.onclick = event => {
      event.stopPropagation();
      const unitId = btn.dataset.daiToggle;
      const unit = findUnit(unitId);
      if (!unit) return;
      void hooks.toggleUnitDecisionAiControl(unitId, !isDecisionAiUnit(unit));
    };
  }
  for (const btn of container.querySelectorAll('[data-dai-dossier]')) {
    btn.onclick = event => {
      event.stopPropagation();
      openDecisionAiDossier(btn.dataset.daiDossier);
    };
  }
}

export function renderDecisionAiMenu() {
  const menu = $('#dai-menu');
  if (!menu) return;
  const battle = ui.battle;
  const visible = Boolean(ui.decisionAi.menuOpen && battle?.decisionAiEnabled);
  menu.hidden = !visible;
  if (!visible) {
    menu.replaceChildren();
    return;
  }
  const activeCount = (battle.decisionAiUnitIds ?? []).length;
  const allOn = activeCount > 0;
  const specs = battle.decisionAgents ?? [];
  const groupsHtml = specs.length
    ? specs.map(spec => {
      const unitNames = spec.unitIds.map(id => findUnit(id, battle)?.name ?? id).join('、');
      const hasProfile = Boolean(spec.profile);
      return `<div class="dai-menu-group">
        <div class="dai-mg-info"><b>${html(spec.name)}</b><small>${html(unitNames)}</small></div>
        ${hasProfile ? `<button type="button" class="dai-dossier-mini" data-dai-menu-dossier="${html(spec.id)}">档案</button>` : ''}
      </div>`;
    }).join('')
    : '<div class="dai-menu-empty">本场暂无开局编组，可在底部检视非玩家角色单独开启</div>';

  menu.innerHTML = `<div class="dai-menu-head"><span>独立决策 AI 总控</span><button type="button" class="tmp-close" data-dai-menu-close aria-label="关闭">✕</button></div>
    <div class="dai-menu-row">
      <span>全场独立决策 AI</span>
      <button type="button" class="dai-pill-btn${allOn ? ' on' : ''}" data-dai-all-toggle aria-pressed="${allOn}"><i class="dot" aria-hidden="true"></i><span>${allOn ? `已启 (${activeCount})` : '已关'}</span></button>
    </div>
    <div class="dai-menu-row">
      <span>隐藏敌方内心思考</span>
      <button type="button" class="dai-pill-btn${ui.decisionAi.spoilerFree ? ' on' : ''}" data-dai-spoiler-toggle aria-pressed="${ui.decisionAi.spoilerFree}"><i class="dot" aria-hidden="true"></i><span>${ui.decisionAi.spoilerFree ? '防剧透' : '可见'}</span></button>
    </div>
    <div class="dai-menu-sec">本场编组（${specs.length}）</div>
    <div class="dai-menu-groups">${groupsHtml}</div>`;

  menu.onclick = event => event.stopPropagation();
  menu.querySelector('[data-dai-menu-close]').onclick = closeDecisionAiMenu;
  menu.querySelector('[data-dai-all-toggle]').onclick = () => {
    void hooks.toggleAllDecisionAiControl(!allOn);
  };
  menu.querySelector('[data-dai-spoiler-toggle]').onclick = toggleDecisionAiSpoilerFree;
  for (const btn of menu.querySelectorAll('[data-dai-menu-dossier]')) {
    btn.onclick = () => openDecisionAiDossier(btn.dataset.daiMenuDossier);
  }
}

export function renderDecisionAiDossier() {
  const modal = $('#dai-dossier');
  if (!modal) return;
  const battle = ui.battle;
  const spec = ui.decisionAi.dossierAgentId
    ? (battle?.decisionAgents ?? []).find(item => item.id === ui.decisionAi.dossierAgentId)
    : null;
  const visible = Boolean(spec);
  if (!visible) ui.decisionAi.dossierAgentId = null;
  modal.hidden = !visible;
  if (!visible) {
    modal.replaceChildren();
    return;
  }
  const profile = spec.profile ?? {};
  const unitNames = spec.unitIds.map(id => findUnit(id, battle)?.name ?? id).join('、');
  const section = (title, body) => (body ? `<div class="dai-dos-sec"><h4>${html(title)}</h4><p>${html(body)}</p></div>` : '');
  const listSection = (title, items) => (Array.isArray(items) && items.length
    ? `<div class="dai-dos-sec"><h4>${html(title)}</h4><ul>${items.map(text => `<li>${html(text)}</li>`).join('')}</ul></div>`
    : '');
  modal.innerHTML = `<div class="settle-dialog glass dai-dossier-dialog" role="dialog" aria-modal="true" aria-labelledby="dai-dos-title">
    <div class="settle-head">
      <h2 id="dai-dos-title">${html(spec.name)} · 角色扮演档案</h2>
      <button type="button" class="settle-close" data-dai-dos-close aria-label="关闭">✕</button>
    </div>
    <div class="dai-dos-meta">管辖单位：${html(unitNames)}（仅注入该独立决策 AI，对其他决策 AI 与裁判隔离）</div>
    ${section('性格与风格', profile.persona)}
    ${section('本场战斗意图', profile.battleGoal)}
    ${listSection('特别关系', profile.relationships)}
    ${listSection('常用语与称呼', profile.catchphrases)}
  </div>`;
  modal.onclick = event => {
    if (event.target === modal) closeDecisionAiDossier();
  };
  modal.querySelector('[data-dai-dos-close]').onclick = closeDecisionAiDossier;
}
