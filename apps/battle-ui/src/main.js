import { apiFetch, initHostBridge, registerHostActions, subscribeBattleStream } from './transport.js';
import {
  $,
  canAct,
  currentUnit,
  findUnit,
  hasPlayedBattleIntro,
  hooks,
  inMap,
  loadPropIcons,
  markBattleIntroPlayed,
  resetSelectedAction,
  resource,
  runtime,
  ui,
  unitAt,
} from './state.js';
import {
  isDirectionalTargeting,
  isMultiTarget,
  resolveJumpPreview,
  resolveSelectedAction,
  sameCell,
} from './targeting.js';
import {
  clearMapIntents,
  handleEmptyOrUnitCellClick,
  stepCancelSelection,
  syncSelectionOnTurnChange,
} from './selection.js';
import {
  applyBattleMap,
  initStage,
  lookAt,
  renderHeightLabels,
  renderHeightMap,
  renderOverlay,
  renderTokens,
  toggleHeightMap,
  toggleViewMode,
} from './board/boardStage.js';
import { hasTerrainTintData, toggleTerrainLayer } from './board/terrainLayers.js';
import {
  clearSelectedAction,
  computeDockCols,
  exitDockInspect,
  flipPage,
  hideTip,
  inspectUnitInDock,
  pickMultiTarget,
  renderDock,
  selectAction,
  showTip,
  submitSelectedAction,
} from './hud/dock.js';
import {
  closeSettleModal,
  confirmEarlySettle,
  openSettleModal,
  playBattleTitleIntro,
  renderBattleStatus,
  renderInitiative,
  renderLog,
  renderMapTools,
  renderParty,
  renderSettleModal,
  stopBattleTitleIntro,
  syncMapToolsLayout,
} from './hud/panels.js';
import {
  clearPillDismissTimers,
  dismissAiPill,
  ensureAiRun,
  findAiToolEntry,
  finishAiPillIfIdle,
  flushAiTypewriter,
  renderAiPill,
  resetAiHistory,
  scheduleAiTypewriter,
  setCompactPillTitle,
  startAiClock,
  stopAiTypewriter,
} from './hud/aiPill.js';
import { handleAskKeydown, renderAskPlayer, resetAskState } from './hud/askPlayer.js';
import {
  clearDecisionAiTransient,
  closeDecisionAiDossier,
  closeDecisionAiMenu,
  handleDecisionAiStreamEvent,
  openDecisionAiDossier,
  renderDecisionAiDossier,
  renderDecisionAiMenu,
  renderDecisionAiOverlays,
  toggleDecisionAiMenu,
  toggleDecisionAiSpoilerFree,
} from './hud/decisionAi.js';
import {
  closeBearGearMenu,
  handleAssistantStreamEvent,
  renderAssistantBear,
  resetAssistantTransient,
  syncBearGeometry,
  toggleBearHidden,
  toggleBearPanel,
  triggerBearMood,
} from './hud/assistantBear.js';
import {
  closeTimeline,
  formatRollbackToast,
  handleTimelineKeydown,
  isSameBattleRollback,
  openTimeline,
  renderTimeline,
  resetTimelineState,
  resetTransientPlaybackState,
  resolveQuickUndoTarget,
  showSlToast,
  toggleTimeline,
} from './hud/timeline.js';
import { clearMoveTrail, drainPlaybackQueue, redrawActiveTrail, skipPlayback } from './playback.js';

function clickCell(cell, hitUnit = null) {
  if (!inMap(cell)) return;
  const unit = hitUnit ?? unitAt(cell);
  const selected = canAct() ? resolveSelectedAction() : null;
  if (selected) {
    const { mode } = selected.targeting;
    if (selected.kind === 'skill' && selected.entry.kind === 'jump') {
      const actor = currentUnit();
      if (!actor || sameCell(cell, actor.position)) return;
      if (ui.pendingJumpCell) {
        const preview = resolveJumpPreview(actor, ui.pendingJumpCell, ui.battle);
        if (preview.canConfirm && (sameCell(ui.pendingJumpCell, cell) || sameCell(preview.destCell, cell))) {
          ui.pendingJumpCell = null;
          submitSelectedAction({ kind: 'cell', x: preview.destCell.x, y: preview.destCell.y });
          return;
        }
        if (!preview.canConfirm && sameCell(ui.pendingJumpCell, cell)) {
          ui.pendingJumpCell = null;
          renderDock();
          renderOverlay();
          return;
        }
      }
      ui.pendingJumpCell = { x: cell.x, y: cell.y };
      renderDock();
      renderOverlay();
      return;
    }
    if (selected.kind === 'skill' && selected.entry.kind === 'interact') {
      return;
    }
    if (isMultiTarget(selected.targeting)) {
      if (mode === 'unit' && unit) pickMultiTarget({ kind: 'unit', unitId: unit.id }, selected.targeting);
      if (mode === 'cell' && !unit) pickMultiTarget({ kind: 'cell', x: cell.x, y: cell.y }, selected.targeting);
      return;
    }
    if (mode === 'unit') {
      if (unit) submitSelectedAction({ kind: 'unit', unitId: unit.id });
      return;
    }
    if (mode === 'cell') {
      if (!unit) submitSelectedAction({ kind: 'cell', x: cell.x, y: cell.y });
      return;
    }
    if (mode === 'area') {
      if (isDirectionalTargeting(selected.targeting) && sameCell(cell, currentUnit().position)) return;
      submitSelectedAction({ kind: 'cell', x: cell.x, y: cell.y });
      return;
    }
    if (mode === 'self') {
      if (unit && unit === currentUnit()) submitSelectedAction({ kind: 'self' });
      return;
    }
    if (unit) submitSelectedAction({ kind: 'unit', unitId: unit.id });
    else submitSelectedAction({ kind: 'cell', x: cell.x, y: cell.y });
    return;
  }
  const outcome = handleEmptyOrUnitCellClick(cell, hitUnit);
  if (outcome.type === 'selectUnit') {
    hideTip();
    lookAt(outcome.unit.position, true);
    renderDock();
    renderParty();
    renderInitiative();
    renderTokens();
    renderOverlay();
  } else if (outcome.type === 'deselectUnit') {
    hideTip();
    renderDock();
    renderParty();
    renderInitiative();
    renderTokens();
    renderOverlay();
  } else if (outcome.type === 'previewMove') {
    renderDock();
    renderOverlay();
  } else if (outcome.type === 'confirmMove') {
    sendAction({ kind: 'move', ...outcome.cell });
  } else if (outcome.type === 'selectCell') {
    renderOverlay();
  } else if (outcome.type === 'centerCell') {
    lookAt(outcome.cell, true);
    renderOverlay();
  }
}

function applyBattle(battle) {
  const prevBattle = ui.battle;
  const isNewBattle = battle && prevBattle?.battleId !== battle.battleId;
  const switchedBattle = Boolean(battle && prevBattle?.battleId && prevBattle.battleId !== battle.battleId);
  const isRollback = isSameBattleRollback(prevBattle, battle);
  const changedTurn = prevBattle?.currentUnitId !== battle?.currentUnitId || prevBattle?.round !== battle?.round;
  ui.battle = battle;
  if (switchedBattle) {
    resetAiHistory();
    resetTimelineState();
  }
  if (battle) {
    applyBattleMap(battle);
  }
  if (isNewBattle) {
    document.title = battle.title;
    clearDecisionAiTransient(battle);
    resetAssistantTransient(true);
    resetTransientPlaybackState(runtime, ui, {
      clearTrail: clearMoveTrail,
      resetAsk: resetAskState,
      dismissPill: dismissAiPill,
    });
    if (battle.phase !== 'finished' && !hasPlayedBattleIntro(battle.battleId)) {
      markBattleIntroPlayed(battle.battleId);
      playBattleTitleIntro(battle);
    }
  } else if (isRollback) {
    ui.error = '';
    resetSelectedAction();
    clearMapIntents();
    clearDecisionAiTransient(battle);
    resetAssistantTransient(true);
    triggerBearMood('notice', 3200);
    resetTransientPlaybackState(runtime, ui, {
      clearTrail: clearMoveTrail,
      resetAsk: resetAskState,
      dismissPill: dismissAiPill,
    });
    resetAiHistory();
    if (!ui.timeline.shattering) {
      ui.timeline.open = false;
      ui.timeline.selectedId = null;
      if (!ui.timeline.committing) {
        const anchorFallback = battle.checkpoints?.length === 1 && (prevBattle?.checkpoints?.length ?? 0) <= 1
          ? battle.checkpoints[0]
          : null;
        showSlToast(formatRollbackToast(anchorFallback));
      }
    }
  }
  syncSelectionOnTurnChange(battle, { isNewBattle: isNewBattle || isRollback, changedTurn: changedTurn || isRollback });
  if (isNewBattle || changedTurn || isRollback) {
    const unit = currentUnit() ?? battle?.units[0];
    if (unit && (!isNewBattle || isRollback)) lookAt(unit.position, true);
  }
}

async function requestBattle(path = '/api/battle', options) {
  clearTimeout(runtime.busyRefresh);
  ui.loading = true;
  ui.error = '';
  hideTip();
  renderBattle();
  try {
    const response = await apiFetch(path, options);
    const result = await response.json();
    if (Object.hasOwn(result, 'battle')) {
      const rollbackSync = isSameBattleRollback(ui.battle, result.battle);
      if (!rollbackSync && (ui.playing || runtime.playbackQueue.length > 0)) {
        runtime.pendingFinalBattle = result.battle;
      } else {
        applyBattle(result.battle);
      }
    }
    if (!response.ok) {
      const msg = result.error ?? '请求失败';
      if (response.status >= 400 && response.status < 500) {
        showSlToast(msg);
      } else {
        ui.error = msg;
      }
    }
  } catch {
    ui.error = '无法连接战斗服务。请刷新状态后继续。';
  } finally {
    ui.loading = false;
    renderBattle();
    if (ui.battle?.busy && !ui.error && !ui.ai.active && !ui.battle?.pendingQuestion) {
      runtime.busyRefresh = setTimeout(() => requestBattle(), 1200);
    }
  }
}

function sendAction(action) {
  if (ui.loading || ui.playing || ui.battle?.busy || !ui.battle) return;
  const { battleId, revision } = ui.battle;
  resetSelectedAction();
  clearMapIntents();
  void requestBattle('/api/battle/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ battleId, revision, action }),
  });
}

async function sendAssistantAction(action) {
  if (!ui.battle) return;
  const { battleId, revision } = ui.battle;
  const isChat = action.kind === 'assistantChat';
  if (isChat) {
    ui.assistant.sending = true;
    ui.assistant.lastError = '';
    ui.assistant.statusText = '小熊思考中…';
    renderAssistantBear();
  }
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ battleId, revision, action }),
    });
    const result = await response.json();
    if (Object.hasOwn(result, 'battle') && result.battle) {
      const sameBattle = ui.battle && result.battle.battleId === ui.battle.battleId;
      if (sameBattle && (ui.playing || runtime.playbackQueue.length > 0)) {
        runtime.pendingFinalBattle = result.battle;
        ui.battle = {
          ...ui.battle,
          assistantEnabled: result.battle.assistantEnabled,
          assistantBusy: result.battle.assistantBusy,
          assistantMessages: result.battle.assistantMessages,
        };
      } else {
        applyBattle(result.battle);
      }
    }
    if (!response.ok) {
      ui.assistant.lastError = result.error ?? '助手请求失败';
      triggerBearMood('sorry', 3200);
    } else if (action.kind === 'assistantAbort') {
      resetAssistantTransient(true);
      triggerBearMood('sorry', 2200);
    } else if (action.kind === 'assistantClear') {
      resetAssistantTransient(true);
    }
  } catch {
    ui.assistant.lastError = '无法连接战斗服务，请稍后重试。';
    triggerBearMood('sorry', 3200);
  } finally {
    if (isChat) {
      ui.assistant.sending = false;
    }
    renderBattle();
  }
}

function sendAssistantChat(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return Promise.resolve();
  return sendAssistantAction({ kind: 'assistantChat', text: trimmed });
}

function abortAssistant() {
  return sendAssistantAction({ kind: 'assistantAbort' });
}

function clearAssistant() {
  return sendAssistantAction({ kind: 'assistantClear' });
}

async function toggleUnitAutoControl(unitId, enabled) {
  if (!ui.battle || !unitId) return;
  const { battleId, revision } = ui.battle;
  const previousIds = [...(ui.battle.aiControlledPlayerUnitIds ?? [])];
  const currentSet = new Set(previousIds);
  if (enabled) currentSet.add(unitId);
  else currentSet.delete(unitId);
  ui.battle = { ...ui.battle, aiControlledPlayerUnitIds: [...currentSet] };
  if (enabled && ui.battle.currentUnitId === unitId) resetSelectedAction();
  renderParty();
  renderDock();
  renderInitiative();
  renderOverlay();
  runtime.pendingAutoControlCount += 1;
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ battleId, revision, action: { kind: 'setAutoControl', unitId, enabled } }),
    });
    const result = await response.json();
    if (Object.hasOwn(result, 'battle') && result.battle) {
      const sameBattle = ui.battle && result.battle.battleId === ui.battle.battleId;
      const isStale = sameBattle && typeof ui.battle.revision === 'number'
        && typeof result.battle.revision === 'number' && result.battle.revision < ui.battle.revision;
      if (!isStale) {
        if (ui.playing || runtime.playbackQueue.length > 0) {
          runtime.pendingFinalBattle = result.battle;
          if (sameBattle) {
            ui.battle = { ...ui.battle, aiControlledPlayerUnitIds: result.battle.aiControlledPlayerUnitIds };
          }
        } else {
          applyBattle(result.battle);
        }
      }
    } else if (!response.ok && ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, aiControlledPlayerUnitIds: previousIds };
    }
    if (!response.ok) ui.error = result.error ?? '切换 AI 托管失败';
  } catch {
    if (ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, aiControlledPlayerUnitIds: previousIds };
    }
    ui.error = '无法连接战斗服务，托管状态切换失败。';
  } finally {
    runtime.pendingAutoControlCount = Math.max(0, runtime.pendingAutoControlCount - 1);
  }
  renderBattle();
}

async function sendDecisionAiControlAction(action, optimisticIds, fallbackError) {
  if (!ui.battle) return;
  const { battleId, revision } = ui.battle;
  const previousIds = [...(ui.battle.decisionAiUnitIds ?? [])];
  if (optimisticIds) {
    ui.battle = { ...ui.battle, decisionAiUnitIds: optimisticIds };
    renderDock();
    renderInitiative();
    renderMapToolsPanel();
    renderDecisionAiMenu();
  }
  runtime.pendingDecisionAiControlCount += 1;
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ battleId, revision, action }),
    });
    const result = await response.json();
    if (Object.hasOwn(result, 'battle') && result.battle) {
      const sameBattle = ui.battle && result.battle.battleId === ui.battle.battleId;
      const isStale = sameBattle && typeof ui.battle.revision === 'number'
        && typeof result.battle.revision === 'number' && result.battle.revision < ui.battle.revision;
      if (!isStale) {
        if (ui.playing || runtime.playbackQueue.length > 0) {
          runtime.pendingFinalBattle = result.battle;
          if (sameBattle) {
            ui.battle = {
              ...ui.battle,
              decisionAiUnitIds: result.battle.decisionAiUnitIds,
              decisionAgents: result.battle.decisionAgents,
              decisionAiEnabled: result.battle.decisionAiEnabled,
            };
          }
        } else {
          applyBattle(result.battle);
        }
      }
    } else if (!response.ok && ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, decisionAiUnitIds: previousIds };
    }
    if (!response.ok) ui.error = result.error ?? fallbackError;
  } catch {
    if (ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, decisionAiUnitIds: previousIds };
    }
    ui.error = '无法连接战斗服务，独立决策 AI 状态切换失败。';
  } finally {
    runtime.pendingDecisionAiControlCount = Math.max(0, runtime.pendingDecisionAiControlCount - 1);
  }
  renderBattle();
}

async function toggleUnitDecisionAiControl(unitId, enabled) {
  if (!ui.battle || !unitId) return;
  const next = new Set(ui.battle.decisionAiUnitIds ?? []);
  if (enabled) next.add(unitId);
  else next.delete(unitId);
  await sendDecisionAiControlAction(
    { kind: 'setDecisionAiControl', unitId, enabled },
    [...next],
    '切换独立决策 AI 失败',
  );
}

async function toggleAllDecisionAiControl(enabled) {
  if (!ui.battle) return;
  await sendDecisionAiControlAction(
    { kind: 'setAllDecisionAiControl', enabled },
    enabled ? null : [],
    '切换全场独立决策 AI 失败',
  );
}

async function answerQuestion({ questionId, selectedOptions, customText }) {
  if (!ui.battle || !questionId) return;
  const { battleId, revision } = ui.battle;
  ui.error = '';
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        battleId,
        revision,
        action: {
          kind: 'answerQuestion',
          questionId,
          ...(selectedOptions?.length ? { selectedOptions } : {}),
          ...(customText ? { customText } : {}),
        },
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      ui.ask.submitting = false;
      ui.error = result.error ?? '提交回答失败';
    } else {
      runtime.pendingQuestion = null;
      resetAskState();
      if (Object.hasOwn(result, 'battle') && result.battle) {
        if (ui.playing || runtime.playbackQueue.length > 0) {
          runtime.pendingFinalBattle = result.battle;
        } else {
          applyBattle(result.battle);
        }
      }
    }
  } catch {
    ui.ask.submitting = false;
    ui.error = '无法连接战斗服务，回答提交失败。';
  }
  renderBattle();
}

function patchUnitReactionPolicy(battle, unitId, reactionId, policy) {
  if (!battle?.units) return battle;
  return {
    ...battle,
    units: battle.units.map(unit => (unit.id !== unitId
      ? unit
      : {
          ...unit,
          reactions: (unit.reactions ?? []).map(entry => (entry.id === reactionId
            ? { ...entry, policy }
            : entry)),
        })),
  };
}

async function setReactionPolicy(unitId, reactionId, policy) {
  if (!ui.battle || ui.loading || ui.playing || ui.battle.busy || ui.battle.phase === 'finished' || !unitId || !reactionId) return;
  const { battleId, revision } = ui.battle;
  const previousUnits = ui.battle.units;
  ui.battle = patchUnitReactionPolicy(ui.battle, unitId, reactionId, policy);
  renderDock();
  runtime.pendingReactionCount += 1;
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        battleId,
        revision,
        action: { kind: 'setReactionPolicy', unitId, reactionId, policy },
      }),
    });
    const result = await response.json();
    if (Object.hasOwn(result, 'battle') && result.battle) {
      const sameBattle = ui.battle && result.battle.battleId === ui.battle.battleId;
      const isStale = sameBattle && typeof ui.battle.revision === 'number'
        && typeof result.battle.revision === 'number' && result.battle.revision < ui.battle.revision;
      if (!isStale) {
        if (ui.playing || runtime.playbackQueue.length > 0) {
          runtime.pendingFinalBattle = result.battle;
          if (sameBattle) {
            const updatedUnit = result.battle.units?.find(u => u.id === unitId);
            if (updatedUnit?.reactions) {
              ui.battle = {
                ...ui.battle,
                units: ui.battle.units.map(u => (u.id === unitId ? { ...u, reactions: updatedUnit.reactions } : u)),
              };
            }
          }
        } else {
          applyBattle(result.battle);
        }
      }
    } else if (!response.ok && ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, units: previousUnits };
    }
    if (!response.ok) ui.error = result.error ?? '切换反应策略失败';
  } catch {
    if (ui.battle?.battleId === battleId) {
      ui.battle = { ...ui.battle, units: previousUnits };
    }
    ui.error = '无法连接战斗服务，反应策略切换失败。';
  } finally {
    runtime.pendingReactionCount = Math.max(0, runtime.pendingReactionCount - 1);
  }
  renderBattle();
}

async function rollbackToCheckpoint(checkpointId, { target = null, deferClose = false } = {}) {
  if (!ui.battle || !checkpointId) return false;
  clearTimeout(runtime.busyRefresh);
  const { battleId } = ui.battle;
  ui.error = '';
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        battleId,
        action: { kind: 'rollback', checkpointId },
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      ui.error = result.error ?? '时溯回档失败';
      renderBattle();
      return false;
    }
    if (Object.hasOwn(result, 'battle') && result.battle) {
      applyBattle(result.battle);
      if (!deferClose) {
        renderBattle();
        if (target && !ui.timeline.shattering) showSlToast(formatRollbackToast(target));
      } else {
        renderHeightMap();
        renderTokens();
        renderInitiative();
        renderParty();
        renderDock();
        renderOverlay();
        renderHeightLabels();
        renderLog();
        renderBattleStatus();
      }
    }
    return true;
  } catch {
    ui.error = '无法连接战斗服务，时溯回档失败。';
    renderBattle();
    return false;
  }
}

async function quickUndo() {
  if (!ui.battle || ui.timeline.committing || ui.timeline.shattering) return false;
  const target = resolveQuickUndoTarget(ui.battle);
  if (!target) return false;
  ui.timeline.committing = true;
  renderMapToolsPanel();
  try {
    return await rollbackToCheckpoint(target.id, { target });
  } finally {
    ui.timeline.committing = false;
    renderMapToolsPanel();
  }
}

async function toggleCheckpointPin(checkpointId) {
  if (!ui.battle || !checkpointId) return false;
  const { battleId, revision } = ui.battle;
  const prevCheckpoints = ui.battle.checkpoints;
  ui.battle = {
    ...ui.battle,
    checkpoints: (prevCheckpoints ?? []).map(cp => (cp.id === checkpointId ? { ...cp, pinned: !cp.pinned } : cp)),
  };
  renderTimeline();
  try {
    const response = await apiFetch('/api/battle/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        battleId,
        revision,
        action: { kind: 'toggleCheckpointPin', checkpointId },
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (ui.battle?.battleId === battleId) ui.battle = { ...ui.battle, checkpoints: prevCheckpoints };
      ui.error = result.error ?? '更新存档钉住状态失败';
      renderBattle();
      return false;
    }
    if (Object.hasOwn(result, 'battle') && result.battle) {
      if (ui.playing || runtime.playbackQueue.length > 0) {
        runtime.pendingFinalBattle = result.battle;
        if (ui.battle?.battleId === result.battle.battleId) {
          ui.battle = { ...ui.battle, checkpoints: result.battle.checkpoints, revision: result.battle.revision };
        }
      } else {
        applyBattle(result.battle);
      }
    }
    renderTimeline();
    renderMapToolsPanel();
    return true;
  } catch {
    if (ui.battle?.battleId === battleId) ui.battle = { ...ui.battle, checkpoints: prevCheckpoints };
    ui.error = '无法连接战斗服务，更新存档钉住状态失败。';
    renderBattle();
    return false;
  }
}

function handleStreamEvent(event) {
  if (!event || typeof event !== 'object') return;
  if (event.scope === 'assistant' && handleAssistantStreamEvent(event)) return;
  if (event.type === 'unit_spoke') {
    if (ui.battle && event.battleId !== ui.battle.battleId) return;
    handleDecisionAiStreamEvent(event);
    return;
  }
  if (event.type === 'activity_start') {
    if (event.scope === 'decision_ai') {
      handleDecisionAiStreamEvent(event);
      return;
    }
    clearPillDismissTimers();
    stopAiTypewriter();
    ui.ai.active = false;
    ui.ai.runs = [];
    ui.ai.currentRunId = null;
    const scope = event.scope || 'battle';
    const actorId = event.actorId ?? ui.battle?.currentUnitId ?? null;
    ensureAiRun(scope, event.label || '', actorId);
    ui.ai.active = true;
    ui.ai.settled = false;
    ui.ai.pinnedToBottom = true;
    ui.ai.lastError = '';
    ui.ai.scope = scope;
    ui.ai.actorId = actorId;
    ui.ai.startedAt = performance.now();
    ui.ai.elapsedSec = 0;
    startAiClock();
    setCompactPillTitle(event.label || 'AI 思考中…', '', true);
    return;
  }
  if (event.type === 'thinking_delta') {
    if (!event.delta) return;
    const run = ensureAiRun(event.scope || ui.ai.scope || 'battle', '', ui.ai.actorId);
    if (!ui.ai.active) {
      clearPillDismissTimers();
      ui.ai.active = true;
      ui.ai.settled = false;
      ui.ai.startedAt = run.startedAt;
      startAiClock();
    }
    const last = run.entries.at(-1);
    const entryScope = event.scope || ui.ai.scope || 'battle';
    if (last && last.kind === 'think' && last.scope === entryScope && last.agentId === event.agentId) {
      last.text += event.delta;
    } else {
      run.entries.push({
        kind: 'think',
        scope: entryScope,
        agentId: event.agentId,
        agentName: event.agentName,
        id: `e-${++ui.ai.nextEntrySeq}`,
        text: event.delta,
        shownLen: 0,
      });
    }
    handleDecisionAiStreamEvent(event);
    const hasTools = run.entries.some(entry => entry.kind === 'tool');
    if (!hasTools) {
      setCompactPillTitle(event.scope === 'setup' ? 'AI 构建战场中…' : 'AI 思考中…', '');
    } else {
      renderAiPill();
    }
    scheduleAiTypewriter();
    return;
  }
  if (event.type === 'text_delta') {
    if (!event.delta) return;
    const run = ensureAiRun(event.scope || ui.ai.scope || 'battle', '', ui.ai.actorId);
    const last = run.entries.at(-1);
    const entryScope = event.scope || ui.ai.scope || 'battle';
    if (last && last.kind === 'text' && last.scope === entryScope && last.agentId === event.agentId) {
      last.text += event.delta;
    } else {
      run.entries.push({
        kind: 'text',
        scope: entryScope,
        agentId: event.agentId,
        agentName: event.agentName,
        id: `e-${++ui.ai.nextEntrySeq}`,
        text: event.delta,
        shownLen: 0,
      });
    }
    handleDecisionAiStreamEvent(event);
    setCompactPillTitle('撰写回复中…', 'text');
    scheduleAiTypewriter();
    return;
  }
  if (event.type === 'tool_plan' || event.type === 'tool_start') {
    const run = ensureAiRun(event.scope || ui.ai.scope || 'battle', '', ui.ai.actorId);
    if (!ui.ai.active) {
      clearPillDismissTimers();
      ui.ai.active = true;
      ui.ai.settled = false;
      ui.ai.startedAt = run.startedAt;
      startAiClock();
    }
    flushAiTypewriter(run);
    let item = run.entries.find(candidate => candidate.kind === 'tool' && candidate.toolCallId === event.toolCallId);
    if (!item) {
      item = {
        kind: 'tool',
        scope: event.scope || ui.ai.scope || 'battle',
        agentId: event.agentId,
        agentName: event.agentName,
        id: `e-${++ui.ai.nextEntrySeq}`,
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        label: event.label,
        status: event.type === 'tool_plan' ? 'plan' : 'running',
      };
      run.entries.push(item);
    } else {
      item.label = event.label;
      if (event.type === 'tool_start' && item.status === 'plan') item.status = 'running';
    }
    handleDecisionAiStreamEvent(event);
    const kind = event.toolName === 'roll_dice' ? 'dice' : event.toolName === 'execute_operations' ? 'exec' : '';
    const opCount = run.entries.filter(candidate => candidate.kind === 'tool' && candidate.toolName === 'execute_operations').length;
    const shortTitle = event.toolName === 'roll_dice'
      ? '🎲 掷骰判定'
      : event.toolName === 'execute_operations'
        ? (event.type === 'tool_plan' ? `拟定 (${opCount}) · ${event.label}` : `执行 · ${event.label}`)
        : event.label;
    setCompactPillTitle(shortTitle, kind);
    return;
  }
  if (event.type === 'tool_end') {
    const item = findAiToolEntry(event.toolCallId);
    if (item) {
      item.summary = event.summary;
      if (event.isError) {
        item.status = 'err';
        setCompactPillTitle(`回滚重试 · ${item.label}`, 'err', true);
      } else if (event.toolName !== 'execute_operations') {
        item.status = 'done';
      }
    }
    renderAiPill();
    handleDecisionAiStreamEvent(event);
    return;
  }
  if (event.type === 'operation_committed') {
    if (ui.battle && event.battleId !== ui.battle.battleId) return;
    clearPillDismissTimers();
    ui.ai.settled = false;
    runtime.playbackQueue.push(event);
    void drainPlaybackQueue();
    return;
  }
  if (event.type === 'question_asked') {
    if (ui.battle && event.battleId !== ui.battle.battleId) return;
    setCompactPillTitle('等待玩家回复…', '', true);
    if (ui.playing || runtime.playbackQueue.length > 0) {
      runtime.pendingQuestion = event.question;
    } else if (ui.battle) {
      runtime.pendingQuestion = null;
      ui.battle = { ...ui.battle, pendingQuestion: event.question };
      renderAskPlayer();
    }
    return;
  }
  if (event.type === 'question_answered') {
    if (ui.battle && event.battleId !== ui.battle.battleId) return;
    runtime.pendingQuestion = null;
    resetAskState();
    if (ui.battle?.pendingQuestion?.questionId === event.questionId) {
      ui.battle = { ...ui.battle, pendingQuestion: null };
    }
    setCompactPillTitle('AI 继续结算…', '', true);
    renderAskPlayer();
    return;
  }
  if (event.type === 'activity_end') {
    handleDecisionAiStreamEvent(event);
    if (event.scope === 'decision_ai') return;
    ui.ai.active = false;
    ui.ai.lastError = event.error || '';
    finishAiPillIfIdle();
    return;
  }
  if (event.type === 'battle_sync') {
    if (!event.battle) return;
    let incoming = event.battle;
    if (runtime.pendingReactionCount > 0 && ui.battle?.battleId === incoming.battleId) {
      const reactionMap = new Map((ui.battle.units ?? []).map(u => [u.id, u.reactions]));
      incoming = {
        ...incoming,
        units: incoming.units.map(u => (reactionMap.has(u.id) ? { ...u, reactions: reactionMap.get(u.id) } : u)),
      };
    }
    const rollbackSync = isSameBattleRollback(ui.battle, incoming);
    if (!rollbackSync && (ui.playing || runtime.playbackQueue.length > 0)) {
      runtime.pendingFinalBattle = incoming;
      if (incoming.pendingQuestion) runtime.pendingQuestion = incoming.pendingQuestion;
      if (ui.battle && incoming.battleId === ui.battle.battleId) {
        const nextBattle = { ...ui.battle };
        if (runtime.pendingAutoControlCount === 0) {
          nextBattle.aiControlledPlayerUnitIds = incoming.aiControlledPlayerUnitIds;
        }
        if (runtime.pendingDecisionAiControlCount === 0) {
          nextBattle.decisionAiUnitIds = incoming.decisionAiUnitIds;
          nextBattle.decisionAgents = incoming.decisionAgents;
          nextBattle.decisionAiEnabled = incoming.decisionAiEnabled;
        }
        if (runtime.pendingReactionCount === 0) {
          const incomingReactions = new Map((incoming.units ?? []).map(u => [u.id, u.reactions]));
          nextBattle.units = nextBattle.units.map(u => (incomingReactions.has(u.id)
            ? { ...u, reactions: incomingReactions.get(u.id) }
            : u));
        }
        nextBattle.assistantEnabled = incoming.assistantEnabled;
        nextBattle.assistantBusy = incoming.assistantBusy;
        nextBattle.assistantMessages = incoming.assistantMessages;
        ui.battle = nextBattle;
        renderParty();
        renderDock();
        renderInitiative();
        renderAssistantBear();
      }
    } else {
      runtime.pendingQuestion = null;
      applyBattle(incoming);
      renderBattle();
    }
  }
}

function handleRightClick() {
  const result = stepCancelSelection();
  if (result === 'none') return;
  hideTip();
  renderDock();
  renderParty();
  renderInitiative();
  renderTokens();
  renderOverlay();
}

function renderMapToolsPanel() {
  renderMapTools({
    toggleHeightMap,
    toggleViewMode,
  });
}

function renderBattle() {
  renderHeightMap();
  renderTokens();
  renderInitiative();
  renderParty();
  renderDock();
  renderOverlay();
  renderHeightLabels();
  renderMapToolsPanel();
  renderLog();
  renderAiPill();
  renderAskPlayer();
  renderBattleStatus();
  renderSettleModal();
  renderTimeline();
  renderDecisionAiOverlays();
  renderDecisionAiMenu();
  renderDecisionAiDossier();
  renderAssistantBear();
}

Object.assign(hooks, {
  renderBattle,
  applyBattle,
  requestBattle,
  sendAction,
  answerQuestion,
  setReactionPolicy,
  toggleUnitAutoControl,
  toggleUnitDecisionAiControl,
  toggleAllDecisionAiControl,
  openDecisionAiDossier,
  closeDecisionAiDossier,
  toggleDecisionAiMenu,
  closeDecisionAiMenu,
  toggleDecisionAiSpoilerFree,
  renderDecisionAiOverlays,
  renderDecisionAiMenu,
  renderDecisionAiDossier,
  sendAssistantChat,
  abortAssistant,
  clearAssistant,
  toggleBearHidden,
  renderAssistantBear,
  clickCell,
  handleRightClick,
  onStageFrame: (scene, board) => {
    redrawActiveTrail(scene, board);
    renderDecisionAiOverlays();
  },
  toggleViewMode,
  skipPlayback,
  lookAt,
  renderOverlay,
  renderTokens,
  renderDock,
  renderParty,
  renderInitiative,
  renderMapTools: renderMapToolsPanel,
  syncBearGeometry,
  renderHeightLabels,
  renderHeightMap,
  renderAiPill,
  renderAskPlayer,
  openSettleModal,
  closeSettleModal,
  confirmEarlySettle,
  openTimeline,
  closeTimeline,
  toggleTimeline,
  quickUndo,
  rollbackToCheckpoint,
  toggleCheckpointPin,
  renderTimeline,
  inspectUnitInDock,
  exitDockInspect,
  clearSelectedAction,
  submitPropTarget: prop => submitSelectedAction({ kind: 'prop', propId: prop.id }),
  hideTip,
  showTip,
});

function boot() {
  initHostBridge();
  registerHostActions({
    toggleDecisionAiMenu: () => toggleDecisionAiMenu(),
    toggleAssistantHidden: () => toggleBearHidden(),
    isAssistantHidden: () => Boolean(ui.assistant.hidden),
    refreshBattleStatus: () => renderBattleStatus(),
  });

  addEventListener('click', () => {
    if (ui.decisionAi.menuOpen) closeDecisionAiMenu();
    if (ui.assistant.gearMenuOpen) closeBearGearMenu();
  });

  addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement && (
      event.target.classList.contains('remote-portrait')
      || event.target.classList.contains('prop-art-img')
    )) {
      const container = event.target.closest('.por');
      if (container) container.classList.remove('has-portrait');
      event.target.remove();
    }
  }, true);

  addEventListener('keydown', event => {
    if (handleTimelineKeydown(event)) return;
    if (handleAskKeydown(event)) return;
    if (event.key === 'Escape') {
      const introLayer = $('#battle-intro');
      if (introLayer && !introLayer.hidden) stopBattleTitleIntro();
      else if (ui.decisionAi.dossierAgentId) closeDecisionAiDossier();
      else if (ui.decisionAi.menuOpen) closeDecisionAiMenu();
      else if (ui.assistant.gearMenuOpen) closeBearGearMenu();
      else if (ui.assistant.open) toggleBearPanel(false);
      else if (ui.decisionAi.popoverOpen) {
        ui.decisionAi.popoverOpen = false;
        renderDecisionAiOverlays();
      }
      else if (ui.settleOpen) closeSettleModal();
      else handleRightClick();
      return;
    }
    if (event.target.closest?.('button, input, textarea, [contenteditable]')) return;
    if (!ui.battle) return;
    if ((event.key === '/' || event.key === '?') && !event.ctrlKey && !event.metaKey && !event.altKey && ui.battle?.assistantEnabled) {
      event.preventDefault();
      toggleBearPanel(true);
    } else if ((event.key === 'h' || event.key === 'H') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      toggleHeightMap();
    } else if ((event.key === 'v' || event.key === 'V') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      toggleViewMode();
    } else if ((event.key === 't' || event.key === 'T') && !event.ctrlKey && !event.metaKey && !event.altKey && hasTerrainTintData(ui.battle)) {
      toggleTerrainLayer();
    } else if (event.key === '[' || event.key === ']') {
      flipPage(event.key === ']' ? 1 : -1);
    } else if (/^[1-9]$/.test(event.key) && !ui.dockInspectId && (ui.tab === 'skills' || ui.tab === 'items' || ui.tab === 'equipments') && canAct()) {
      const slot = $('#dock .grid')?.children[Number(event.key) - 1];
      if (slot?.dataset.actionKind && slot?.dataset.actionId) {
        selectAction(slot.dataset.actionKind, slot.dataset.actionId);
      }
    }
  });

  addEventListener('resize', () => {
    if (ui.battle && computeDockCols() !== ui.dockCols) {
      renderDock();
    }
    syncMapToolsLayout();
    syncBearGeometry();
  });

  if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    new MutationObserver(() => syncMapToolsLayout()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-airp-fullscreen'],
    });
  }

  initStage();
  loadPropIcons().then(() => {
    subscribeBattleStream(handleStreamEvent);
    return requestBattle();
  });
}

boot();
