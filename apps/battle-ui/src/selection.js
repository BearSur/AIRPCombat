import {
  activeControlUnit,
  alive,
  canAct,
  currentUnit,
  findUnit,
  inMap,
  isAutoControlled,
  isPlayer,
  resetSelectedAction,
  resource,
  ui,
  unitAt,
} from './state.js';
import { resolveMovePreview, resolveSelectedAction, sameCell } from './targeting.js';

export function clearMovePreview(state = ui) {
  state.pendingMoveCell = null;
  state.pendingMovePath = null;
  state.cellTipExpanded = false;
}

export function clearCellSelection(state = ui) {
  state.selectedMapCell = null;
  state.cellTipExpanded = false;
}

export function clearJumpPreview(state = ui) {
  state.pendingJumpCell = null;
}

export function clearMapIntents(state = ui) {
  clearMovePreview(state);
  clearCellSelection(state);
  clearJumpPreview(state);
}

/**
 * 判断当前是否选中了本回合可由玩家手动操控的行动角色。
 */
export function canControlSelectedUnit(state = ui) {
  if (!canAct(state)) return false;
  const actor = currentUnit(state.battle);
  if (!actor || !alive(actor)) return false;
  return state.dockOpen !== false && state.selectedUnitId === actor.id && !state.dockInspectId;
}

/**
 * 同步 dockInspectId 与 selectedUnitId 的语义关系。
 */
function syncInspectId(state = ui) {
  const active = activeControlUnit(state.battle);
  if (!state.selectedUnitId) {
    state.dockInspectId = null;
    state.dockOpen = false;
    return;
  }
  state.dockOpen = true;
  if (active && state.selectedUnitId === active.id) {
    state.dockInspectId = null;
  } else {
    state.dockInspectId = state.selectedUnitId;
  }
}

/**
 * 选中或切换选中角色：
 * - 点击未选中角色：选中并展开底栏；
 * - 再次点击当前已选中角色（且未指定特定 tab）：取消选中并收起底栏。
 */
export function toggleUnitSelection(unitId, { tab, allowDeselect = true } = {}, state = ui) {
  const unit = findUnit(unitId, state.battle);
  if (!unit) return { action: 'none' };

  clearMapIntents(state);

  if (allowDeselect && !tab && state.dockOpen && state.selectedUnitId === unit.id) {
    resetSelectedAction();
    state.selectedUnitId = null;
    syncInspectId(state);
    return { action: 'deselected', unit };
  }

  const active = activeControlUnit(state.battle);
  const wasInspecting = Boolean(state.dockInspectId);
  if (active && unit.id === active.id) {
    state.selectedUnitId = unit.id;
    state.dockInspectId = null;
    state.dockOpen = true;
    state.tab = tab || state.prevPlayerTab || 'skills';
    state.page = 0;
  } else {
    if (!wasInspecting && state.dockOpen) state.prevPlayerTab = state.tab;
    resetSelectedAction();
    state.selectedUnitId = unit.id;
    state.dockInspectId = unit.id;
    state.dockOpen = true;
    state.tab = tab || 'buffs';
    state.page = 0;
  }
  return { action: 'selected', unit };
}

/**
 * 取消当前选中角色并收起底部状态栏。
 */
export function deselectUnit(state = ui) {
  if (!state.selectedUnitId && !state.dockOpen && !state.dockInspectId) return false;
  resetSelectedAction();
  clearMapIntents(state);
  state.selectedUnitId = null;
  syncInspectId(state);
  return true;
}

/**
 * 从只读查看态返回当前操控角色（并保持底栏展开）。
 */
export function returnToActiveUnit(state = ui) {
  const active = activeControlUnit(state.battle);
  if (!active) {
    deselectUnit(state);
    return false;
  }
  clearMapIntents(state);
  state.selectedUnitId = active.id;
  state.dockInspectId = null;
  state.dockOpen = true;
  state.tab = state.prevPlayerTab || 'skills';
  state.page = 0;
  return true;
}

/**
 * 在开局或切换回合时自动同步选中角色与底栏展开状态。
 */
export function syncSelectionOnTurnChange(battle, { isNewBattle = false, changedTurn = false } = {}, state = ui) {
  if (!battle) return;
  if (isNewBattle || changedTurn) {
    state.page = 0;
    resetSelectedAction();
    clearMapIntents(state);
    state.hoveredCell = null;
    const now = currentUnit(battle);
    const active = activeControlUnit(battle);
    // 轮到我方可手动操控角色时自动选中并展开底栏
    if (now && isPlayer(now, battle) && alive(now) && !isAutoControlled(now, battle)) {
      state.selectedUnitId = now.id;
      state.dockInspectId = null;
      state.dockOpen = true;
      state.tab = state.prevPlayerTab || 'skills';
    } else if (isNewBattle && active) {
      state.selectedUnitId = active.id;
      state.dockInspectId = null;
      state.dockOpen = true;
      state.tab = 'skills';
    } else if (state.selectedUnitId && !findUnit(state.selectedUnitId, battle)) {
      resetSelectedAction();
      clearMapIntents(state);
      state.selectedUnitId = null;
      syncInspectId(state);
    }
    return;
  }
  if (state.selectedUnitId && !findUnit(state.selectedUnitId, battle)) {
    resetSelectedAction();
    clearMapIntents(state);
    state.selectedUnitId = null;
    syncInspectId(state);
  }
}

/**
 * 处理地图格子点击（不含已选中技能/物品的释放分支）：
 * - 点到角色：切换选中/取消选中
 * - 已选中本回合可行动角色且有移动力：第 1 下预览移动路线，第 2 下同格确认移动
 * - 未选中可行动角色（或无移动力）：第 1 下选格，第 2 下同格居中（含 Z 轴）
 */
export function handleEmptyOrUnitCellClick(cell, hitUnit = null, state = ui) {
  if (!inMap(cell, state.battle)) return { type: 'noop' };
  const unit = hitUnit ?? unitAt(cell, state.battle);
  if (unit) {
    const result = toggleUnitSelection(unit.id, {}, state);
    return { type: result.action === 'selected' ? 'selectUnit' : 'deselectUnit', unit };
  }

  const actor = currentUnit(state.battle);
  const hasBlockingProp = Boolean(
    state.battle?.extensions?.['builtin.terrain-props']?.props?.some(
      prop => prop.blocksMovement && prop.gridPosition?.x === cell.x && prop.gridPosition?.y === cell.y,
    ),
  );
  if (!hasBlockingProp && canControlSelectedUnit(state) && actor && resource(actor, 'MOVE').current > 0) {
    if (state.pendingMoveCell) {
      const preview = resolveMovePreview(actor, state.pendingMoveCell, state.battle);
      if (preview.canConfirm && (sameCell(state.pendingMoveCell, cell) || sameCell(preview.destCell, cell))) {
        clearMapIntents(state);
        return { type: 'confirmMove', cell: { x: preview.destCell.x, y: preview.destCell.y } };
      }
      if (!preview.canConfirm && sameCell(state.pendingMoveCell, cell)) {
        clearMovePreview(state);
        return { type: 'previewMove', cell: null };
      }
    }
    state.pendingMoveCell = { x: cell.x, y: cell.y };
    state.pendingMovePath = null;
    state.selectedMapCell = null;
    state.cellTipExpanded = false;
    return { type: 'previewMove', cell: { x: cell.x, y: cell.y } };
  }

  // 未选中可行动角色（底栏收起 / 查看他人 / 敌方回合 / 移动力耗尽）：第 1 下选格，第 2 下居中
  if (sameCell(state.selectedMapCell, cell)) {
    return { type: 'centerCell', cell: { x: cell.x, y: cell.y } };
  }
  state.selectedMapCell = { x: cell.x, y: cell.y };
  state.cellTipExpanded = false;
  clearMovePreview(state);
  return { type: 'selectCell', cell: { x: cell.x, y: cell.y } };
}

/**
 * 统一的右键短按 / ESC 退级取消：
 * 选中技能 → 移动预览 → 预选居中格 → 取消选中角色并收起底栏
 */
export function stepCancelSelection(state = ui) {
  if (state.pendingJumpCell) {
    clearJumpPreview(state);
    return 'clearedJumpPreview';
  }
  if (resolveSelectedAction(currentUnit(state.battle), state)) {
    resetSelectedAction();
    return 'clearedAction';
  }
  if (state.pendingMoveCell) {
    clearMovePreview(state);
    return 'clearedMovePreview';
  }
  if (state.selectedMapCell) {
    clearCellSelection(state);
    return 'clearedSelectedCell';
  }
  if (state.selectedUnitId || state.dockOpen || state.dockInspectId) {
    deselectUnit(state);
    return 'deselectedUnit';
  }
  return 'none';
}
