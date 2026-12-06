import { ACTION_COST_LABELS } from './icons.js';
import { alive, canAct, cellHeightAt, currentUnit, findUnit, resource, ui } from './state.js';

export function gridDistance121(deltaA, deltaB) {
  const absA = Math.abs(deltaA);
  const absB = Math.abs(deltaB);
  return Math.max(absA, absB) + Math.floor(Math.min(absA, absB) / 2);
}

export function gridDistance3D121(from, to) {
  const planar = gridDistance121(to.x - from.x, to.y - from.y);
  const vertical = Math.abs(to.height - from.height);
  return gridDistance121(planar, vertical);
}

export function isDirectionalTargeting(targeting) {
  if (targeting?.mode !== 'area') return false;
  return targeting.shape === 'line' || targeting.shape === 'cone' || targeting.shape === 'sector';
}

export function sameCell(left, right) {
  return Boolean(left && right && left.x === right.x && left.y === right.y);
}

// 与后端 radiusHelper.ts 的 getAreaCoveredCells 同步。
export function cellsInArea(actorPos, targetPos, targeting, battle = ui.battle) {
  const { radius, shape = 'circle', innerRadius = 1 } = targeting;
  if (!battle || radius === undefined || !Number.isFinite(radius) || radius < 0) return [];
  const directional = isDirectionalTargeting(targeting);
  const remote = targeting.mode === 'area' && targeting.origin === 'target';
  const start = targeting.mode === 'self' || (directional && !remote) ? actorPos : targetPos;
  const startCoord = { x: start.x, y: start.y, height: cellHeightAt(start.x, start.y, battle) };
  const dx = targetPos.x - actorPos.x;
  const dy = targetPos.y - actorPos.y;
  const length = Math.hypot(dx, dy);
  if (directional && length === 0) return [];
  const ux = directional ? dx / length : 0;
  const uy = directional ? dy / length : 0;
  const epsilon = 1e-6;
  const width = targeting.mode === 'area' ? (targeting.width ?? 1) : 1;
  const defaultAngle = shape === 'cone' ? 60 : 90;
  const angle = targeting.mode === 'area' ? (targeting.angleDegrees ?? defaultAngle) : defaultAngle;
  const cosHalf = Math.cos((angle / 2) * Math.PI / 180) - epsilon;
  const minX = Math.max(0, Math.ceil(start.x - radius));
  const maxX = Math.min(battle.width - 1, Math.floor(start.x + radius));
  const minY = Math.max(0, Math.ceil(start.y - radius));
  const maxY = Math.min(battle.height - 1, Math.floor(start.y + radius));
  const cells = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const distance = gridDistance3D121(startCoord, { x, y, height: cellHeightAt(x, y, battle) });
      if (distance > radius || (shape === 'ring' && distance < innerRadius)) continue;
      if (directional) {
        const rx = x - start.x;
        const ry = y - start.y;
        if (shape === 'line') {
          const projection = rx * ux + ry * uy;
          const perpendicular = Math.abs(-rx * uy + ry * ux);
          if ((remote ? projection < -epsilon : projection <= epsilon) || perpendicular > width / 2 + epsilon) {
            continue;
          }
        } else {
          const offsetLength = Math.hypot(rx, ry);
          if (offsetLength === 0 ? !remote : (rx * dx + ry * dy) / (offsetLength * length) < cosHalf) {
            continue;
          }
        }
      }
      cells.push({ x, y });
    }
  }
  return cells;
}

export function isMultiTarget(targeting) {
  return (targeting?.mode === 'unit' || targeting?.mode === 'cell') && targeting.maxTargets > 1;
}

export function multiTargetKey(target) {
  return target.kind === 'unit' ? target.unitId : `${target.x},${target.y}`;
}

export function resolveSelectedAction(unit = currentUnit(), state = ui) {
  if (!state.selectedAction || !unit) return null;
  const { kind, id } = state.selectedAction;
  const list = kind === 'item' ? unit.items : kind === 'equipment' ? unit.equipments : unit.skills;
  const entry = list?.find(candidate => candidate.id === id);
  if (!entry) return null;
  return {
    kind,
    entry,
    targeting: kind === 'equipment' ? { mode: 'self' } : (entry.targeting ?? { mode: 'any' }),
  };
}

export function isEvacuationProp(prop) {
  return Boolean(prop && (prop.category === 'evacuation' || prop.visual?.iconKey === 'exit'));
}

export function isUnitOnEvacuationPoint(unit, battle = ui.battle) {
  if (!unit || !alive(unit) || !battle) return false;
  const props = battle.extensions?.['builtin.terrain-props']?.props;
  if (!Array.isArray(props) || !props.length) return false;
  return props.some(prop => isEvacuationProp(prop)
    && prop.gridPosition?.x === unit.position?.x
    && prop.gridPosition?.y === unit.position?.y);
}

export function actionUnavailableReason(unit, kind, entry, battle = ui.battle) {
  if (!unit || !entry) return '当前无法操作';
  if (kind === 'item') return (entry.count ?? 0) > 0 ? '' : '物品数量已耗尽';
  if (kind === 'equipment') return '';
  if (kind === 'skill') {
    if ((entry.remainingCooldown ?? 0) > 0) return `冷却中（剩余 ${entry.remainingCooldown} 回合）`;
    if (entry.remainingUses === 0) return '本场使用次数已耗尽';
    if ((entry.kind === 'basicAttack' || entry.kind === 'dash' || entry.kind === 'defend'
      || entry.kind === 'disengage' || entry.kind === 'help' || entry.kind === 'throw')
      && resource(unit, 'ACTION').current <= 0) {
      return '本回合没有可用的动作';
    }
    if (entry.kind === 'jump') {
      if (resource(unit, 'BONUS_ACTION').current <= 0) return '本回合没有可用的附赠动作';
      if (resource(unit, 'MOVE').current <= 0) return '本回合没有可用的移动力';
    }
    if ((entry.kind === 'shove' || entry.kind === 'interact' || entry.kind === 'grab') && resource(unit, 'BONUS_ACTION').current <= 0) {
      return '本回合没有可用的附赠动作';
    }
    if (entry.kind === 'evacuate') {
      if (resource(unit, 'ACTION').current <= 0) return '本回合没有可用的动作';
      if (resource(unit, 'BONUS_ACTION').current <= 0) return '本回合没有可用的附赠动作';
      if (!isUnitOnEvacuationPoint(unit, battle)) return '需先移动至绿色撤离点上';
    }
    if (entry.costSpec && !entry.costSpec.conditional) {
      const { action: actionCost, actionAmount = 1, resources } = entry.costSpec;
      if (actionCost && actionCost !== 'NONE') {
        const current = resource(unit, actionCost).current;
        if (current < actionAmount) {
          const label = ACTION_COST_LABELS[actionCost] ?? actionCost;
          return actionAmount > 1
            ? `${label}不足（需 ${actionAmount}，当前 ${current}）`
            : `本回合没有可用的${label}`;
        }
      }
      for (const item of resources ?? []) {
        const current = resource(unit, item.resource).current;
        if (current < item.amount) {
          return `${item.resource} 不足（需 ${item.amount}，当前 ${current}）`;
        }
      }
    }
  }
  return '';
}

export function actionAvailable(unit, kind, entry, state = ui) {
  if (!canAct(state) || !entry) return false;
  return actionUnavailableReason(unit, kind, entry, state.battle) === '';
}

export function delayTurnUnavailableReason(state = ui) {
  if (!canAct(state)) return '当前无法操作';
  const unit = currentUnit(state.battle);
  const { turnOrder, delayedUnitIds } = state.battle;
  if (!unit || !alive(unit)) return '当前角色无法行动';
  if (delayedUnitIds?.includes(unit.id)) return '当前角色本轮已经延迟过行动';
  const turnIndex = turnOrder.indexOf(unit.id);
  const hasLivingSuccessor = turnIndex >= 0 && turnOrder.slice(turnIndex + 1).some(id => {
    const nextUnit = findUnit(id, state.battle);
    return nextUnit && alive(nextUnit);
  });
  if (!hasLivingSuccessor) return '当前角色已是本轮最后一位可行动单位，无法继续延迟';
  const hasFullCoreResources = ['ACTION', 'BONUS_ACTION', 'MOVE'].every(key => {
    const { current, max } = resource(unit, key);
    return current >= max;
  });
  if (!hasFullCoreResources) return '本回合已执行过行动或移动，无法延迟行动';
  return '';
}

export function canDelayTurn(state = ui) {
  return delayTurnUnavailableReason(state) === '';
}

export function targetingLabel(targeting) {
  if (!targeting) return undefined;
  if (isMultiTarget(targeting)) {
    const type = targeting.mode === 'unit' ? '个角色' : '个空地格子';
    const repeat = targeting.allowDuplicate ? '（可重复指定）' : '';
    return `最多 ${targeting.maxTargets} ${type}${repeat}`;
  }
  switch (targeting.mode) {
    case 'unit': return '指向角色';
    case 'cell': return '空地落点';
    case 'area': {
      const { radius, shape = 'circle', origin } = targeting;
      const names = { circle: '圆形', ring: '环形', line: '直线', cone: '锥形', sector: '扇形' };
      const size = shape === 'line' ? '长度' : '半径';
      const extension = isDirectionalTargeting(targeting) && origin === 'target' ? '（远程落点延伸）' : '';
      return `${size} ${radius} 格${names[shape]}${extension}`;
    }
    case 'self': {
      if (targeting.radius === undefined) return '自身';
      const shape = targeting.shape === 'ring' ? '环形' : '圆形';
      return `自身（半径 ${targeting.radius} 格${shape}）`;
    }
    default: return undefined;
  }
}

export function selectedTargetMarkers(targeting, multiTargets = ui.multiTargets) {
  const markers = new Map();
  if (!isMultiTarget(targeting)) return markers;
  for (const [index, target] of multiTargets.entries()) {
    const key = multiTargetKey(target);
    const marker = markers.get(key);
    if (marker) marker.count++;
    else markers.set(key, { target, index: index + 1, count: 1 });
  }
  return markers;
}

export function targetMarkerLabel(marker, targeting) {
  return targeting.allowDuplicate ? `×${marker.count}` : String(marker.index);
}

export function previewFastestPath(from, to, unitId, battle = ui.battle) {
  const unreachable = {
    reachable: false,
    moveCost: Infinity,
    path: [],
    stepDetails: [],
    hazards: [],
    opportunityAttackers: [],
  };
  if (!battle || !from || !to) return unreachable;
  const { width, height } = battle;
  const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
  if (!onMap(from.x, from.y) || !onMap(to.x, to.y)) return unreachable;
  if (from.x === to.x && from.y === to.y) {
    return {
      reachable: true,
      moveCost: 0,
      path: [{ x: from.x, y: from.y }],
      stepDetails: [{
        x: from.x,
        y: from.y,
        stepCost: 0,
        cumulativeCost: 0,
        extraCost: 0,
        terrainNames: [],
        dangerLabels: [],
        opportunityAttackers: [],
        isDanger: false,
      }],
      hazards: [],
      opportunityAttackers: [],
    };
  }

  const key = (x, y) => `${x},${y}`;
  const mover = findUnit(unitId, battle);
  const startDiag = battle.turnDiagonalSteps?.[unitId] ?? 0;
  const occupied = new Set(
    battle.units.filter(u => u.id !== unitId && alive(u)).map(u => key(u.position.x, u.position.y)),
  );

  const ext = battle.extensions?.['builtin.terrain-props'] ?? null;
  const surfaceCells = new Map();
  for (const surface of ext?.surfaceEffects ?? []) {
    for (const cell of surface.cells ?? []) {
      const ck = key(cell.x, cell.y);
      const list = surfaceCells.get(ck) ?? [];
      list.push(surface);
      surfaceCells.set(ck, list);
    }
  }
  const propCells = new Map();
  for (const prop of ext?.props ?? []) {
    const ck = key(prop.gridPosition.x, prop.gridPosition.y);
    const list = propCells.get(ck) ?? [];
    list.push(prop);
    propCells.set(ck, list);
  }

  function addUnique(list, value) {
    if (value && !list.includes(value)) list.push(value);
  }

  function evalStep(fx, fy, tx, ty) {
    if (!onMap(tx, ty) || occupied.has(key(tx, ty))) return null;
    const rise = cellHeightAt(tx, ty, battle) - cellHeightAt(fx, fy, battle);
    if (Math.abs(rise) > 1) return null;

    let extra = rise > 0 ? 1 : 0;
    const hazards = [];
    const terrainNames = [];
    const dangerLabels = [];
    for (const surface of surfaceCells.get(key(tx, ty)) ?? []) {
      if (surface.passable === false) return null;
      const cost = surface.extraMoveCost ?? 0;
      extra += cost;
      addUnique(terrainNames, surface.name);
      if (surface.hazardLabel) addUnique(dangerLabels, surface.hazardLabel);
      if (!surface.fromMap || surface.hazardLabel || cost > 0) {
        hazards.push(surface.hazardLabel || surface.name);
      }
    }
    for (const prop of propCells.get(key(tx, ty)) ?? []) {
      if (prop.blocksMovement) return null;
      addUnique(terrainNames, prop.name);
      if (prop.hazardLabel) addUnique(dangerLabels, prop.hazardLabel);
      hazards.push(prop.hazardLabel || prop.name);
    }
    return { extra, hazards, terrainNames, dangerLabels };
  }

  const startNode = {
    x: from.x,
    y: from.y,
    cost: 0,
    diag: startDiag,
    steps: 0,
    prev: null,
    extraCost: 0,
    hazards: [],
    terrainNames: [],
    dangerLabels: [],
  };
  const nodeKey = n => `${n.x},${n.y},${n.diag % 2}`;
  const best = new Map([[nodeKey(startNode), startNode]]);
  const open = [startNode];
  const cheaper = (a, b) => a.cost < b.cost || (a.cost === b.cost && a.steps < b.steps);

  while (open.length) {
    open.sort((a, b) => (a.cost - b.cost) || (a.steps - b.steps));
    const node = open.shift();
    if (best.get(nodeKey(node)) !== node) continue;
    if (node.x === to.x && node.y === to.y) {
      const chain = [];
      for (let cur = node; cur; cur = cur.prev) chain.push(cur);
      chain.reverse();
      const path = chain.map(cur => ({ x: cur.x, y: cur.y }));
      const hazardSet = new Set();
      const stepDetails = chain.map((cur, index) => {
        for (const label of cur.hazards) hazardSet.add(label);
        return {
          x: cur.x,
          y: cur.y,
          stepCost: index === 0 ? 0 : cur.cost - chain[index - 1].cost,
          cumulativeCost: cur.cost,
          extraCost: cur.extraCost,
          terrainNames: [...cur.terrainNames],
          dangerLabels: [...cur.dangerLabels],
          opportunityAttackers: [],
          isDanger: cur.dangerLabels.length > 0,
        };
      });
      const controlled = new Set(['眩晕', '冻结', '睡眠', '石化', '昏迷', '强控']);
      const opportunityAttackers = [];
      if (mover) {
        const raised = p => ({ x: p.x, y: p.y, height: cellHeightAt(p.x, p.y, battle) });
        const pts = path.map(raised);
        for (const enemy of battle.units) {
          if (enemy.teamId === mover.teamId || !alive(enemy)) continue;
          if (enemy.buffs?.some(b => b.remainingRounds !== 0 && controlled.has(b.name))) continue;
          const ep = raised(enemy.position);
          for (let i = 1; i < pts.length; i++) {
            if (gridDistance3D121(ep, pts[i - 1]) === 1 && gridDistance3D121(ep, pts[i]) > 1) {
              opportunityAttackers.push(enemy.name);
              stepDetails[i].opportunityAttackers.push(enemy.name);
              stepDetails[i].isDanger = true;
              break;
            }
          }
        }
      }
      return {
        reachable: true,
        moveCost: node.cost,
        path,
        stepDetails,
        hazards: [...hazardSet],
        opportunityAttackers,
      };
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = node.x + dx;
        const ny = node.y + dy;
        const step = evalStep(node.x, node.y, nx, ny);
        if (!step) continue;
        const diagonal = dx !== 0 && dy !== 0;
        if (diagonal && !evalStep(node.x, node.y, nx, node.y) && !evalStep(node.x, node.y, node.x, ny)) continue;
        const next = {
          x: nx,
          y: ny,
          cost: node.cost + 1 + (diagonal ? node.diag % 2 : 0) + step.extra,
          diag: node.diag + (diagonal ? 1 : 0),
          steps: node.steps + 1,
          prev: node,
          extraCost: step.extra,
          hazards: step.hazards,
          terrainNames: step.terrainNames,
          dangerLabels: step.dangerLabels,
        };
        const nk = nodeKey(next);
        const prevBest = best.get(nk);
        if (prevBest && !cheaper(next, prevBest)) continue;
        best.set(nk, next);
        open.push(next);
      }
    }
  }
  return unreachable;
}

export function resolveMovePreview(actor, targetCell, battle = ui.battle) {
  const moveLeft = actor ? resource(actor, 'MOVE').current : 0;
  const empty = {
    reachable: false,
    canConfirm: false,
    clipped: false,
    targetCell,
    destCell: targetCell,
    moveCost: 0,
    moveLeft,
    path: [],
    stepDetails: [],
    hazards: [],
    opportunityAttackers: [],
    hasDanger: false,
  };
  if (!actor || !targetCell || !battle) return empty;
  const raw = previewFastestPath(actor.position, targetCell, actor.id, battle);
  if (!raw.reachable) return empty;
  if (raw.path.length <= 1) {
    return {
      ...empty,
      reachable: true,
      destCell: { x: actor.position.x, y: actor.position.y },
      path: raw.path,
      stepDetails: raw.stepDetails,
    };
  }
  let lastIdx = 0;
  for (let i = 1; i < raw.stepDetails.length; i++) {
    if (raw.stepDetails[i].cumulativeCost <= moveLeft) lastIdx = i;
    else break;
  }
  if (lastIdx === 0) return empty;
  const clipped = lastIdx < raw.stepDetails.length - 1;
  const path = clipped ? raw.path.slice(0, lastIdx + 1) : raw.path;
  const stepDetails = clipped ? raw.stepDetails.slice(0, lastIdx + 1) : raw.stepDetails;
  const destCell = path[path.length - 1];
  const moveCost = stepDetails[stepDetails.length - 1].cumulativeCost;
  const hazardSet = new Set();
  const oppSet = new Set();
  let hasDanger = false;
  for (let i = 1; i < stepDetails.length; i++) {
    const step = stepDetails[i];
    if (step.isDanger) hasDanger = true;
    for (const label of step.dangerLabels) hazardSet.add(label);
    for (const name of step.opportunityAttackers) oppSet.add(name);
  }
  return {
    reachable: true,
    canConfirm: moveCost > 0,
    clipped,
    targetCell,
    destCell,
    moveCost,
    moveLeft,
    path,
    stepDetails,
    hazards: [...hazardSet],
    opportunityAttackers: [...oppSet],
    hasDanger,
  };
}

export function findGridPath(from, to, unitId, battle = ui.battle) {
  const preview = previewFastestPath(from, to, unitId, battle);
  if (preview.reachable && preview.path.length) return preview.path;
  if (!battle || (from.x === to.x && from.y === to.y)) return [from];
  return [from, to];
}

/**
 * 本地跳跃预判（模式 B）：
 * 复用 1-2-1 平面距离 + 爬升消耗、射线高度/高大障碍阻挡与 MOVE 预算，
 * 若目标格被阻挡、超预算或不可站立，自动沿射线截断到最远合法落点；
 * 中间格不输出危险浮字，仅回报起跳借机与最终落点状态（地形/地表/陷阱/坠落伤害）。
 */
export function resolveJumpPreview(actor, targetCell, battle = ui.battle) {
  const moveLeft = actor ? resource(actor, 'MOVE').current : 0;
  const empty = {
    reachable: false,
    canConfirm: false,
    clipped: false,
    targetCell,
    destCell: targetCell,
    blockedAt: null,
    blockedReason: '',
    fromHeight: 0,
    toHeight: 0,
    planarDistance: 0,
    climbCost: 0,
    moveCost: 0,
    moveLeft,
    dropHeight: 0,
    fallDamageDice: 0,
    landingTerrainNames: [],
    landingDangerLabels: [],
    takeoffOpportunityAttackers: [],
    hasDanger: false,
  };
  if (!actor || !targetCell || !battle) return empty;
  const { width, height } = battle;
  const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
  const from = actor.position;
  if (!onMap(from.x, from.y) || !onMap(targetCell.x, targetCell.y)) return empty;
  if (from.x === targetCell.x && from.y === targetCell.y) return empty;

  const key = (x, y) => `${x},${y}`;
  const fromHeight = cellHeightAt(from.x, from.y, battle);
  const occupied = new Set(
    battle.units.filter(u => u.id !== actor.id && alive(u)).map(u => key(u.position.x, u.position.y)),
  );
  const ext = battle.extensions?.['builtin.terrain-props'] ?? null;
  const surfaceCells = new Map();
  for (const surface of ext?.surfaceEffects ?? []) {
    for (const cell of surface.cells ?? []) {
      const ck = key(cell.x, cell.y);
      const list = surfaceCells.get(ck) ?? [];
      list.push(surface);
      surfaceCells.set(ck, list);
    }
  }
  const propCells = new Map();
  for (const prop of ext?.props ?? []) {
    const ck = key(prop.gridPosition.x, prop.gridPosition.y);
    const list = propCells.get(ck) ?? [];
    list.push(prop);
    propCells.set(ck, list);
  }

  function isCellStandable(x, y) {
    if (!onMap(x, y) || (x === from.x && y === from.y)) return false;
    if (occupied.has(key(x, y))) return false;
    for (const surface of surfaceCells.get(key(x, y)) ?? []) {
      if (surface.passable === false) return false;
    }
    for (const prop of propCells.get(key(x, y)) ?? []) {
      if (prop.blocksMovement) return false;
    }
    return true;
  }

  function blocksAir(x, y, clearanceHeight) {
    if (cellHeightAt(x, y, battle) > clearanceHeight) return 'height';
    for (const prop of propCells.get(key(x, y)) ?? []) {
      if (prop.blocksLineOfSight) return 'prop';
    }
    for (const surface of surfaceCells.get(key(x, y)) ?? []) {
      if (surface.blocksLineOfSight) return 'surface';
    }
    return null;
  }

  function evaluateRay(to) {
    const toHeight = cellHeightAt(to.x, to.y, battle);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const planarDistance = gridDistance121(dx, dy);
    const climbCost = Math.max(0, toHeight - fromHeight);
    const moveCost = planarDistance + climbCost;
    const dropHeight = Math.max(0, fromHeight - toHeight);
    const fallDamageDice = dropHeight >= 3 ? dropHeight - 2 : 0;
    const clearanceHeight = Math.max(fromHeight, toHeight);
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    let blocker = null;
    for (let step = 1; step < steps; step++) {
      const cx = Math.round(from.x + (dx * step) / steps);
      const cy = Math.round(from.y + (dy * step) / steps);
      if ((cx === from.x && cy === from.y) || (cx === to.x && cy === to.y)) continue;
      const reason = blocksAir(cx, cy, clearanceHeight);
      if (reason) {
        blocker = { x: cx, y: cy, reason };
        break;
      }
    }
    return { to, fromHeight, toHeight, planarDistance, climbCost, moveCost, dropHeight, fallDamageDice, blocker };
  }

  const full = evaluateRay(targetCell);
  let chosen = null;
  let clipped = false;
  let blockedAt = null;
  let blockedReason = '';

  if (!full.blocker && full.moveCost <= moveLeft && isCellStandable(targetCell.x, targetCell.y)) {
    chosen = full;
  } else {
    blockedAt = full.blocker ? { x: full.blocker.x, y: full.blocker.y } : { x: targetCell.x, y: targetCell.y };
    blockedReason = full.blocker
      ? (full.blocker.reason === 'prop' ? '路径被高大障碍阻挡'
        : full.blocker.reason === 'surface' ? '路径被阻挡视线的地形阻挡'
        : '路径被更高地形阻挡')
      : (full.moveCost > moveLeft ? '超出剩余移动力' : '目标格不可站立');

    // 沿起终点射线提取去重候选格，仅在首个空中阻挡点之前寻找最远合法落点
    const dx = targetCell.x - from.x;
    const dy = targetCell.y - from.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    const rayCells = [];
    const seen = new Set([key(from.x, from.y)]);
    for (let step = 1; step <= steps; step++) {
      const cx = Math.round(from.x + (dx * step) / steps);
      const cy = Math.round(from.y + (dy * step) / steps);
      const ck = key(cx, cy);
      if (seen.has(ck)) continue;
      seen.add(ck);
      rayCells.push({ x: cx, y: cy });
    }

    let searchEnd = rayCells.length - 1;
    if (full.blocker) {
      const blockIdx = rayCells.findIndex(cell => cell.x === full.blocker.x && cell.y === full.blocker.y);
      searchEnd = blockIdx >= 0 ? blockIdx - 1 : rayCells.length - 2;
    } else if (!isCellStandable(targetCell.x, targetCell.y) || full.moveCost > moveLeft) {
      searchEnd = rayCells.length - 2;
    }

    for (let i = searchEnd; i >= 0; i--) {
      const cand = rayCells[i];
      if (!isCellStandable(cand.x, cand.y)) continue;
      const candEval = evaluateRay(cand);
      if (!candEval.blocker && candEval.moveCost <= moveLeft) {
        chosen = candEval;
        clipped = true;
        break;
      }
    }
  }

  if (!chosen) {
    return {
      ...empty,
      fromHeight,
      toHeight: full.toHeight,
      planarDistance: full.planarDistance,
      climbCost: full.climbCost,
      moveCost: full.moveCost,
      dropHeight: full.dropHeight,
      fallDamageDice: full.fallDamageDice,
      blockedAt,
      blockedReason,
    };
  }

  const dest = chosen.to;
  const addUnique = (list, value) => {
    if (value && !list.includes(value)) list.push(value);
  };
  const landingTerrainNames = [];
  const landingDangerLabels = [];
  for (const surface of surfaceCells.get(key(dest.x, dest.y)) ?? []) {
    addUnique(landingTerrainNames, surface.name);
    if (surface.hazardLabel) addUnique(landingDangerLabels, surface.hazardLabel);
  }
  for (const prop of propCells.get(key(dest.x, dest.y)) ?? []) {
    if (!prop.blocksMovement) {
      addUnique(landingTerrainNames, prop.name);
      if (prop.hazardLabel) addUnique(landingDangerLabels, prop.hazardLabel);
    }
  }
  if (chosen.fallDamageDice > 0) {
    addUnique(landingDangerLabels, `坠伤 ${chosen.fallDamageDice}d3`);
  }

  const disengaged = actor.buffs?.some(b => b.remainingRounds !== 0 && b.name === '脱离');
  const controlled = new Set(['眩晕', '冻结', '睡眠', '石化', '昏迷', '强控']);
  const takeoffOpportunityAttackers = [];
  if (!disengaged) {
    const fromCoord = { x: from.x, y: from.y, height: fromHeight };
    const destCoord = { x: dest.x, y: dest.y, height: chosen.toHeight };
    for (const enemy of battle.units) {
      if (enemy.teamId === actor.teamId || !alive(enemy)) continue;
      if (enemy.buffs?.some(b => b.remainingRounds !== 0 && controlled.has(b.name))) continue;
      const ep = { x: enemy.position.x, y: enemy.position.y, height: cellHeightAt(enemy.position.x, enemy.position.y, battle) };
      if (gridDistance3D121(ep, fromCoord) === 1 && gridDistance3D121(ep, destCoord) > 1) {
        takeoffOpportunityAttackers.push(enemy.name);
      }
    }
  }

  return {
    reachable: true,
    canConfirm: chosen.moveCost > 0,
    clipped,
    targetCell,
    destCell: { x: dest.x, y: dest.y },
    blockedAt,
    blockedReason,
    fromHeight: chosen.fromHeight,
    toHeight: chosen.toHeight,
    planarDistance: chosen.planarDistance,
    climbCost: chosen.climbCost,
    moveCost: chosen.moveCost,
    moveLeft,
    dropHeight: chosen.dropHeight,
    fallDamageDice: chosen.fallDamageDice,
    landingTerrainNames,
    landingDangerLabels,
    takeoffOpportunityAttackers,
    hasDanger: landingDangerLabels.length > 0 || takeoffOpportunityAttackers.length > 0,
  };
}
