import { SETTLE_REASON_PRESETS, buffIconKey, escapeRegExp, html, icon } from '../icons.js';
import { onMapTextureReady } from '../board/boardStage.js';
import {
  $,
  BATTLE_INTRO_DELAY_MS,
  BATTLE_INTRO_DURATION_MS,
  HEIGHT_MAP_MIN_OPACITY,
  alive,
  canAct,
  currentUnit,
  findUnit,
  fraction,
  hooks,
  isAutoControlled,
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
    return `<button type="button" class="chip ${sideCls}${unit === now ? ' now' : ''}${isNextRound ? ' next-round' : ''}${isSelected ? ' inspected' : ''}"
      data-inspect="${html(unit.id)}" title="${html(unit.name + roundHint)}" aria-label="${html(unit.name)}">${portrait(unit)}${bar('', resource(unit, 'HP'))}</button>`;
  };
  const sepHtml = nextRoundUnits.length > 0
    ? `<span class="round-sep" data-next-round="R${battle.round + 1}" title="第 ${battle.round + 1} 轮开始" aria-hidden="true"></span>`
    : '';
  const label = canAct() ? '你的回合' : isAutoControlled(now) ? 'AI 托管中' : '战斗阶段';
  element.innerHTML = `<div class="ribbon glass"><div class="round"><span>第</span><b>${battle.round}</b><span>轮</span></div>
      ${currentRoundUnits.map(unit => renderChip(unit, false)).join('')}${sepHtml}${nextRoundUnits.map(unit => renderChip(unit, true)).join('')}</div>
    <div class="turn-cap">${html(now?.name ?? battle.title)}${now ? `<small>${label}</small>` : ''}</div>`;
  bindUnitControls(element);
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

export function renderMapTools({ toggleHeightMap, setHeightMapOpacity, setHeightMapShowNearby, toggleViewMode } = {}) {
  const container = $('#map-tools');
  if (!container) return;
  if (!ui.battle) {
    container.replaceChildren();
    return;
  }
  const enabled = ui.heightMap.enabled;
  const is3D = ui.viewMode === 'raised';
  const pct = Math.round(ui.heightMap.opacity * 100);
  const sliderPct = ((pct - HEIGHT_MAP_MIN_OPACITY * 100) / (100 - HEIGHT_MAP_MIN_OPACITY * 100)) * 100;
  // 3D 模式下不显示格子高度数字，故隐藏「显示周边高度」开关；2D 俯视下保留
  const nearbyBtnHtml = is3D
    ? ''
    : `<button type="button" class="hm-nearby${ui.heightMap.showNearby ? ' on' : ''}" data-hm-nearby role="switch" aria-checked="${ui.heightMap.showNearby}">
        <span>显示周边高度</span><i class="hm-switch" aria-hidden="true"></i>
      </button>`;
  const body = enabled
    ? `<div class="hm-body">
        <label class="hm-opacity">
          <span class="hm-opacity-head"><span>不透明度</span><b data-hm-pct>${pct}%</b></span>
          <input type="range" class="hm-slider" data-hm-opacity min="${Math.round(HEIGHT_MAP_MIN_OPACITY * 100)}" max="100" step="1"
            value="${pct}" style="--pct:${sliderPct.toFixed(1)}%" aria-label="高度图不透明度">
        </label>
        ${nearbyBtnHtml}
        <div class="hm-legend" aria-hidden="true">
          <div class="hm-bar"></div>
          <div class="hm-ticks"><span>低 (−)</span><span>0</span><span>(+) 高</span></div>
        </div>
      </div>`
    : '';
  const canSettle = ui.battle.phase !== 'finished' && ui.battle.phase !== 'preparing';
  const settleDisabled = ui.battle.busy || ui.loading || ui.playing;
  const settleBtn = canSettle
    ? `<button type="button" class="settle-trigger glass" data-settle-open${settleDisabled ? ' disabled' : ''} title="打到一半直接按当前状态进入战斗结算">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M5 5h11l-2.2 4L16 13H5"/></svg>
        <span>提前结算</span>
      </button>`
    : '';
  const viewBtn = `<button type="button" class="view3d-toggle glass${is3D ? ' on' : ''}" data-view-toggle aria-pressed="${is3D}" title="${is3D ? '切换回 90° 俯视并回到默认构图（V）' : '切换为 3D 立体视角并自动开启高度图（V）'}">
      ${icon('cube3d')}<span class="ttl">${is3D ? '3D 立体' : '立体视角'}</span><span class="hm-dot" aria-hidden="true"></span><kbd>V</kbd>
    </button>`;
  container.innerHTML = `${settleBtn}${viewBtn}<div class="hm-card glass${enabled ? ' on' : ''}">
    <button type="button" class="hm-toggle" data-hm-toggle aria-pressed="${enabled}">
      ${icon('terrain')}<span class="ttl">高度图</span><span class="hm-dot" aria-hidden="true"></span><kbd>H</kbd>
    </button>${body}</div>`;
  const settleOpenBtn = container.querySelector('[data-settle-open]');
  if (settleOpenBtn) settleOpenBtn.onclick = openSettleModal;
  const viewToggleBtn = container.querySelector('[data-view-toggle]');
  if (viewToggleBtn) viewToggleBtn.onclick = () => (toggleViewMode ?? hooks.toggleViewMode)?.();
  container.querySelector('[data-hm-toggle]').onclick = () => toggleHeightMap?.();
  const nearby = container.querySelector('[data-hm-nearby]');
  if (nearby) nearby.onclick = () => {
    setHeightMapShowNearby?.(!ui.heightMap.showNearby);
    hooks.renderMapTools();
  };
  const slider = container.querySelector('[data-hm-opacity]');
  if (slider) {
    const pctLabel = container.querySelector('[data-hm-pct]');
    slider.addEventListener('input', () => {
      const value = Number(slider.value);
      setHeightMapOpacity?.(value / 100);
      const fillRatio = ((value - Number(slider.min)) / (Number(slider.max) - Number(slider.min))) * 100;
      slider.style.setProperty('--pct', `${fillRatio.toFixed(1)}%`);
      if (pctLabel) pctLabel.textContent = `${value}%`;
    });
  }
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
  };
  bindUnitControls(log);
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
  const button = waitingInitial ? '' : ui.error
    ? '<button type="button" data-refresh-battle>刷新状态</button>'
    : !battle || finished
      ? '<a href="/battle-setup.html">开始战斗</a>'
      : paused ? '<button type="button" data-continue-battle>继续结算</button>' : '';
  panel.innerHTML = `${title ? `<h1>${title}</h1>` : ''}<p role="status">${html(message)}</p>${button}`;
  const refresh = panel.querySelector('[data-refresh-battle]');
  const resume = panel.querySelector('[data-continue-battle]');
  if (refresh) refresh.onclick = () => hooks.requestBattle();
  if (resume) resume.onclick = () => hooks.sendAction({ kind: 'continue' });
}
