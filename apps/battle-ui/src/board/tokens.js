import { clamp, icon } from '../icons.js';
import {
  $,
  alive,
  buffIcons,
  currentUnit,
  findUnit,
  fraction,
  isFriendly,
  portrait,
  resource,
  runtime,
  ui,
  unitRelation,
} from '../state.js';
import { pickTerrain, toRenderLevel } from './camera.js';

// 每个单位的屏幕投影缓存，用于精准点选立牌与遮挡开窗检测
let lastProjectedTokens = [];

export const TOKEN_3D_LIFT = 38;

export function computeTokenScale(pxPerCell) {
  return clamp(pxPerCell / 60, 0.36, 1.48);
}

export function getUnitWorldPos(unit, board) {
  const pose = runtime.animatedPoses?.get(unit.id);
  if (pose) {
    return {
      x: pose.x,
      y: pose.y,
      renderLevel: pose.renderLevel ?? getTileRenderLevel(board, pose.x, pose.y),
      extraZ: pose.extraZ ?? 0,
      scaleX: pose.scaleX ?? 1,
      scaleY: pose.scaleY ?? 1,
      offsetX: pose.offsetX ?? 0,
      offsetY: pose.offsetY ?? 0,
    };
  }
  const x = unit.position.x + 0.5;
  const y = unit.position.y + 0.5;
  const tile = board?.tiles?.[unit.position.y * board.width + unit.position.x];
  return {
    x,
    y,
    renderLevel: tile ? tile.renderLevel : toRenderLevel(0),
    extraZ: 0,
    scaleX: 1,
    scaleY: 1,
    offsetX: 0,
    offsetY: 0,
  };
}

function getTileRenderLevel(board, x, y) {
  if (!board) return 0;
  const cx = clamp(Math.floor(x), 0, board.width - 1);
  const cy = clamp(Math.floor(y), 0, board.height - 1);
  return board.tiles[cy * board.width + cx]?.renderLevel ?? 0;
}

export function computeUnitProjections(board, scene) {
  if (!board || !scene || !ui.battle) {
    lastProjectedTokens = [];
    return [];
  }
  const { project, heightScale, turn } = scene;
  const items = [];
  for (const unit of ui.battle.units ?? []) {
    const world = getUnitWorldPos(unit, board);
    const z = world.renderLevel * heightScale + world.extraZ;
    const position = project(world.x, world.y, z);
    const [sx, sy, pxPerCell, fragDepth] = position;
    const tokenScale = computeTokenScale(pxPerCell);
    const liftPx = TOKEN_3D_LIFT * turn * tokenScale;
    const faceX = sx + world.offsetX;
    const faceY = sy - liftPx + world.offsetY;
    const hitRadius = Math.max(15, 26 * tokenScale);

    let opening = null;
    if (alive(unit) && heightScale > 0) {
      const tile = board.tiles[clamp(Math.floor(world.y), 0, board.height - 1) * board.width + clamp(Math.floor(world.x), 0, board.width - 1)];
      const occluderAtFoot = pickTerrain(board, sx, sy, scene);
      const occluderAtHead = pickTerrain(board, faceX, faceY, scene);
      const isOccluded = (occluderAtFoot && occluderAtFoot !== tile && occluderAtFoot.renderLevel > world.renderLevel)
        || (occluderAtHead && occluderAtHead !== tile && occluderAtHead.renderLevel > world.renderLevel);
      if (isOccluded) {
        opening = {
          y: faceY,
          radius: Math.max(22, 34 * tokenScale),
        };
      }
    }

    items.push({
      unit,
      world,
      position,
      sx,
      sy,
      faceX,
      faceY,
      liftPx,
      tokenScale,
      hitRadius,
      fragDepth,
      renderLevel: world.renderLevel,
      opening,
    });
  }

  // 按深度从远到近排序（fragDepth 越大越远）
  items.sort((a, b) => b.fragDepth - a.fragDepth);
  lastProjectedTokens = items;
  return items;
}

export function getRevealsFromProjections(projections) {
  // 优先为离镜头更近的被遮挡单位开窗，最多支持 MAX_REVEALS 个
  return projections
    .filter(item => item.opening)
    .sort((a, b) => a.fragDepth - b.fragDepth);
}

export function getUnitScreenProjection(unitId) {
  if (!unitId) return null;
  return lastProjectedTokens.find(item => item.unit.id === unitId) ?? null;
}

export function pickUnitAtScreen(clientX, clientY, containerRect) {
  if (!containerRect || !lastProjectedTokens.length) return null;
  const x = clientX - containerRect.left;
  const y = clientY - containerRect.top;
  // 从离镜头最近的单位往前测试
  for (let i = lastProjectedTokens.length - 1; i >= 0; i--) {
    const item = lastProjectedTokens[i];
    if (!alive(item.unit)) continue;
    const dist = Math.hypot(x - item.faceX, y - item.faceY);
    if (dist <= item.hitRadius) {
      return item.unit;
    }
  }
  return null;
}

export function syncTokensDom(projections, scene) {
  const container = $('#tokens');
  if (!container) return;
  const existing = new Map(Array.from(container.children, el => [el.dataset.unitId, el]));
  const turn = scene?.turn ?? 0;

  for (let index = 0; index < projections.length; index++) {
    const item = projections[index];
    const { unit, sx, sy, liftPx, tokenScale, world } = item;
    let token = existing.get(unit.id);
    const expectedPortrait = JSON.stringify([unit.portraitUrl, runtime.portraitFiles.get(unit.portraitKey), unit.name]);
    if (!token) {
      token = document.createElement('div');
      token.dataset.unitId = unit.id;
      token.dataset.portraitFile = expectedPortrait;
      token.innerHTML = `<div class="token-shadow" aria-hidden="true"></div>
        <div class="token-pin" aria-hidden="true"></div>
        <div class="token-body">
          <div class="halo"></div><div class="face">${portrait(unit)}</div>
          <span class="morph-badge" aria-hidden="true" hidden>${icon('spark')}</span>
          <div class="hpb"><div class="hpb-inner"><i class="hp-fill"></i></div>
            <div class="sh-shell" hidden></div><span class="sh-mark" aria-hidden="true" hidden>${icon('shield')}</span></div>
          <div class="sts"></div>
          <span class="target-pick-badge" aria-hidden="true" hidden></span>
        </div>`;
      container.appendChild(token);
    } else if (token.dataset.portraitFile !== expectedPortrait) {
      token.dataset.portraitFile = expectedPortrait;
      token.querySelector('.face').innerHTML = portrait(unit);
    }
    existing.delete(unit.id);

    const hp = resource(unit, 'HP');
    const shield = resource(unit, 'SHIELD');
    const hasShield = shield.current > 0;
    const relation = unitRelation(unit);
    const sideCls = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally ally-ai' : 'ally';
    const selectedId = ui.selectedUnitId ?? ui.dockInspectId;
    const isNow = unit === currentUnit();
    const isSelected = Boolean(selectedId && unit.id === selectedId);
    const isDead = !alive(unit);
    const thinking = ui.decisionAi?.activeThinking;
    const isSquadLeader = Boolean(thinking?.active && thinking.unitId === unit.id && !isDead);
    const isSquadLinked = Boolean(thinking?.active && !isSquadLeader && !isDead
      && Array.isArray(thinking.squadUnitIds) && thinking.squadUnitIds.includes(unit.id));

    token.dataset.x = unit.position.x;
    token.dataset.y = unit.position.y;
    token.classList.add('token');
    token.classList.toggle('foe', relation === 'foe');
    token.classList.toggle('ally', relation !== 'foe');
    token.classList.toggle('ally-ai', relation === 'ally-ai');
    token.classList.toggle('now', isNow);
    token.classList.toggle('inspected', isSelected);
    token.classList.toggle('dead', isDead);
    token.classList.toggle('has-shield', hasShield);
    token.classList.toggle('is-transformed', Boolean(unit.transformed));
    token.classList.toggle('squad-leader-thinking', isSquadLeader);
    token.classList.toggle('squad-linked', isSquadLinked);
    const morphBadge = token.querySelector('.morph-badge');
    if (morphBadge) morphBadge.hidden = !unit.transformed;

    token.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0) scale(${tokenScale.toFixed(4)})`;
    token.style.zIndex = String(10 + index + (runtime.animatingUnitIds.has(unit.id) ? 200 : 0));

    const shadow = token.querySelector('.token-shadow');
    if (shadow) {
      const shadowScale = clamp(1 - world.extraZ * 0.25, 0.55, 1);
      shadow.style.opacity = String(turn.toFixed(3));
      shadow.style.transform = `scale(${shadowScale.toFixed(3)})`;
    }

    const pin = token.querySelector('.token-pin');
    if (pin) {
      pin.style.opacity = String(turn.toFixed(3));
    }

    const body = token.querySelector('.token-body');
    if (body) {
      const localLift = -TOKEN_3D_LIFT * turn;
      const ox = world.offsetX / Math.max(0.1, tokenScale);
      const oy = localLift + world.offsetY / Math.max(0.1, tokenScale);
      if (ox !== 0 || oy !== 0 || world.scaleX !== 1 || world.scaleY !== 1) {
        body.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0) scale(${world.scaleX.toFixed(3)}, ${world.scaleY.toFixed(3)})`;
      } else {
        body.style.transform = '';
      }
    }

    token.querySelector('.hpb .hp-fill').style.setProperty('--v', fraction(hp));
    const shieldRatio = fraction({ current: shield.current, max: hp.max });
    const shieldShell = token.querySelector('.hpb .sh-shell');
    const shieldMark = token.querySelector('.hpb .sh-mark');
    shieldShell.hidden = !hasShield;
    shieldShell.classList.toggle('partial', hasShield && shieldRatio < 1);
    shieldShell.style.setProperty('--sv', shieldRatio);
    shieldMark.hidden = !hasShield;
    const stsEl = token.querySelector('.sts');
    const nextBuffHtml = buffIcons(unit, 4);
    if (stsEl.dataset.bufHtml !== nextBuffHtml) {
      stsEl.dataset.bufHtml = nextBuffHtml;
      stsEl.innerHTML = nextBuffHtml;
    }
  }

  for (const token of existing.values()) token.remove();
}

export function applyTokenTargetingClasses({ coveredCellKeys, selected, mode, actor, hoveredUnit, markers }) {
  const tokensContainer = $('#tokens');
  if (!tokensContainer) return;
  const isInteractSelected = Boolean(selected?.kind === 'skill' && selected.entry?.kind === 'interact');
  for (const token of tokensContainer.children) {
    const target = findUnit(token.dataset.unitId);
    const isAlive = Boolean(target && alive(target));
    const inArea = isAlive && coveredCellKeys.has(`${target.position.x},${target.position.y}`);
    const unitSelectable = isAlive && Boolean(selected) && !isInteractSelected && (
      mode === 'unit' || mode === 'any' || (mode === 'self' && target === actor)
    );
    const highlightFoe = (unitSelectable || inArea) && !isFriendly(target);
    const highlightAlly = (unitSelectable || inArea) && isFriendly(target);
    token.classList.toggle('tgt', highlightFoe);
    token.classList.toggle('ally-tgt', highlightAlly);
    token.classList.toggle('aoe-hit', inArea);
    token.classList.toggle('hot', Boolean(target) && (target === hoveredUnit || (mode === 'self' && target === actor)));
    const marker = isAlive && mode === 'unit' ? markers.get(target.id) : undefined;
    const badge = token.querySelector('.target-pick-badge');
    token.classList.toggle('target-picked', Boolean(marker));
    if (badge) {
      badge.hidden = !marker;
      badge.textContent = marker ? targetMarkerLabelSafe(marker, selected.targeting) : '';
    }
  }
}

function targetMarkerLabelSafe(marker, targeting) {
  return targeting?.allowDuplicate ? `×${marker.count}` : String(marker.index);
}
