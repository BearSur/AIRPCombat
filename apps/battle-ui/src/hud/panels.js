import { SETTLE_REASON_PRESETS, buffIconKey, escapeRegExp, html, icon } from '../icons.js';
import { onMapTextureReady } from '../board/boardStage.js';
import { hasTerrainTintData, isTerrainLayerEnabled, toggleTerrainLayer } from '../board/terrainLayers.js';
import {
  downloadHostBattleLog,
  getHostHandoffState,
  isHostEmbedded,
  sendHostBattleResult,
  syncHostToolbarOffset,
} from '../transport.js';
import {
  $,
  BATTLE_INTRO_DELAY_MS,
  BATTLE_INTRO_DURATION_MS,
  alive,
  canAct,
  currentUnit,
  findUnit,
  fraction,
  hooks,
  isAutoControlled,
  isDecisionAiUnit,
  isPlayer,
  portrait,
  resource,
  ui,
  unitRelation,
} from '../state.js';

let introDelayTimer = null;
let introHideTimer = null;
let introScheduleToken = 0;

export function stopBattleTitleIntro() {
  introScheduleToken += 1;
  clearTimeout(introDelayTimer);
  clearTimeout(introHideTimer);
  introDelayTimer = null;
  introHideTimer = null;
  const layer = $('#battle-intro');
  if (!layer) return;
  layer.hidden = true;
  layer.classList.remove('show');
  layer.replaceChildren();
}

function showBattleTitleIntro(battle) {
  const layer = $('#battle-intro');
  if (!layer || !battle?.title) return;
  if (ui.battle?.battleId !== battle.battleId || ui.battle?.phase === 'finished') return;
  const title = String(battle.title).trim();
  if (!title) return;
  const mapTitle = battle.map?.title ? `${battle.map.title} · 遭遇战` : '遭遇战';
  layer.innerHTML = `<div class="battle-intro-scrim"></div>
    <div class="battle-intro-box">
      <div class="battle-intro-rule"></div>
      <div class="battle-intro-kicker">${html(mapTitle)}</div>
      <div class="battle-intro-title">${html(title)}</div>
      <div class="battle-intro-rule"></div>
    </div>`;
  layer.onclick = stopBattleTitleIntro;
  layer.hidden = false;
  void layer.offsetWidth;
  layer.classList.add('show');
  introHideTimer = setTimeout(stopBattleTitleIntro, BATTLE_INTRO_DURATION_MS);
}

export function playBattleTitleIntro(battle) {
  if (!battle?.title) return;
  stopBattleTitleIntro();
  const token = introScheduleToken;
  let started = false;
  const startCountdown = () => {
    if (started || token !== introScheduleToken) return;
    started = true;
    introDelayTimer = setTimeout(() => {
      if (token !== introScheduleToken) return;
      showBattleTitleIntro(battle);
    }, BATTLE_INTRO_DELAY_MS);
  };
  onMapTextureReady(startCountdown);
}

export function bar(kind, hp) {
  return `<div class="bar ${kind}"><i style="--v:${fraction(hp)}"></i></div>`;
}

export function bindUnitControls(container) {
  for (const element of container.querySelectorAll('[data-inspect]')) {
    const unitId = element.dataset.inspect;
    element.onclick = () => hooks.inspectUnitInDock(unitId);
  }
}

export function autoControlButtonHtml(unit, compact = false) {
  if (!isPlayer(unit) || !alive(unit) || ui.battle?.phase === 'finished') return '';
  const enabled = isAutoControlled(unit);
  const label = enabled ? '托管中' : compact ? 'AI' : 'AI 托管';
  const title = enabled ? `点击取消 ${unit.name} 的 AI 托管，恢复手动操控` : `点击让 AI 接管 ${unit.name} 的行动`;
  return `<button type="button" class="auto-toggle${enabled ? ' on' : ''}${compact ? ' compact' : ''}" data-auto-toggle="${html(unit.id)}" aria-pressed="${enabled}" title="${html(title)}"><i class="auto-dot" aria-hidden="true"></i><span>${label}</span></button>`;
}

export function bindAutoControlButtons(container) {
  for (const button of container.querySelectorAll('[data-auto-toggle]')) {
    button.onclick = event => {
      event.stopPropagation();
      const unitId = button.dataset.autoToggle;
      const unit = findUnit(unitId);
      if (!unit) return;
      void hooks.toggleUnitAutoControl(unitId, !isAutoControlled(unit));
    };
  }
}

export function renderInitiative() {
  const element = $('#initiative');
  if (!element) return;
  const { battle } = ui;
  if (!battle) {
    element.replaceChildren();
    return;
  }
  const now = currentUnit();
  const order = battle.turnOrder.map(id => findUnit(id)).filter(Boolean);
  const start = Math.max(0, order.indexOf(now));
  const currentRoundUnits = order.slice(start);
  const nextRoundUnits = order.slice(0, start);
  const renderChip = (unit, isNextRound) => {
    const relation = unitRelation(unit);
    const sideCls = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally-ai' : 'ally';
    const roundHint = battle.round > 0 ? `（第 ${isNextRound ? battle.round + 1 : battle.round} 轮）` : '';
    const isSelected = Boolean(ui.dockOpen && (unit.id === ui.selectedUnitId || unit.id === ui.dockInspectId));
    const daiPipHtml = isDecisionAiUnit(unit, battle) ? '<i class="dai-pip" aria-hidden="true"></i>' : '';
    return `<button type="button" class="chip ${sideCls}${unit === now ? ' now' : ''}${isNextRound ? ' next-round' : ''}${isSelected ? ' inspected' : ''}"
      data-inspect="${html(unit.id)}" title="${html(unit.name + roundHint)}" aria-label="${html(unit.name)}">${portrait(unit)}${daiPipHtml}${bar('', resource(unit, 'HP'))}</button>`;
  };
  const sepHtml = nextRoundUnits.length > 0
    ? `<span class="round-sep" data-next-round="R${battle.round + 1}" title="第 ${battle.round + 1} 轮开始" aria-hidden="true"></span>`
    : '';
  const label = canAct() ? '你的回合' : isAutoControlled(now) ? 'AI 托管中' : '战斗阶段';
  const daiCapTag = now && !isPlayer(now, battle) && battle.decisionAiEnabled
    ? `<span class="dai-cap-tag">${isDecisionAiUnit(now, battle) ? '独立决策' : '裁判托管'}</span>`
    : '';
  element.innerHTML = `<div class="ribbon glass"><div class="round"><span>第</span><b>${battle.round}</b><span>轮</span></div>
      ${currentRoundUnits.map(unit => renderChip(unit, false)).join('')}${sepHtml}${nextRoundUnits.map(unit => renderChip(unit, true)).join('')}</div>
    <div class="turn-cap">${html(now?.name ?? battle.title)}${now ? `<small>${label}</small>` : ''}${daiCapTag}</div>`;
  bindUnitControls(element);
  syncMapToolsLayout();
}

export function renderParty() {
  const element = $('#party');
  if (!element) return;
  const players = (ui.battle?.units ?? []).filter(unit => isPlayer(unit));
  element.innerHTML = players.map((unit, unitIndex) => {
    const hp = resource(unit, 'HP');
    const hpRatio = fraction(hp);
    const lostPct = Number(((1 - hpRatio) * 100).toFixed(2));
    const isNow = unit === currentUnit();
    const isAlive = alive(unit);
    const isInspected = Boolean(ui.dockOpen && (unit.id === ui.selectedUnitId || unit.id === ui.dockInspectId));
    const isAuto = isAutoControlled(unit);
    const visibleBuffs = unit.buffs.slice(0, 8);
    const extraBuffs = unit.buffs.length - visibleBuffs.length;
    const buffsHtml = unit.buffs.length
      ? `<div class="party-buffs">${visibleBuffs.map((buff, buffIndex) => {
        const badge = buff.category === 'passive'
          ? (buff.stacks > 1 ? `×${buff.stacks}` : undefined)
          : buff.remainingRounds;
        const badgeHtml = badge == null ? '' : `<sup>${html(badge)}</sup>`;
        return `<span class="party-buff${buff.category === 'passive' ? ' passive' : buff.category === 'debuff' ? ' bad' : ''}" data-party-unit="${unitIndex}" data-party-buff="${buffIndex}" title="${html(buff.name)}">${icon(buffIconKey(buff))}${badgeHtml}</span>`;
      }).join('')}${extraBuffs > 0 ? `<span class="party-buff more">+${extraBuffs}</span>` : ''}</div>`
      : '';
    return `<div class="party-row${isNow ? ' now' : ''}${isAlive ? '' : ' down'}${isAuto ? ' auto-ai' : ''}">
      <button type="button" class="party-card${isNow ? ' now' : ''}${isInspected ? ' inspected' : ''}${isAlive ? '' : ' down'}${isAuto ? ' auto-ai' : ''}" data-inspect="${html(unit.id)}" aria-label="${html(unit.name)}">
        <div class="party-frame" style="--lost-pct:${lostPct}">
          ${portrait(unit)}
          ${lostPct > 0 && isAlive ? '<div class="dmg-wash" aria-hidden="true"></div>' : ''}
        </div>
      </button>
      <div class="party-aside">
        <div class="party-head">
          <span class="party-nm">${html(unit.name)}</span>
          ${autoControlButtonHtml(unit, true)}
        </div>
        ${buffsHtml}
      </div>
    </div>`;
  }).join('');
  bindUnitControls(element);
  bindAutoControlButtons(element);
  for (const badge of element.querySelectorAll('[data-party-buff]')) {
    const unit = players[Number(badge.dataset.partyUnit)];
    const buff = unit?.buffs[Number(badge.dataset.partyBuff)];
    if (!buff) continue;
    badge.onmouseenter = () => hooks.showTip(badge, buff);
    badge.onmouseleave = hooks.hideTip;
    badge.onclick = event => {
      event.stopPropagation();
      hooks.inspectUnitInDock(unit.id, { tab: 'buffs', allowDeselect: false });
    };
  }
}

export function openSettleModal() {
  if (!ui.battle || ui.battle.phase === 'finished' || ui.battle.phase === 'preparing') return;
  if (ui.battle.busy || ui.loading || ui.playing) return;
  ui.settleOpen = true;
  renderSettleModal();
  const input = $('#settle-modal textarea');
  if (input) input.focus();
}

export function closeSettleModal() {
  if (!ui.settleOpen) return;
  ui.settleOpen = false;
  renderSettleModal();
}

export function confirmEarlySettle() {
  if (!ui.battle || ui.battle.phase === 'finished' || ui.battle.phase === 'preparing' || ui.battle.busy || ui.loading || ui.playing) return;
  const reason = ui.settleReason.trim();
  ui.settleOpen = false;
  ui.settleReason = '';
  renderSettleModal();
  hooks.sendAction(reason ? { kind: 'settle', reason } : { kind: 'settle' });
}

export function renderSettleModal() {
  const modal = $('#settle-modal');
  if (!modal) return;
  const visible = Boolean(ui.settleOpen && ui.battle && ui.battle.phase !== 'finished' && ui.battle.phase !== 'preparing');
  if (!visible) ui.settleOpen = false;
  modal.hidden = !visible;
  if (!visible) {
    modal.replaceChildren();
    return;
  }
  const presets = SETTLE_REASON_PRESETS.map(text =>
    `<button type="button" class="settle-chip${ui.settleReason.trim() === text ? ' on' : ''}" data-settle-preset="${html(text)}">${html(text)}</button>`).join('');
  modal.innerHTML = `<div class="settle-dialog glass" role="dialog" aria-modal="true" aria-labelledby="settle-title">
    <div class="settle-head">
      <h2 id="settle-title">提前结算战斗</h2>
      <button type="button" class="settle-close" data-settle-cancel aria-label="关闭">✕</button>
    </div>
    <p class="settle-desc">立即按当前战场状态结束战斗并生成战报，保留各单位此刻的血量、资源与状态，不会强行判定胜负。</p>
    <div class="settle-presets">${presets}</div>
    <label class="settle-field">
      <span>结算原因（可选）</span>
      <textarea class="settle-input" rows="2" maxlength="120" placeholder="例如：双方达成停战协议 / 掩护撤离成功">${html(ui.settleReason)}</textarea>
    </label>
    <div class="settle-actions">
      <button type="button" class="settle-btn" data-settle-cancel>取消</button>
      <button type="button" class="settle-btn primary" data-settle-confirm>确认结算</button>
    </div>
  </div>`;
  modal.onclick = event => {
    if (event.target === modal) closeSettleModal();
  };
  for (const btn of modal.querySelectorAll('[data-settle-cancel]')) {
    btn.onclick = closeSettleModal;
  }
  const textarea = modal.querySelector('textarea');
  const syncPresetHighlight = () => {
    const trimmed = ui.settleReason.trim();
    for (const chip of modal.querySelectorAll('[data-settle-preset]')) {
      chip.classList.toggle('on', chip.dataset.settlePreset === trimmed);
    }
  };
  textarea.oninput = () => {
    ui.settleReason = textarea.value;
    syncPresetHighlight();
  };
  textarea.onkeydown = event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      confirmEarlySettle();
    }
  };
  for (const chip of modal.querySelectorAll('[data-settle-preset]')) {
    chip.onclick = () => {
      ui.settleReason = chip.dataset.settlePreset;
      textarea.value = ui.settleReason;
      syncPresetHighlight();
      textarea.focus();
    };
  }
  modal.querySelector('[data-settle-confirm]').onclick = confirmEarlySettle;
}

export function syncMapToolsLayout() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const root = document.documentElement;
  root.style.removeProperty('--map-tools-top');
  root.style.removeProperty('--map-tools-right');
  root.style.setProperty('--map-tools-clearance', '64px');
  delete root.dataset.mapToolsWrapped;
  delete root.dataset.mapToolsNearRight;
  syncHostToolbarOffset({ wrapped: false, top: 16, right: window.innerWidth <= 560 ? 8 : 14 });
}

function renderStandaloneTopTriggers() {
  if (typeof document === 'undefined') return;
  const hud = $('#hud');
  if (!hud) return;
  const showDecisionAi = Boolean(
    !isHostEmbedded()
    && ui.battle?.decisionAiEnabled
    && ui.battle.phase !== 'preparing',
  );
  const showAssistant = Boolean(
    !isHostEmbedded()
    && ui.battle?.assistantEnabled
    && ui.battle.phase !== 'preparing',
  );
  let wrap = $('#standalone-top-triggers');
  if (!showDecisionAi && !showAssistant) {
    wrap?.remove();
    return;
  }
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'standalone-top-triggers';
    wrap.className = 'standalone-top-triggers';
    hud.append(wrap);
  }

  let bearBtn = $('#bear-top-trigger');
  if (!showAssistant) {
    bearBtn?.remove();
  } else {
    if (!bearBtn) {
      bearBtn = document.createElement('button');
      bearBtn.type = 'button';
      bearBtn.id = 'bear-top-trigger';
      bearBtn.className = 'dai-top-trigger glass';
      wrap.prepend(bearBtn);
    }
    const hidden = Boolean(ui.assistant.hidden);
    bearBtn.classList.toggle('on', !hidden);
    bearBtn.setAttribute('aria-pressed', String(!hidden));
    bearBtn.title = hidden ? '显示小熊战术副官' : '收起小熊战术副官';
    bearBtn.innerHTML = `${icon('paw')}<span>${hidden ? '显示小熊' : '隐藏小熊'}</span>`;
    bearBtn.onclick = event => {
      event.stopPropagation();
      hooks.toggleBearHidden();
    };
  }

  let daiBtn = $('#dai-top-trigger');
  if (!showDecisionAi) {
    daiBtn?.remove();
  } else {
    if (!daiBtn) {
      daiBtn = document.createElement('button');
      daiBtn.type = 'button';
      daiBtn.id = 'dai-top-trigger';
      daiBtn.className = 'dai-top-trigger glass';
      wrap.append(daiBtn);
    }
    const activeCount = (ui.battle.decisionAiUnitIds ?? []).length;
    daiBtn.classList.toggle('on', ui.decisionAi.menuOpen || activeCount > 0);
    daiBtn.setAttribute('aria-expanded', String(ui.decisionAi.menuOpen));
    daiBtn.innerHTML = `${icon('decisionAi')}<span>独立决策</span>${activeCount > 0 ? `<span class="mt-badge">${html(activeCount)}</span>` : ''}`;
    daiBtn.onclick = event => {
      event.stopPropagation();
      hooks.toggleDecisionAiMenu();
    };
  }
}

export function renderMapTools({ toggleHeightMap, toggleViewMode } = {}) {
  const container = $('#map-tools');
  if (!container) return;
  if (!ui.battle) {
    container.replaceChildren();
    renderStandaloneTopTriggers();
    syncMapToolsLayout();
    return;
  }
  const is3D = ui.viewMode === 'raised';
  const heightOn = ui.heightMap.enabled;
  const hasSurface = hasTerrainTintData(ui.battle);
  const surfaceOn = isTerrainLayerEnabled();
  const canSettle = ui.battle.phase !== 'finished' && ui.battle.phase !== 'preparing';
  const settleDisabled = ui.battle.busy || ui.loading || ui.playing;
  const checkpoints = Array.isArray(ui.battle.checkpoints) ? ui.battle.checkpoints : [];
  const canTimeline = checkpoints.length > 0 && ui.battle.phase !== 'preparing';

  const items = [
    {
      attr: 'data-hm-toggle',
      iconKey: 'terrain',
      label: '显示高度',
      kbd: 'H',
      toggle: true,
      on: heightOn,
    },
  ];
  if (hasSurface) {
    items.push({
      attr: 'data-surface-toggle',
      iconKey: 'surface',
      label: '显示材质',
      kbd: 'T',
      toggle: true,
      on: surfaceOn,
    });
  }
  items.push({
    attr: 'data-view-toggle',
    iconKey: 'cube3d',
    label: '3D立体',
    kbd: 'V',
    toggle: true,
    on: is3D,
  });
  if (canTimeline) {
    items.push({
      attr: 'data-timeline-open',
      iconKey: 'rewind',
      label: '时间回溯',
      badge: checkpoints.length > 0 ? checkpoints.length : 0,
      kbd: '',
      toggle: false,
      on: ui.timeline.open,
      disabled: ui.timeline.shattering,
      extraCls: 'sl-trigger',
    });
  }
  if (canSettle) {
    items.push({
      attr: 'data-settle-open',
      iconKey: 'flag',
      label: '提前结算',
      kbd: '',
      toggle: false,
      disabled: settleDisabled,
      extraCls: 'is-settle',
    });
  }

  container.setAttribute('role', 'toolbar');
  container.setAttribute('aria-label', '战场视图与控制');
  container.innerHTML = items.map(item => {
    const statusText = item.toggle ? (item.on ? '开' : '关') : '';
    const ariaLabel = item.toggle
      ? `${item.label}（${statusText}${item.kbd ? `，快捷键 ${item.kbd}` : ''}）`
      : item.label;
    const pressedAttr = item.toggle ? ` aria-pressed="${item.on}"` : '';
    const disabledAttr = item.disabled ? ' disabled' : '';
    const cls = ['mt-btn', 'glass', item.on ? 'on' : '', item.extraCls || ''].filter(Boolean).join(' ');
    const dotHtml = item.toggle ? '<span class="hm-dot" aria-hidden="true"></span>' : '';
    const kbdHtml = item.kbd ? `<kbd>${item.kbd}</kbd>` : '';
    const badgeHtml = item.badge ? `<span class="mt-badge">${html(item.badge)}</span>` : '';
    return `<button type="button" class="${cls}" ${item.attr}${pressedAttr}${disabledAttr} aria-label="${html(ariaLabel)}">
      ${icon(item.iconKey)}<span class="mt-lbl">${html(item.label)}</span>${dotHtml}${kbdHtml}${badgeHtml}
    </button>`;
  }).join('');

  const viewToggleBtn = container.querySelector('[data-view-toggle]');
  if (viewToggleBtn) viewToggleBtn.onclick = () => (toggleViewMode ?? hooks.toggleViewMode)?.();
  const hmToggleBtn = container.querySelector('[data-hm-toggle]');
  if (hmToggleBtn) hmToggleBtn.onclick = () => toggleHeightMap?.();
  const surfaceToggleBtn = container.querySelector('[data-surface-toggle]');
  if (surfaceToggleBtn) surfaceToggleBtn.onclick = () => toggleTerrainLayer();
  const timelineOpenBtn = container.querySelector('[data-timeline-open]');
  if (timelineOpenBtn) timelineOpenBtn.onclick = () => hooks.toggleTimeline();
  const settleOpenBtn = container.querySelector('[data-settle-open]');
  if (settleOpenBtn) settleOpenBtn.onclick = openSettleModal;

  renderStandaloneTopTriggers();
  syncMapToolsLayout();
}

function unitRefBadge(unit) {
  const relation = unitRelation(unit);
  const side = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally-ai' : 'ally';
  return `<button type="button" class="unit-ref ${side}" data-inspect="${html(unit.id)}">${html(unit.name)}</button>`;
}

function highlightNarrationFragment(rawFragment) {
  let out = html(rawFragment);
  out = out.replace(/【([^】]+)】/g, '<span class="lg-skill">【$1】</span>');
  out = out.replace(/「([^」]+)」/g, '<span class="lg-buff">「$1」</span>');
  out = out.replace(/（暴击[！!]?）|暴击[！!]?/g, '<span class="lg-crit">$&</span>');
  out = out.replace(/(护盾吸收了?\s*\d+\s*点伤害|(?:赋予|获得|叠加)了?\s*\d+\s*点护盾)/g, '<span class="lg-shield">$1</span>');
  out = out.replace(/(恢复了?\s*\d+\s*点(?:生命值|法力值|体力值|HP|MP|SP)|治疗了?\s*\d+\s*点(?:生命值|HP)?)/g, '<span class="lg-heal">$1</span>');
  out = out.replace(/(造成|受到|承受|反伤)\s*(\d+\s*点[\u4e00-\u9fa5A-Za-z]{0,6}伤害)/g, '$1 <span class="lg-dmg">$2</span>');
  out = out.replace(/(但未命中|未命中|闪避了)/g, '<span class="lg-miss">$1</span>');
  out = out.replace(/(倒下了|阵亡|击败)/g, '<span class="lg-down">$1</span>');
  return out;
}

function formatNarrationText(rawText) {
  const text = String(rawText ?? '');
  const units = ui.battle?.units ?? [];
  if (!units.length) return highlightNarrationFragment(text);
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const sortedIds = [...byId.keys()].sort((a, b) => b.length - a.length);
  const idAlt = sortedIds.map(escapeRegExp).join('|');
  const pattern = new RegExp(`\\[\\[([^\\]]+)\\]\\]|(?<![A-Za-z0-9_])(${idAlt})(?![A-Za-z0-9_])`, 'g');
  let cursor = 0;
  let result = '';
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    result += highlightNarrationFragment(text.slice(cursor, start));
    const unitId = match[1] ?? match[2];
    const unit = byId.get(unitId);
    result += unit ? unitRefBadge(unit) : highlightNarrationFragment(match[0]);
    cursor = start + match[0].length;
  }
  result += highlightNarrationFragment(text.slice(cursor));
  return result;
}

export function renderLog() {
  const log = $('#log');
  if (!log) return;
  const { battle } = ui;
  if (!battle) {
    log.replaceChildren();
    log.className = '';
    return;
  }
  const entries = battle.narrations.slice(ui.logOpen ? -60 : -5);
  let lastRound = null;
  const rows = [];
  for (const raw of entries) {
    const entry = typeof raw === 'string' ? { text: raw, tone: 'normal' } : raw;
    if (Number.isInteger(entry.round) && entry.round > 0 && entry.round !== lastRound) {
      lastRound = entry.round;
      rows.push(`<div class="le-round-tag">第 ${entry.round} 轮</div>`);
    }
    const actor = entry.actorId ? findUnit(entry.actorId) : null;
    const toneClass = entry.tone && entry.tone !== 'normal' ? ` t-${entry.tone}` : '';
    const actorRelation = actor ? unitRelation(actor) : '';
    const whoCls = actorRelation === 'foe' ? ' foe' : actorRelation === 'ally-ai' ? ' ally-ai' : '';
    const whoHtml = actor
      ? `<span class="who${whoCls}">${portrait(actor)}</span>`
      : `<i class="who mark">${icon('spark')}</i>`;
    rows.push(`<div class="le${toneClass}">${whoHtml}<span class="tx">${formatNarrationText(entry.text)}</span></div>`);
  }
  log.className = `glass${ui.logOpen ? ' open' : ''}`;
  log.innerHTML = `<button type="button" class="log-h" aria-expanded="${ui.logOpen}">
    <span class="ttl">${icon('scroll')}战斗记录</span><small>${battle.narrations.length} 条</small>${icon('chevR')}</button><div class="log-b">${rows.join('')}</div>`;
  const body = log.querySelector('.log-b');
  body.scrollTop = body.scrollHeight;
  log.querySelector('.log-h').onclick = () => {
    ui.logOpen = !ui.logOpen;
    renderLog();
    hooks.syncBearGeometry?.();
  };
  bindUnitControls(log);
  hooks.syncBearGeometry?.();
}

export function renderBattleStatus() {
  const panel = $('#battle-status');
  if (!panel) return;
  const { battle } = ui;
  const error = ui.error || battle?.error;
  const waitingInitial = ui.loading && !battle;
  const finished = battle?.phase === 'finished';
  const paused = battle && !battle.needsPlayerInput && !finished && !battle.busy && !ui.playing && !ui.ai.active;
  panel.classList.toggle('center', !battle || finished);
  panel.hidden = Boolean(battle && !error && !waitingInitial && !finished && !paused);
  if (panel.hidden) return;
  const title = finished ? '战斗结束' : '';
  const message = error || (waitingInitial ? '正在读取战斗…'
    : finished ? battle.endReason : paused ? '战斗已暂停。' : '');
  const canRewind = Boolean(battle?.checkpoints?.length) && !waitingInitial;
  const rewindBtn = canRewind
    ? '<button type="button" class="status-rewind" data-open-timeline>时溯回档</button>'
    : '';
  let button = '';
  if (!waitingInitial) {
    if (ui.error) {
      button = '<button type="button" data-refresh-battle>刷新状态</button>';
    } else if (finished && isHostEmbedded()) {
      const downloaded = ui.battleLogDownloadedId === battle.battleId;
      const hostState = getHostHandoffState();
      if (!downloaded) {
        button = '<button type="button" class="status-download" data-download-battle-log>下载日志</button>';
      } else if (!hostState || hostState.handoff !== 'done') {
        const sendLabel = hostState?.handoff === 'posted' ? '重试生成战斗描述' : '生成战斗描述';
        const disabledAttr = hostState?.busy ? ' disabled' : '';
        button = `<button type="button" class="status-send" data-send-battle-result${disabledAttr}>${sendLabel}</button>`;
      } else {
        button = '<button type="button" class="status-download" data-download-battle-log>再次下载日志</button>';
      }
    } else if (!battle || finished) {
      button = '<a href="/battle-setup.html">开始战斗</a>';
    } else if (paused) {
      button = '<button type="button" data-continue-battle>继续结算</button>';
    }
  }
  const actionsHtml = (button || rewindBtn)
    ? `<div class="status-actions">${rewindBtn}${button}</div>`
    : '';
  panel.innerHTML = `${title ? `<h1>${title}</h1>` : ''}<p role="status">${html(message)}</p>${actionsHtml}`;
  const refresh = panel.querySelector('[data-refresh-battle]');
  const resume = panel.querySelector('[data-continue-battle]');
  const rewind = panel.querySelector('[data-open-timeline]');
  const downloadBtn = panel.querySelector('[data-download-battle-log]');
  const sendBtn = panel.querySelector('[data-send-battle-result]');
  if (refresh) refresh.onclick = () => hooks.requestBattle();
  if (resume) resume.onclick = () => hooks.sendAction({ kind: 'continue' });
  if (rewind) rewind.onclick = () => hooks.openTimeline();
  if (downloadBtn) downloadBtn.onclick = () => {
    if (downloadHostBattleLog()) {
      ui.battleLogDownloadedId = battle?.battleId ?? '__downloaded__';
      renderBattleStatus();
    }
  };
  if (sendBtn) sendBtn.onclick = () => {
    sendHostBattleResult();
  };
}
