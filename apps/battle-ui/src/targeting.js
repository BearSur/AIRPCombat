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

export function actionUnavailableReason(unit, kind, entry) {
  if (!unit || !entry) return '当前无法操作';
  if (kind === 'item') return (entry.count ?? 0) > 0 ? '' : '物品数量已耗尽';
  if (kind === 'equipment') return '';
  if (kind === 'skill') {
    if ((entry.remainingCooldown ?? 0) > 0) return `冷却中（剩余 ${entry.remainingCooldown} 回合）`;
    if (entry.remainingUses === 0) return '本场使用次数已耗尽';
    if ((entry.kind === 'basicAttack' || entry.kind === 'dash' || entry.kind === 'defend'
      || entry.kind === 'disengage' || entry.kind === 'help')
      && resource(unit, 'ACTION').current <= 0) {
      return '本回合没有可用的动作';
    }
    if (entry.kind === 'jump') {
      if (resource(unit, 'BONUS_ACTION').current <= 0) return '本回合没有可用的附赠动作';
      if (resource(unit, 'MOVE').current <= 0) return '本回合没有可用的移动力';
    }
    if (entry.kind === 'shove' && resource(unit, 'BONUS_ACTION').current <= 0) {
      return '本回合没有可用的附赠动作';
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
  return actionUnavailableReason(unit, kind, entry) === '';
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

export function findGridPath(from, to, unitId, battle = ui.battle) {
  if (!battle || (from.x === to.x && from.y === to.y)) return [from];
  const width = battle.width;
  const height = battle.height;
  const key = (x, y) => `${x},${y}`;
  const startKey = key(from.x, from.y);
  const targetKey = key(to.x, to.y);
  const blocked = new Set(
    battle.units
      .filter(unit => unit.id !== unitId && alive(unit))
      .map(unit => key(unit.position.x, unit.position.y)),
  );
  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414],
  ];
  const h = (x, y) => Math.hypot(to.x - x, to.y - y);
  const open = [{ x: from.x, y: from.y, g: 0, f: h(from.x, from.y) }];
  const gScore = new Map([[startKey, 0]]);
  const prev = new Map([[startKey, null]]);
  const closed = new Set();

  while (open.length) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift();
    const ck = key(cur.x, cur.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (ck === targetKey) break;
    for (const [dx, dy, cost] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nk = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || closed.has(nk)) continue;
      if (blocked.has(nk) && nk !== targetKey) continue;
      if (dx !== 0 && dy !== 0 && blocked.has(key(cur.x + dx, cur.y)) && blocked.has(key(cur.x, cur.y + dy))) continue;
      const ng = cur.g + cost;
      if (ng < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, ng);
        prev.set(nk, { x: cur.x, y: cur.y });
        open.push({ x: nx, y: ny, g: ng, f: ng + h(nx, ny) });
      }
    }
  }
  if (!prev.has(targetKey)) return [from, to];
  const path = [];
  let cur = to;
  while (cur) {
    path.push(cur);
    cur = prev.get(key(cur.x, cur.y));
  }
  return path.reverse();
}
