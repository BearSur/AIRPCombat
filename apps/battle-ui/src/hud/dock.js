import {
  BUFF_CATEGORIES,
  BUFF_SOURCES,
  DEFAULT_ICONS,
  ICONS,
  REACTION_POLICY_META,
  REACTION_POLICY_ORDER,
  STANDARD_RESOURCES,
  STATS,
  TABS,
  buffIconKey,
  clamp,
  html,
  icon,
  own,
} from '../icons.js';
import {
  $,
  DOCK_MAX_COLS,
  DOCK_MIN_COLS,
  DOCK_ROWS,
  activeControlUnit,
  alive,
  canAct,
  currentUnit,
  findUnit,
  fraction,
  hooks,
  isAutoControlled,
  isPlayer,
  portrait,
  resetSelectedAction,
  resource,
  ui,
  unitRelation,
} from '../state.js';
import {
  actionAvailable,
  actionUnavailableReason,
  canDelayTurn,
  delayTurnUnavailableReason,
  isDirectionalTargeting,
  isMultiTarget,
  multiTargetKey,
  resolveJumpPreview,
  resolveMovePreview,
  resolveSelectedAction,
  targetingLabel,
} from '../targeting.js';
import {
  clearMapIntents,
  returnToActiveUnit,
  toggleUnitSelection,
} from '../selection.js';
import { autoControlButtonHtml, bindAutoControlButtons } from './panels.js';
import { bindDecisionAiDockControls, decisionAiDockControlsHtml } from './decisionAi.js';

export function showTip(element, entry, options) {
  const tip = $('#tip');
  if (!tip) return;
  tip.innerHTML = slotTip(entry, options);
  const bounds = element.getBoundingClientRect();
  tip.classList.add('on');
  tip.style.left = `${clamp(bounds.left + (bounds.width - tip.offsetWidth) / 2, 8, innerWidth - tip.offsetWidth - 8)}px`;
  const preferTop = bounds.top - tip.offsetHeight - 10;
  tip.style.top = `${preferTop >= 8 ? preferTop : Math.min(innerHeight - tip.offsetHeight - 8, bounds.bottom + 10)}px`;
}

export function hideTip() {
  $('#tip')?.classList.remove('on');
}

export function renderMedal(unit, isInspecting = false) {
  const hp = resource(unit, 'HP');
  const hpRatio = fraction(hp);
  const lostPct = Number(((1 - hpRatio) * 100).toFixed(2));
  const isAlive = alive(unit);
  const relation = unitRelation(unit);
  const badgeLabel = relation === 'foe' ? '查看中 · 敌方'
    : relation === 'ally-ai' ? '查看中 · AI 友军' : '查看中 · 可控友军';
  const badgeCls = relation === 'foe' ? ' foe' : relation === 'ally-ai' ? ' ally-ai' : '';
  const badgeHtml = isInspecting ? `<span class="inspect-badge${badgeCls}">${badgeLabel}</span>` : '';
  const levelHtml = Number.isInteger(unit.level) && unit.level > 0
    ? `<span class="lvl" title="等级 ${unit.level}">${unit.level}</span>`
    : '';
  const shield = resource(unit, 'SHIELD');
  const shieldHtml = shield.current > 0
    ? `<span class="shield-badge" data-resource="SHIELD" title="临时护盾 ${shield.current}（优先吸收直接伤害）">${icon('shield')}<span>${shield.current}</span></span>`
    : '';
  const morphHtml = unit.transformed
    ? `<span class="morph-medal-badge" title="当前处于变身形态">${icon('spark')}<span>变身</span></span>`
    : '';
  return `<div class="medal">
    <div class="medal-frame${isAlive ? '' : ' down'}${unit.transformed ? ' transformed' : ''}" style="--lost-pct:${lostPct}">
      ${portrait(unit)}
      ${lostPct > 0 && isAlive ? '<div class="dmg-wash" aria-hidden="true"></div>' : ''}
    </div>${levelHtml}${shieldHtml}${morphHtml}${badgeHtml}</div>`;
}

export function renderResources(unit, movePreview = null) {
  const hp = resource(unit, 'HP');
  const mp = resource(unit, 'MP');
  const sp = resource(unit, 'SP');
  const action = resource(unit, 'ACTION');
  const bonusAction = resource(unit, 'BONUS_ACTION');
  const reaction = resource(unit, 'REACTION');
  const move = resource(unit, 'MOVE');
  const previewCost = movePreview?.reachable && movePreview.moveCost > 0
    ? Math.min(move.current, movePreview.moveCost)
    : 0;
  const totalRatio = fraction(move);
  const remainRatio = move.max > 0 ? clamp((move.current - previewCost) / move.max, 0, 1) : 0;
  const ghostRatio = Math.max(0, totalRatio - remainRatio);
  const moveValueHtml = previewCost > 0
    ? `${move.current}<em class="mv-cost${movePreview?.hasDanger ? ' is-warn' : ''}">-${previewCost}</em><span>/${move.max}</span>`
    : `${move.current}<span>/${move.max}</span>`;
  const moveBarHtml = previewCost > 0
    ? `<div class="bar mv-bar is-preview${movePreview?.hasDanger ? ' is-warn' : ''}" aria-label="移动力 ${move.current} 预扣 ${previewCost} / ${move.max}"><i class="mv-remain" style="--v:${remainRatio}"></i><i class="mv-ghost" style="--from:${remainRatio};--w:${ghostRatio}"></i></div>`
    : `<div class="bar mv-bar"><i class="mv-remain" style="--v:${totalRatio}"></i></div>`;
  const meter = (kind, value) => `<div class="${kind.toLowerCase()}" data-resource="${kind}"><small>${kind}</small><b>${value.current}</b><span>/ ${value.max}</span></div>`;
  const ecoCount = value => (value.max > 1 ? `${value.current}<span>/${value.max}</span>` : `${value.current}`);
  return `<div class="info">
    <div class="nm-row"><div class="nm" title="${html(unit.name)}">${html(unit.name)}</div>${autoControlButtonHtml(unit, true)}${decisionAiDockControlsHtml(unit)}</div>
    <div class="res">${meter('HP', hp)}${meter('MP', mp)}${meter('SP', sp)}</div>
    <div class="eco">
      <div class="e${action.current <= 0 ? ' used' : ''}"><span>动作</span><b data-resource="ACTION">${ecoCount(action)}</b></div>
      <div class="e${bonusAction.current <= 0 ? ' used' : ''}"><span>附赠</span><b data-resource="BONUS_ACTION">${ecoCount(bonusAction)}</b></div>
      <div class="e react${reaction.current <= 0 ? ' used' : ''}"><span>反应</span><b data-resource="REACTION">${ecoCount(reaction)}</b></div>
    </div>
    <div class="mv"><div class="mv-head"><span>移动力</span><b data-resource="MOVE">${moveValueHtml}</b></div>${moveBarHtml}</div>
  </div>`;
}

export function extraResourceSlots(unit) {
  return Object.entries(unit.resources)
    .filter(([key]) => !STANDARD_RESOURCES.has(key))
    .map(([key, value]) => ({ ...value, key, extraResource: true }));
}

/**
 * 按当前视口宽度计算技能/状态网格列数：
 * 角色数值区域始终优先保证宽度，剩余空间不足时减少每页列数并自动分页。
 */
export function computeDockCols(viewportWidth = globalThis.innerWidth || 1280) {
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  if (width >= 1060) return DOCK_MAX_COLS;
  if (width <= 680) {
    const dockWidth = Math.max(260, width - 16);
    const deckAvail = dockWidth - 18;
    return clamp(Math.floor((deckAvail - 56) / 54), DOCK_MIN_COLS, 8);
  }
  const dockWidth = Math.min(1020, Math.max(320, width - 20));
  const deckAvail = dockWidth - 266;
  return clamp(Math.floor((deckAvail - 48) / 54), DOCK_MIN_COLS, DOCK_MAX_COLS);
}

export function unitReactionSlots(unit) {
  return Array.isArray(unit?.reactions) ? unit.reactions : [];
}

export function unitActiveSkills(unit) {
  const skills = Array.isArray(unit?.skills) ? unit.skills : [];
  const reactionSkillIds = new Set(unitReactionSlots(unit).map(entry => entry.skillId).filter(Boolean));
  return reactionSkillIds.size > 0
    ? skills.filter(skill => !reactionSkillIds.has(skill.id))
    : skills;
}

export function deckSlots(unit, extraResources, cols = computeDockCols()) {
  const safeCols = clamp(cols, DOCK_MIN_COLS, DOCK_MAX_COLS);
  const pageSize = safeCols * DOCK_ROWS;
  ui.dockCols = safeCols;
  const slots = ui.tab === 'buffs' ? [
    ...STATS.map(([key, label]) => ({ stat: label, value: unit.stats[key] })),
    ...extraResources,
    ...unit.buffs.filter(buff => buff.category === 'passive'),
    ...unit.buffs.filter(buff => buff.category !== 'passive'),
  ] : ui.tab === 'skills' ? unitActiveSkills(unit)
    : ui.tab === 'reactions' ? unitReactionSlots(unit)
      : (unit[ui.tab] ?? []);
  ui.pages = Math.max(1, Math.ceil(slots.length / pageSize));
  ui.page = clamp(ui.page, 0, ui.pages - 1);
  const visible = slots.slice(ui.page * pageSize, (ui.page + 1) * pageSize);
  while (visible.length < pageSize) visible.push(null);
  return visible;
}

export function canToggleReactionPolicy(unit, state = ui) {
  return Boolean(isPlayer(unit, state.battle)
    && !state.loading
    && !state.playing
    && !state.battle?.busy
    && state.battle?.phase !== 'finished');
}

export function slotHTML(entry, index, unit, isInspecting = false) {
  if (!entry) return '<div class="slot empty"></div>';
  if (entry.stat) return `<div class="slot stat"><small>${entry.stat}</small><b>${entry.value}</b></div>`;
  if (entry.extraResource) {
    return `<div class="slot readonly extra-resource" data-slot="${index}" data-resource="${html(entry.key)}" tabindex="0" aria-label="${html(entry.name)}">
      <span class="nm">${html(entry.name)}</span><b>${entry.current}/${entry.max}</b></div>`;
  }
  if (ui.tab === 'reactions') {
    const policy = own(REACTION_POLICY_META, entry.policy) ? entry.policy : 'auto';
    const meta = REACTION_POLICY_META[policy];
    const iconKey = own(ICONS, entry.iconKey) ? entry.iconKey : DEFAULT_ICONS.reactions;
    const isPlayerUnit = isPlayer(unit);
    const canToggle = canToggleReactionPolicy(unit);
    const classes = `slot react-slot p-${policy}${isPlayerUnit ? (canToggle ? '' : ' locked') : ' readonly'}`;
    const content = `${icon(iconKey)}<span class="nm">${html(entry.name)}</span><span class="rp-badge">${meta.short}</span>`;
    if (isPlayerUnit) {
      return `<button type="button" class="${classes}" data-slot="${index}" data-icon-key="${html(iconKey)}" data-reaction-id="${html(entry.id)}" data-reaction-policy="${policy}"
        aria-label="${html(entry.name)}（当前策略：${meta.full}${canToggle ? '，点击切换' : '，结算中暂不可切换'}）"${canToggle ? '' : ' disabled'}>${content}</button>`;
    }
    return `<div class="${classes}" data-slot="${index}" data-icon-key="${html(iconKey)}" tabindex="0" aria-label="${html(entry.name)}">${content}</div>`;
  }
  const isEquipment = ui.tab === 'equipments';
  const isBuff = ui.tab === 'buffs';
  const isPassive = isBuff && entry.category === 'passive';
  const actionKind = ui.tab === 'skills' ? 'skill' : ui.tab === 'items' ? 'item' : isEquipment ? 'equipment' : null;
  const cooling = actionKind === 'skill' && (entry.remainingCooldown ?? 0) > 0;
  const exhausted = actionKind === 'skill' && entry.remainingUses === 0;
  const duration = isPassive ? undefined : entry.remainingRounds === null ? '—' : entry.remainingRounds;
  let badge = isEquipment ? (entry.isEquipped ? '穿' : undefined) : (entry.count ?? duration);
  if (isBuff && entry.stacks > 1) badge = `×${entry.stacks}`;
  if (cooling) {
    badge = `CD ${entry.remainingCooldown}`;
  } else if (actionKind === 'skill' && entry.remainingUses !== undefined) {
    badge = entry.maxUses === undefined ? `${entry.remainingUses}` : `${entry.remainingUses}/${entry.maxUses}`;
  }
  const iconKey = isBuff ? buffIconKey(entry)
    : (own(ICONS, entry.iconKey) ? entry.iconKey : DEFAULT_ICONS[ui.tab]);
  const selected = !isInspecting && Boolean(actionKind)
    && ui.selectedAction?.kind === actionKind && ui.selectedAction?.id === entry.id;
  const readonly = isInspecting || !actionKind;
  const equipCls = isEquipment ? (entry.isEquipped ? ' equipped' : ' unequipped') : '';
  const buffCls = isBuff ? (isPassive ? ' st passive' : entry.category === 'debuff' ? ' st bad' : ' st') : '';
  const evacuateReady = !isInspecting && actionKind === 'skill' && entry.kind === 'evacuate'
    && actionAvailable(unit, actionKind, entry);
  const skillCls = `${cooling ? ' cooling' : ''}${exhausted ? ' exhausted' : ''}${evacuateReady ? ' evacuate-ready' : ''}`;
  const classes = `slot${readonly ? ' readonly' : ''}${equipCls}${buffCls}${skillCls}${selected ? ' sel' : ''}`;
  const content = `${icon(iconKey)}<span class="nm">${html(entry.name)}</span>
    ${badge !== undefined ? `<span class="cnt${isEquipment ? ' eq' : ''}">${html(badge)}</span>` : ''}`;
  const attrs = `class="${classes}" data-slot="${index}" data-icon-key="${html(iconKey)}"`;
  if (actionKind && !isInspecting) {
    return `<button type="button" ${attrs} data-action-kind="${actionKind}" data-action-id="${html(entry.id)}"
      aria-label="${html(entry.name)}" aria-pressed="${selected}" aria-disabled="${!actionAvailable(unit, actionKind, entry)}">${content}</button>`;
  }
  return `<div ${attrs} tabindex="0" aria-label="${html(entry.name)}">${content}</div>`;
}

export function slotTip(entry, { canToggleEquip = false, canToggleReaction = false, unavailableReason = '' } = {}) {
  const stackLabel = entry.stacks === undefined
    ? (entry.maxStacks === undefined ? undefined : `最多 ${entry.maxStacks} 层`)
    : `${entry.stacks}${entry.maxStacks === undefined ? '' : `/${entry.maxStacks}`} 层`;
  const remainingCooldown = entry.remainingCooldown === undefined ? '' : `剩余 ${entry.remainingCooldown} 回合`;
  const cooldownLabel = entry.cooldownRounds === undefined
    ? (remainingCooldown && `冷却${remainingCooldown}`)
    : `冷却 ${entry.cooldownRounds} 回合${remainingCooldown ? `（${remainingCooldown}）` : ''}`;
  const usesLabel = entry.remainingUses === undefined ? undefined
    : `本场剩余 ${entry.remainingUses}${entry.maxUses === undefined ? '' : `/${entry.maxUses}`} 次`;
  const detail = [
    entry.type, entry.target, entry.range, entry.cost, entry.slot,
    targetingLabel(entry.targeting),
    cooldownLabel, usesLabel,
    entry.isEquipped === undefined ? undefined : entry.isEquipped ? '已穿戴' : '未穿戴',
    entry.count === undefined ? undefined : `持有 ${entry.count}`,
    entry.extraResource ? `当前 ${entry.current} / 上限 ${entry.max}` : undefined,
    entry.category === 'passive' || entry.remainingRounds === undefined ? undefined
      : entry.remainingRounds === null ? '持续时间依效果决定' : `剩余 ${entry.remainingRounds} 回合`,
    own(BUFF_CATEGORIES, entry.category), own(BUFF_SOURCES, entry.sourceType), stackLabel,
  ].filter(Boolean);
  const rules = [...Object.values(entry.effect ?? {}), ...Object.values(entry.specialRules ?? {})];
  const unavailableHint = unavailableReason
    ? `<p class="tt-d" style="color:#ff9a85">不可用：${html(unavailableReason)}</p>`
    : '';
  const equipHint = canToggleEquip && entry.isEquipped !== undefined
    ? `<p class="tt-d" style="color:var(--gold)">点击选中后可${entry.isEquipped ? '卸下' : '穿戴'}</p>`
    : '';
  const policyMeta = entry.policy !== undefined ? own(REACTION_POLICY_META, entry.policy) : undefined;
  const reactionHint = policyMeta
    ? `<p class="tt-d" style="color:var(--gold)">当前策略：${policyMeta.full}${canToggleReaction ? '（点击循环切换：自动 / 每次询问 / 关闭）' : ''}</p>`
    : '';
  return `<div class="tt-h"><b>${html(entry.name)}</b></div>
    <div class="tt-m">${html(detail.join(' · '))}</div><div class="tt-d">${html(entry.description)}</div>
    ${rules.map(rule => `<p class="tt-d">${html(rule)}</p>`).join('')}${unavailableHint}${equipHint}${reactionHint}`;
}

export function renderSelectedHint(selected) {
  if (!selected) return '';
  const name = html(selected.entry.name);
  if (selected.kind === 'equipment') {
    const verb = selected.entry.isEquipped ? '卸下' : '穿戴';
    return `<span><b>${name}</b></span><button type="button" class="hint-cast-btn" data-cast-self>${verb}</button>`;
  }
  const { targeting } = selected;
  const { mode } = targeting;
  if (selected.kind === 'skill' && selected.entry.kind === 'jump') {
    if (ui.pendingJumpCell) {
      const preview = resolveJumpPreview(currentUnit(), ui.pendingJumpCell, ui.battle);
      if (preview.canConfirm) {
        const clipTag = preview.clipped ? `（已截断至 (${preview.destCell.x}, ${preview.destCell.y})）` : '';
        return `<span>再次点击确认跳跃 · 耗 <b>${preview.moveCost} MOVE</b>${clipTag}</span>`;
      }
      return `<span>${html(preview.blockedReason || '目标不可跃达')} · 点击其他格重选</span>`;
    }
    return `<span>点击目标格预览跳跃（再次点击确认） · <b>${name}</b></span>`;
  }
  if (selected.kind === 'skill' && selected.entry.kind === 'interact') {
    return `<span>选择相邻 1 格内的场景物件 · <b>${name}</b></span>`;
  }
  if (mode === 'unit') return `<span>选择目标角色 · <b>${name}</b></span>`;
  if (mode === 'cell') return `<span>选择空地落点 · <b>${name}</b></span>`;
  if (mode === 'area') {
    const instruction = isDirectionalTargeting(targeting) ? '选择方向格' : '选择范围中心';
    return `<span>${instruction} · ${html(targetingLabel(targeting))} · <b>${name}</b></span>`;
  }
  if (mode === 'self') {
    const label = targeting.radius === undefined ? '对自身施放' : targetingLabel(targeting);
    return `<span>${html(label)} · <b>${name}</b></span><button type="button" class="hint-cast-btn" data-cast-self>确认施放</button>`;
  }
  return `<span>选择目标（角色或空地）· <b>${name}</b></span><button type="button" class="hint-cast-btn" data-cast-self>对自己使用</button>`;
}

export function renderMultiTargetHint(selected) {
  const count = ui.multiTargets.length;
  const disabled = count && canAct() ? '' : ' disabled';
  const showCapTip = Boolean(selected.targeting.allowDuplicate && count >= selected.targeting.maxTargets);
  return `<div class="multi-target-hint glass">
    <span aria-live="polite">选择目标（已选 <span data-target-count>${count}</span>/${selected.targeting.maxTargets}）· <b>${html(selected.entry.name)}</b><span data-target-cap-tip${showCapTip ? '' : ' hidden'}> · 再点已选目标可清空</span></span>
    <div class="multi-target-controls">
      <button type="button" class="hint-cast-btn" data-cast-multi${disabled}>确认施放</button>
      <button type="button" data-undo-target${disabled}>撤销</button>
      <button type="button" data-clear-targets${disabled}>清空</button>
    </div>
  </div>`;
}

export function inspectUnitInDock(unitId, { tab, allowDeselect = true } = {}) {
  hideTip();
  const result = toggleUnitSelection(unitId, { tab, allowDeselect });
  if (result.action === 'none') return;
  if (result.action === 'selected') {
    hooks.lookAt(result.unit.position, true);
  }
  renderDock();
  hooks.renderParty();
  hooks.renderInitiative();
  hooks.renderTokens();
  hooks.renderOverlay();
}

export function exitDockInspect() {
  if (!ui.dockInspectId) return;
  hideTip();
  returnToActiveUnit();
  renderDock();
  hooks.renderParty();
  hooks.renderInitiative();
  hooks.renderTokens();
  hooks.renderOverlay();
}

export function submitSelectedAction(target) {
  const unit = currentUnit();
  const selected = resolveSelectedAction(unit);
  if (!selected || !actionAvailable(unit, selected.kind, selected.entry)) return;
  if (selected.kind === 'skill') {
    hooks.sendAction({ kind: 'skill', skillId: selected.entry.id, target });
  } else if (selected.kind === 'item') {
    hooks.sendAction({ kind: 'item', itemId: selected.entry.id, target });
  } else if (selected.kind === 'equipment') {
    hooks.sendAction({ kind: 'equipment', equipmentId: selected.entry.id, isEquipped: !selected.entry.isEquipped });
  }
}

export function renderMultiTargetSelection() {
  const hint = $('#dock .multi-target-hint');
  if (hint) {
    hint.querySelector('[data-target-count]').textContent = ui.multiTargets.length;
    const capTip = hint.querySelector('[data-target-cap-tip]');
    if (capTip) {
      const selected = resolveSelectedAction();
      capTip.hidden = !(selected?.targeting?.allowDuplicate && ui.multiTargets.length >= selected.targeting.maxTargets);
    }
    for (const button of hint.querySelectorAll('button')) button.disabled = ui.multiTargets.length === 0;
  }
  hooks.renderOverlay();
}

export function pickMultiTarget(target, { maxTargets, allowDuplicate }) {
  const key = multiTargetKey(target);
  const index = ui.multiTargets.findIndex(pick => multiTargetKey(pick) === key);
  if (!allowDuplicate && index !== -1) {
    ui.multiTargets.splice(index, 1);
  } else if (ui.multiTargets.length < maxTargets) {
    ui.multiTargets.push(target);
  } else if (allowDuplicate && index !== -1) {
    // 可重复多目标达到上限后，再点已选目标直接清空该目标的所有次数，保留其他目标
    ui.multiTargets = ui.multiTargets.filter(pick => multiTargetKey(pick) !== key);
  } else {
    return;
  }
  renderMultiTargetSelection();
}

export function submitMultiTargets() {
  const selected = resolveSelectedAction();
  if (!isMultiTarget(selected?.targeting) || ui.multiTargets.length === 0) return;
  const target = selected.targeting.mode === 'unit'
    ? { kind: 'units', unitIds: ui.multiTargets.map(pick => pick.unitId) }
    : { kind: 'cells', cells: ui.multiTargets.map(({ x, y }) => ({ x, y })) };
  submitSelectedAction(target);
}

export function clearSelectedAction() {
  if (!ui.selectedAction) return;
  resetSelectedAction();
  hideTip();
  renderDock();
  hooks.renderOverlay();
}

export function selectAction(kind, id) {
  if (!kind || !id) {
    clearSelectedAction();
    return;
  }
  const unit = currentUnit();
  const list = kind === 'item' ? unit?.items : kind === 'equipment' ? unit?.equipments : unit?.skills;
  const entry = list?.find(candidate => candidate.id === id);
  if (!actionAvailable(unit, kind, entry)) return;
  if (kind === 'skill' && ['dash', 'defend', 'disengage', 'evacuate'].includes(entry.kind)) {
    hooks.sendAction({ kind: 'skill', skillId: entry.id, target: { kind: 'self' } });
    return;
  }
  const isSame = ui.selectedAction?.kind === kind && ui.selectedAction?.id === id;
  resetSelectedAction();
  clearMapIntents();
  if (!isSame) ui.selectedAction = { kind, id };
  hideTip();
  renderDock();
  hooks.renderOverlay();
}

export function selectTab(tab) {
  ui.tab = tab;
  ui.page = 0;
  if (ui.dockInspectId) {
    hideTip();
    renderDock();
    return;
  }
  ui.prevPlayerTab = tab;
  resetSelectedAction();
  hideTip();
  renderDock();
  hooks.renderOverlay();
}

export function flipPage(direction) {
  const page = clamp(ui.page + direction, 0, ui.pages - 1);
  if (page === ui.page) return;
  ui.page = page;
  hideTip();
  renderDock();
}

export function endTurn() {
  if (canAct()) hooks.sendAction({ kind: 'endTurn' });
}

export function renderDock(dockElement = $('#dock')) {
  const dock = dockElement;
  if (!dock) return;
  const active = activeControlUnit();
  const selectedUnit = ui.selectedUnitId ? findUnit(ui.selectedUnitId) : null;
  const inspected = ui.dockInspectId ? findUnit(ui.dockInspectId) : null;
  const collapsed = ui.dockOpen === false;
  dock.classList?.toggle('collapsed', collapsed);
  if (collapsed) {
    hideTip();
    return;
  }
  const isInspecting = Boolean(inspected && inspected !== active);
  const unit = isInspecting ? inspected : (selectedUnit ?? active);
  if (!unit) {
    dock.replaceChildren?.();
    return;
  }
  const extraResources = extraResourceSlots(unit);
  const cols = computeDockCols();
  const slots = deckSlots(unit, extraResources, cols);
  const tabCount = key => {
    if (key === 'skills') return unitActiveSkills(unit).length;
    if (key === 'reactions') return unitReactionSlots(unit).length;
    if (key === 'buffs') return unit.buffs.length + extraResources.length;
    return (unit[key] ?? []).length;
  };
  const tabs = TABS.map(([key, label]) => `<button type="button" class="tab${ui.tab === key ? ' on' : ''}" data-tab="${key}"
    aria-pressed="${ui.tab === key}">${label}<sup>${tabCount(key)}</sup></button>`).join('');
  const selected = !isInspecting ? resolveSelectedAction(unit) : null;
  const multi = isMultiTarget(selected?.targeting);
  const hasPager = ui.pages > 1;
  const pager = hasPager ? `<span class="pager">
    <button type="button" data-page="-1" class="pg-btn" aria-label="上一页"${ui.page === 0 ? ' disabled' : ''}>${icon('chevL')}</button>
    <span class="pg-ind">${ui.page + 1}/${ui.pages}</span>
    <button type="button" data-page="1" class="pg-btn" aria-label="下一页"${ui.page >= ui.pages - 1 ? ' disabled' : ''}>${icon('chevR')}</button></span>` : '';
  const prevSideBtn = hasPager
    ? `<button type="button" class="grid-pg prev" data-page="-1" aria-label="上一页"${ui.page === 0 ? ' disabled' : ''}>${icon('chevL')}</button>`
    : '';
  const nextSideBtn = hasPager
    ? `<button type="button" class="grid-pg next" data-page="1" aria-label="下一页"${ui.page >= ui.pages - 1 ? ' disabled' : ''}>${icon('chevR')}</button>`
    : '';
  const actor = currentUnit();
  const hasPendingMove = Boolean(!isInspecting && !selected && ui.pendingMoveCell);
  const hasPendingJump = Boolean(!isInspecting && selected?.kind === 'skill' && selected.entry.kind === 'jump' && ui.pendingJumpCell);
  const movePreview = hasPendingMove && actor && unit.id === actor.id && canAct()
    ? resolveMovePreview(actor, ui.pendingMoveCell, ui.battle)
    : hasPendingJump && actor && unit.id === actor.id && canAct()
      ? resolveJumpPreview(actor, ui.pendingJumpCell, ui.battle)
      : null;
  const hintHtml = ui.tab === 'reactions' && isPlayer(unit)
    ? (canToggleReactionPolicy(unit)
      ? '<span>点击反应格子循环切换：<b>自动</b> / <b>每次询问</b> / <b>关闭</b></span>'
      : '<span>结算期间暂不可调整反应策略，结算完成后可切换</span>')
    : isInspecting
      ? '<span>只读查看 · 悬停看详情 · <b>再点头像 / 右键</b> 收起</span>'
      : isAutoControlled(unit)
        ? '<span><b>AI 托管中</b> · 点击名称旁开关可随时恢复手动</span>'
        : multi ? '' : selected
          ? renderSelectedHint(selected)
          : '';
  const delayReason = isInspecting ? '' : delayTurnUnavailableReason();
  const endHtml = isInspecting
    ? `<button type="button" class="endbtn return-btn" data-exit-inspect title="返回当前行动角色（ESC / 右键）">
        ${icon('chevL')}<span>返回操控</span><span class="ret-sub">${html(active?.name ?? '')}</span><kbd>ESC</kbd></button>`
    : `<button type="button" class="endbtn${canAct() ? '' : ' wait'}" data-end-turn${canAct() ? '' : ' disabled'}>
        ${icon('hourglass')}<span>结束回合</span></button>
      <button type="button" class="delaybtn" data-delay-turn title="${html(delayReason || '移至本轮末尾')}"${delayReason ? ' disabled' : ''}>
        ${icon('delay')}<span>延迟行动</span></button>`;
  const inspectCls = isInspecting ? ` inspecting inspect-${unitRelation(unit)}` : '';
  dock.innerHTML = `${multi ? renderMultiTargetHint(selected) : ''}<div class="capsule glass${inspectCls}">${renderMedal(unit, isInspecting)}${renderResources(unit, movePreview)}<div class="sep"></div>
    <div class="deck"><div class="tabs">${tabs}<div class="hint">${hintHtml}</div>${pager}</div>
      <div class="grid-wrap${hasPager ? ' has-pager' : ''}" style="--grid-cols:${cols}">${prevSideBtn}<div class="grid">${slots.map((entry, index) => slotHTML(entry, index, unit, isInspecting)).join('')}</div>${nextSideBtn}</div></div>
    <div class="endwrap">${endHtml}</div></div>`;
  bindAutoControlButtons(dock);
  bindDecisionAiDockControls(dock);
  for (const tab of dock.querySelectorAll('[data-tab]')) {
    tab.onclick = () => selectTab(tab.dataset.tab);
  }
  for (const page of dock.querySelectorAll('[data-page]')) {
    page.onclick = () => flipPage(Number(page.dataset.page));
  }
  dock.querySelector('.grid')?.addEventListener('wheel', event => {
    if (ui.pages <= 1 || Math.abs(event.deltaY) <= 4) return;
    event.preventDefault();
    flipPage(Math.sign(event.deltaY));
  }, { passive: false });
  for (const slot of dock.querySelectorAll('[data-slot]')) {
    const entry = slots[slot.dataset.slot];
    const canToggleEquip = !isInspecting && canAct() && ui.tab === 'equipments';
    const canToggleReaction = ui.tab === 'reactions' && canToggleReactionPolicy(unit);
    const actionKind = slot.dataset.actionKind;
    const unavailableReason = !isInspecting && canAct() && actionKind
      ? actionUnavailableReason(unit, actionKind, entry)
      : (ui.tab === 'reactions' && isPlayer(unit) && !canToggleReaction ? '结算期间暂不可切换反应策略' : '');
    slot.onmouseenter = slot.onfocus = () => showTip(slot, entry, { canToggleEquip, canToggleReaction, unavailableReason });
    slot.onmouseleave = slot.onblur = hideTip;
    if (canToggleReaction && slot.dataset.reactionId) {
      slot.onclick = () => {
        const current = slot.dataset.reactionPolicy || 'auto';
        const nextIndex = (REACTION_POLICY_ORDER.indexOf(current) + 1) % REACTION_POLICY_ORDER.length;
        const nextPolicy = REACTION_POLICY_ORDER[nextIndex];
        hideTip();
        void hooks.setReactionPolicy(unit.id, slot.dataset.reactionId, nextPolicy);
      };
    } else if (!isInspecting && slot.dataset.actionKind && slot.dataset.actionId) {
      slot.onclick = () => selectAction(slot.dataset.actionKind, slot.dataset.actionId);
    }
  }
  const castSelfBtn = dock.querySelector('[data-cast-self]');
  if (castSelfBtn) castSelfBtn.onclick = () => submitSelectedAction({ kind: 'self' });
  if (multi) {
    dock.querySelector('[data-cast-multi]').onclick = submitMultiTargets;
    dock.querySelector('[data-undo-target]').onclick = () => {
      ui.multiTargets.pop();
      renderMultiTargetSelection();
    };
    dock.querySelector('[data-clear-targets]').onclick = () => {
      ui.multiTargets = [];
      renderMultiTargetSelection();
    };
  }
  const endBtn = dock.querySelector('[data-end-turn]');
  if (endBtn) endBtn.onclick = endTurn;
  const delayBtn = dock.querySelector('[data-delay-turn]');
  if (delayBtn) delayBtn.onclick = () => {
    if (canDelayTurn()) hooks.sendAction({ kind: 'delayTurn' });
  };
  const exitBtn = dock.querySelector('[data-exit-inspect]');
  if (exitBtn) exitBtn.onclick = exitDockInspect;
}
