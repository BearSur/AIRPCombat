'use strict';

const CELL_WIDTH = 60;
const PAGE_SIZE = 18;
const HEIGHT_MAP_K = 4;
const HEIGHT_MAP_RADIUS = 2;
const HEIGHT_MAP_DEFAULT_OPACITY = 0.65;
const HEIGHT_MAP_MIN_OPACITY = 0.1;
const HEIGHT_MAP_OPACITY_KEY = 'airpcombat.heightMap.opacity';
const AI_PILL_OPEN_KEY = 'airpcombat.aiPill.open';
const INTRO_LAST_BATTLE_KEY = 'airpcombat.intro.lastBattleId';
const BATTLE_INTRO_DELAY_MS = 500;
const BATTLE_INTRO_DURATION_MS = 2550;
const PILL_TITLE_THROTTLE_MS = 400;
const PILL_COMPACT_LINGER_MS = 1200;
const PILL_FADE_OUT_MS = 240;
const TABS = [
  ['skills', '技能'], ['items', '物品'], ['equipments', '装备'], ['buffs', '状态'],
];
const DEFAULT_ICONS = { skills: 'spark', items: 'potion', equipments: 'armor', buffs: 'bolt' };
const STANDARD_RESOURCES = new Set(['HP', 'MP', 'SP', 'MOVE', 'ACTION', 'BONUS_ACTION', 'REACTION', 'SHIELD']);
const BUFF_CATEGORIES = { buff: '增益', debuff: '减益', special: '特殊' };
const BUFF_SOURCES = { physical: '物理', magic: '魔法', mental: '精神', environment: '环境' };
const STATS = [
  ['strength', '力量'], ['dexterity', '敏捷'], ['constitution', '体质'],
  ['intelligence', '智力'], ['wisdom', '感知'], ['charisma', '魅力'],
  ['armorClass', '护甲'], ['speedCells', '速度'],
];
const $ = selector => document.querySelector(selector);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const own = (table, key) => Object.hasOwn(table, key) ? table[key] : undefined;
const icon = (key, fallback = 'spark') =>
  `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${own(ICONS, key) ?? ICONS[fallback]}</svg>`;
const resource = (unit, key) => unit.resources[key] ?? { current: 0, max: 0 };
const fraction = ({ current, max }) => max > 0 ? clamp(current / max, 0, 1) : 0;
const alive = unit => resource(unit, 'HP').current > 0;

const view = $('#view');
const world = $('#world');
const mapImage = $('#map');
const heightMapCanvas = $('#height-map');
const backdrop = $('#backdrop');
const overlay = $('#overlay');
const trailOverlay = $('#trail-overlay');
const fxLayer = $('#fx');
const heightLabels = $('#height-labels');

function loadAiPillOpen() {
  try {
    return localStorage.getItem(AI_PILL_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function hasPlayedBattleIntro(battleId) {
  if (!battleId) return true;
  if (ui.introPlayedBattleId === battleId) return true;
  try {
    return sessionStorage.getItem(INTRO_LAST_BATTLE_KEY) === battleId;
  } catch {
    return false;
  }
}

function markBattleIntroPlayed(battleId) {
  ui.introPlayedBattleId = battleId;
  try {
    if (battleId) sessionStorage.setItem(INTRO_LAST_BATTLE_KEY, battleId);
  } catch {
    // 忽略受限环境。
  }
}

let introDelayTimer = null;
let introHideTimer = null;
let introScheduleToken = 0;

function stopBattleTitleIntro() {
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

// 等地图画面就绪后再缓冲 500ms，给玩家一眼看清战场的反应时间，随后平滑浮现标题横幅。
function playBattleTitleIntro(battle) {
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
  if (mapImage.complete && mapImage.naturalWidth > 0) {
    startCountdown();
  } else {
    mapImage.addEventListener('load', startCountdown, { once: true });
    mapImage.addEventListener('error', startCountdown, { once: true });
    setTimeout(startCountdown, 800);
  }
}

function saveAiPillOpen(open) {
  try {
    localStorage.setItem(AI_PILL_OPEN_KEY, open ? 'true' : 'false');
  } catch {
    // 忽略存储不可用错误。
  }
}

function loadHeightMapOpacity() {
  try {
    const stored = localStorage.getItem(HEIGHT_MAP_OPACITY_KEY);
    if (stored !== null && stored !== '') {
      const raw = Number(stored);
      if (Number.isFinite(raw)) return clamp(raw, HEIGHT_MAP_MIN_OPACITY, 1);
    }
  } catch {
    // 某些嵌入式环境可能禁用本地存储。
  }
  return HEIGHT_MAP_DEFAULT_OPACITY;
}

function saveHeightMapOpacity(opacity) {
  try {
    localStorage.setItem(HEIGHT_MAP_OPACITY_KEY, String(opacity));
  } catch {
    // 忽略存储不可用错误。
  }
}

const ui = {
  battle: null,
  loading: true,
  playing: false,
  error: '',
  tab: 'skills',
  prevPlayerTab: 'skills',
  page: 0,
  pages: 1,
  selectedAction: null, // { kind: 'skill' | 'item', id: string }
  hoveredCell: null,
  dockInspectId: null,
  logOpen: false,
  pillOpen: loadAiPillOpen(),
  settleOpen: false,
  settleReason: '',
  introPlayedBattleId: null,
  heightMap: {
    enabled: false,
    opacity: loadHeightMapOpacity(),
  },
  cam: { x: 0, y: 0, scale: 1 },
  ai: {
    active: false,
    settled: false,
    fading: false,
    lastError: '',
    scope: 'battle',
    actorId: null,
    startedAt: 0,
    elapsedSec: 0,
    thinking: '',
    text: '',
    items: [], // { id, toolName, label, status: 'plan'|'running'|'playing'|'done'|'err', summary? }
    compactTitle: '',
    compactKind: '',
    lastTitleAt: 0,
    pendingTitle: null,
  },
};
let busyRefresh;
let drag;
let mapWidth = 1080;
let mapHeight = 1620;
let cellHeight = 60;
let renderedHeightSignature = '';
let portraitFiles = new Map();
let aiElapsedTimer = null;
let pillTitleTimer = null;
let pillDismissTimer = null;
let pillFadeTimer = null;
let playbackQueue = [];
let pendingFinalBattle = null;
let playbackToken = 0;
const animatingUnitIds = new Set();

const findUnit = id => ui.battle?.units.find(unit => unit.id === id);
const currentUnit = () => findUnit(ui.battle?.currentUnitId);
const isPlayer = unit => ui.battle.playerUnitIds.includes(unit.id);
function unitRelation(unit) {
  if (!unit || !ui.battle) return 'foe';
  if (isPlayer(unit)) return 'player';
  if (!unit.teamId) return 'foe';
  const playerTeams = new Set(
    ui.battle.units.filter(isPlayer).map(item => item.teamId).filter(Boolean),
  );
  return playerTeams.has(unit.teamId) ? 'ally-ai' : 'foe';
}
const isFriendly = unit => unitRelation(unit) !== 'foe';
const activeControlUnit = () => {
  const now = currentUnit();
  const players = ui.battle?.units.filter(isPlayer) ?? [];
  return now && isPlayer(now) ? now : players.find(alive) ?? players[0];
};
const canAct = () => !ui.loading && !ui.playing && !ui.battle?.busy && ui.battle?.needsPlayerInput;

function delayTurnUnavailableReason() {
  if (!canAct()) return '当前无法操作';
  const unit = currentUnit();
  const { turnOrder, delayedUnitIds } = ui.battle;
  if (!unit || !alive(unit)) return '当前角色无法行动';
  if (delayedUnitIds?.includes(unit.id)) return '当前角色本轮已经延迟过行动';
  const turnIndex = turnOrder.indexOf(unit.id);
  const hasLivingSuccessor = turnIndex >= 0 && turnOrder.slice(turnIndex + 1).some(id => {
    const nextUnit = findUnit(id);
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

function canDelayTurn() {
  return delayTurnUnavailableReason() === '';
}

const unitAt = ({ x, y }) => ui.battle?.units.find(unit =>
  alive(unit) && unit.position.x === x && unit.position.y === y);
const inMap = ({ x, y }) => ui.battle && x >= 0 && y >= 0 &&
  x < ui.battle.width && y < ui.battle.height;

async function loadPortraits() {
  try {
    const response = await fetch('assets/portraits/portraits.json');
    if (!response.ok) return;
    const entries = await response.json();
    portraitFiles = new Map(entries.map(({ id, file }) => [id, file]));
  } catch {
    // 清单加载失败时，战斗仍可使用头盔图标。
  }
}

function portrait(unit) {
  const file = portraitFiles.get(unit.portraitKey);
  const url = file ? `assets/portraits/${encodeURIComponent(file)}` : '';
  const style = url ? ` style="background-image:url(&quot;${html(url)}&quot;)"` : '';
  const image = unit.portraitUrl
    ? `<img class="remote-portrait" src="${html(unit.portraitUrl)}" alt="" referrerpolicy="no-referrer">`
    : '';
  return `<div class="por" data-portrait-key="${html(unit.portraitKey)}"${style}>${url ? '' : icon('helm')}${image}</div>`;
}

addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement && event.target.classList.contains('remote-portrait')) event.target.remove();
}, true);

function coverScale() { return Math.max(innerWidth / mapWidth, innerHeight / mapHeight); }
function minScale() { return Math.min(innerWidth / mapWidth, innerHeight / mapHeight) * .88; }
function maxScale() { return coverScale() * 2.2; }

function clampAxis(offset, viewLength, mapLength) {
  return mapLength <= viewLength ? (viewLength - mapLength) / 2 : clamp(offset, viewLength - mapLength, 0);
}

function applyCam() {
  const cam = ui.cam;
  cam.x = clampAxis(cam.x, innerWidth, mapWidth * cam.scale);
  cam.y = clampAxis(cam.y, innerHeight, mapHeight * cam.scale);
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})`;
}

function lookAt({ x, y }, glide = true) {
  const cam = ui.cam;
  cam.x = innerWidth / 2 - (x + .5) * CELL_WIDTH * cam.scale;
  cam.y = innerHeight * .46 - (y + .5) * cellHeight * cam.scale;
  world.classList.toggle('glide', glide);
  applyCam();
  if (glide) setTimeout(() => world.classList.remove('glide'), 600);
}

function screenToCell(event) {
  const bounds = world.getBoundingClientRect();
  return {
    x: Math.floor((event.clientX - bounds.left) / bounds.width * mapWidth / CELL_WIDTH),
    y: Math.floor((event.clientY - bounds.top) / bounds.height * mapHeight / cellHeight),
  };
}

function setHoveredCell(cell) {
  const hovered = cell && inMap(cell) ? cell : null;
  if (hovered?.x === ui.hoveredCell?.x && hovered?.y === ui.hoveredCell?.y) return;
  ui.hoveredCell = hovered;
  renderOverlay();
  renderHeightLabels();
}

view.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  world.classList.remove('glide');
  drag = { x: event.clientX, y: event.clientY, camX: ui.cam.x, camY: ui.cam.y, moved: false };
});
addEventListener('pointermove', event => {
  if (drag) {
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      view.classList.add('drag');
      setHoveredCell(null);
    }
    if (drag.moved) {
      ui.cam.x = drag.camX + dx;
      ui.cam.y = drag.camY + dy;
      applyCam();
      return;
    }
  }
  setHoveredCell(view.contains(event.target) ? screenToCell(event) : null);
});
document.documentElement.addEventListener('pointerleave', () => setHoveredCell(null));
addEventListener('blur', () => setHoveredCell(null));
addEventListener('pointerup', event => {
  if (!drag) return;
  const moved = drag.moved;
  drag = null;
  view.classList.remove('drag');
  if (!moved && view.contains(event.target)) clickCell(screenToCell(event));
});
addEventListener('pointercancel', () => {
  drag = null;
  view.classList.remove('drag');
});
view.addEventListener('wheel', event => {
  event.preventDefault();
  const cam = ui.cam;
  const scale = clamp(cam.scale * Math.exp(-event.deltaY * .0015), minScale(), maxScale());
  const x = (event.clientX - cam.x) / cam.scale;
  const y = (event.clientY - cam.y) / cam.scale;
  world.classList.remove('glide');
  cam.scale = scale;
  cam.x = event.clientX - x * scale;
  cam.y = event.clientY - y * scale;
  applyCam();
  setHoveredCell(screenToCell(event));
}, { passive: false });
view.addEventListener('contextmenu', event => {
  event.preventDefault();
  if (ui.selectedAction) clearSelectedAction();
  else if (ui.dockInspectId) exitDockInspect();
});
addEventListener('resize', () => {
  ui.cam.scale = clamp(ui.cam.scale, minScale(), maxScale());
  applyCam();
});

function inspectUnitInDock(unitId, { tab } = {}) {
  const unit = findUnit(unitId);
  if (!unit) return;
  hideTip();
  lookAt(unit.position);
  const active = activeControlUnit();
  if (active && unit.id === active.id) {
    ui.dockInspectId = null;
    ui.tab = tab || ui.prevPlayerTab || 'skills';
    ui.page = 0;
  } else {
    if (!ui.dockInspectId) ui.prevPlayerTab = ui.tab;
    ui.selectedAction = null;
    ui.dockInspectId = unit.id;
    ui.tab = tab || 'buffs';
    ui.page = 0;
  }
  renderDock();
  renderParty();
  renderInitiative();
  renderTokens();
  renderOverlay();
}

function exitDockInspect() {
  if (!ui.dockInspectId) return;
  hideTip();
  ui.dockInspectId = null;
  ui.tab = ui.prevPlayerTab || 'skills';
  ui.page = 0;
  renderDock();
  renderParty();
  renderInitiative();
  renderTokens();
  renderOverlay();
}

function resolveSelectedAction(unit = currentUnit()) {
  if (!ui.selectedAction || !unit) return null;
  const { kind, id } = ui.selectedAction;
  const list = kind === 'item' ? unit.items : kind === 'equipment' ? unit.equipments : unit.skills;
  const entry = list?.find(candidate => candidate.id === id);
  if (!entry) return null;
  return {
    kind,
    entry,
    targeting: kind === 'equipment' ? { mode: 'self' } : (entry.targeting ?? { mode: 'any' }),
  };
}

function submitSelectedAction(target) {
  const unit = currentUnit();
  const selected = resolveSelectedAction(unit);
  if (!selected || !actionAvailable(unit, selected.kind, selected.entry)) return;
  if (selected.kind === 'skill') {
    sendAction({ kind: 'skill', skillId: selected.entry.id, target });
  } else if (selected.kind === 'item') {
    sendAction({ kind: 'item', itemId: selected.entry.id, target });
  } else if (selected.kind === 'equipment') {
    sendAction({ kind: 'equipment', equipmentId: selected.entry.id, isEquipped: !selected.entry.isEquipped });
  }
}

function clickCell(cell) {
  if (!inMap(cell)) return;
  const unit = unitAt(cell);
  const selected = canAct() ? resolveSelectedAction() : null;
  if (selected) {
    const { mode } = selected.targeting;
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
    // mode === 'any'
    if (unit) submitSelectedAction({ kind: 'unit', unitId: unit.id });
    else submitSelectedAction({ kind: 'cell', x: cell.x, y: cell.y });
    return;
  }
  if (unit) {
    inspectUnitInDock(unit.id);
  } else if (ui.dockInspectId) {
    exitDockInspect();
  } else if (canAct() && resource(currentUnit(), 'MOVE').current > 0) {
    sendAction({ kind: 'move', ...cell });
  }
}

function actionAvailable(unit, kind, entry) {
  if (!canAct() || !entry) return false;
  if (kind === 'item') return (entry.count ?? 0) > 0;
  if (kind === 'equipment') return true;
  if (kind === 'skill' && ((entry.remainingCooldown ?? 0) > 0 || entry.remainingUses === 0)) return false;
  if (entry.kind === 'dash') return resource(unit, 'BONUS_ACTION').current > 0;
  if (entry.kind === 'basicAttack' || entry.kind === 'defend' || entry.kind === 'retreat') {
    return resource(unit, 'ACTION').current > 0;
  }
  if (entry.kind === 'focus') {
    const move = resource(unit, 'MOVE');
    return resource(unit, 'BONUS_ACTION').current > 0 && move.current >= move.max;
  }
  return true;
}

function clearSelectedAction() {
  if (!ui.selectedAction) return;
  ui.selectedAction = null;
  hideTip();
  renderDock();
  renderOverlay();
}

function selectAction(kind, id) {
  if (!kind || !id) {
    clearSelectedAction();
    return;
  }
  const unit = currentUnit();
  const list = kind === 'item' ? unit?.items : kind === 'equipment' ? unit?.equipments : unit?.skills;
  const entry = list?.find(candidate => candidate.id === id);
  if (!actionAvailable(unit, kind, entry)) return;
  if (kind === 'skill' && ['dash', 'defend', 'focus', 'retreat'].includes(entry.kind)) {
    sendAction({ kind: 'skill', skillId: entry.id, target: { kind: 'self' } });
    return;
  }
  const isSame = ui.selectedAction?.kind === kind && ui.selectedAction?.id === id;
  ui.selectedAction = isSame ? null : { kind, id };
  hideTip();
  renderDock();
  renderOverlay();
}

function applyBattle(battle) {
  const isNewBattle = battle && ui.battle?.battleId !== battle.battleId;
  const changedTurn = ui.battle?.currentUnitId !== battle?.currentUnitId;
  ui.battle = battle;
  if (isNewBattle) {
    mapWidth = battle.width * CELL_WIDTH;
    mapHeight = mapWidth / battle.map.imageAspectRatio;
    cellHeight = mapHeight / battle.height;
    mapImage.src = battle.map.image;
    backdrop.style.backgroundImage = `url("${mapImage.src}")`;
    document.title = battle.title;
    world.style.width = `${mapWidth}px`;
    world.style.height = `${mapHeight}px`;
    overlay.setAttribute('viewBox', `0 0 ${mapWidth} ${mapHeight}`);
    trailOverlay?.setAttribute('viewBox', `0 0 ${mapWidth} ${mapHeight}`);
    heightLabels.setAttribute('viewBox', `0 0 ${mapWidth} ${mapHeight}`);
    renderedHeightSignature = '';
    world.dataset.width = battle.width;
    world.dataset.height = battle.height;
    $('#tokens').replaceChildren();
    playbackToken += 1;
    playbackQueue = [];
    pendingFinalBattle = null;
    clearMoveTrail();
    animatingUnitIds.clear();
    ui.playing = false;
    dismissAiPill();
    ui.cam.scale = coverScale();
    if (battle.phase !== 'finished' && !hasPlayedBattleIntro(battle.battleId)) {
      markBattleIntroPlayed(battle.battleId);
      playBattleTitleIntro(battle);
    }
  }
  if (isNewBattle || changedTurn) {
    ui.page = 0;
    ui.selectedAction = null;
    ui.hoveredCell = null;
    if (ui.dockInspectId) {
      ui.dockInspectId = null;
      ui.tab = ui.prevPlayerTab || 'skills';
    }
    const unit = currentUnit() ?? battle?.units[0];
    if (unit) lookAt(unit.position, !isNewBattle);
  } else if (ui.dockInspectId && !findUnit(ui.dockInspectId)) {
    ui.dockInspectId = null;
    ui.tab = ui.prevPlayerTab || 'skills';
  }
}

async function requestBattle(path = '/api/battle', options) {
  clearTimeout(busyRefresh);
  ui.loading = true;
  ui.error = '';
  hideTip();
  renderBattle();
  try {
    const response = await fetch(path, options);
    const result = await response.json();
    if (Object.hasOwn(result, 'battle')) {
      if (ui.playing || playbackQueue.length > 0) {
        pendingFinalBattle = result.battle;
      } else {
        applyBattle(result.battle);
      }
    }
    if (!response.ok) ui.error = result.error ?? '请求失败';
  } catch {
    ui.error = '无法连接战斗服务。请刷新状态后继续。';
  } finally {
    ui.loading = false;
    renderBattle();
    if (ui.battle?.busy && !ui.error && !ui.ai.active) busyRefresh = setTimeout(requestBattle, 1200);
  }
}

function sendAction(action) {
  if (ui.loading || ui.playing || ui.battle?.busy || !ui.battle) return;
  const { battleId, revision } = ui.battle;
  ui.selectedAction = null;
  requestBattle('/api/battle/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ battleId, revision, action }),
  });
}

function buffIcons(unit, limit) {
  const visible = unit.buffs.slice(0, limit);
  const remaining = unit.buffs.length - visible.length;
  return visible.map(buff => icon(buff.iconKey, DEFAULT_ICONS.buffs)).join('') +
    (remaining ? `<span class="more">+${remaining}</span>` : '');
}

function renderTokens() {
  const container = $('#tokens');
  const existing = new Map(Array.from(container.children, el => [el.dataset.unitId, el]));
  for (const unit of ui.battle?.units ?? []) {
    let token = existing.get(unit.id);
    const expectedPortrait = JSON.stringify([unit.portraitUrl, portraitFiles.get(unit.portraitKey)]);
    if (!token) {
      token = document.createElement('div');
      token.dataset.unitId = unit.id;
      token.dataset.portraitFile = expectedPortrait;
      token.innerHTML = `<div class="halo"></div><div class="face">${portrait(unit)}</div>
        <div class="hpb"><i></i></div><div class="shb" hidden><i></i></div><div class="sts"></div>`;
      container.appendChild(token);
    } else if (token.dataset.portraitFile !== expectedPortrait) {
      token.dataset.portraitFile = expectedPortrait;
      token.querySelector('.face').innerHTML = portrait(unit);
    }
    existing.delete(unit.id);
    if (!animatingUnitIds.has(unit.id)) {
      const { x, y } = unit.position;
      const relation = unitRelation(unit);
      const sideCls = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally ally-ai' : 'ally';
      token.dataset.x = x;
      token.dataset.y = y;
      token.className = `token ${sideCls}${unit === currentUnit() ? ' now' : ''}${unit.id === ui.dockInspectId ? ' inspected' : ''}${alive(unit) ? '' : ' dead'}`;
      token.style.left = `${(x + .5) * CELL_WIDTH}px`;
      token.style.top = `${(y + .5) * cellHeight}px`;
    }
    token.querySelector('.hpb i').style.setProperty('--v', fraction(resource(unit, 'HP')));
    const shield = resource(unit, 'SHIELD');
    const shieldBar = token.querySelector('.shb');
    shieldBar.hidden = shield.current <= 0;
    shieldBar.style.setProperty('--v', fraction(shield));
    token.querySelector('.sts').innerHTML = buffIcons(unit, 4);
  }
  for (const token of existing.values()) token.remove();
}

function heightIntensity(height, k = HEIGHT_MAP_K) {
  const abs = Math.abs(height);
  return abs === 0 ? 0 : abs / (abs + k);
}

function cellHeightAt(x, y) {
  const value = ui.battle?.heights?.[y]?.[x];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function formatHeight(height) {
  const rounded = Number.isInteger(height) ? height : Number(height.toFixed(2));
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`;
}

function heightCellColors(height) {
  const t = heightIntensity(height);
  if (height > 0) {
    const fillHue = (38 - 44 * t + 360) % 360;
    const fillSat = 84 + 12 * t;
    const fillLight = 57 - 12 * t;
    const fillAlpha = 0.56 + 0.32 * t;
    const borderHue = (fillHue + 8) % 360;
    const borderSat = 94;
    const borderLight = 88 - 8 * t;
    const borderAlpha = 0.58 + 0.18 * t;
    return {
      fill: `hsla(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%, ${fillAlpha.toFixed(3)})`,
      border: `hsla(${borderHue.toFixed(1)}, ${borderSat.toFixed(1)}%, ${borderLight.toFixed(1)}%, ${borderAlpha.toFixed(3)})`,
    };
  }
  if (height < 0) {
    const fillHue = 198 + 36 * t;
    const fillSat = 80 + 14 * t;
    const fillLight = 58 - 19 * t;
    const fillAlpha = 0.56 + 0.32 * t;
    const borderHue = fillHue - 10;
    const borderSat = 92;
    const borderLight = 86 - 8 * t;
    const borderAlpha = 0.58 + 0.18 * t;
    return {
      fill: `hsla(${fillHue.toFixed(1)}, ${fillSat.toFixed(1)}%, ${fillLight.toFixed(1)}%, ${fillAlpha.toFixed(3)})`,
      border: `hsla(${borderHue.toFixed(1)}, ${borderSat.toFixed(1)}%, ${borderLight.toFixed(1)}%, ${borderAlpha.toFixed(3)})`,
    };
  }
  return {
    fill: 'hsla(222, 12%, 58%, 0.44)',
    border: 'hsla(222, 16%, 88%, 0.54)',
  };
}

function heightMapSignature(battle) {
  const rows = Array.isArray(battle.heights)
    ? battle.heights.map(row => (Array.isArray(row) ? row.join(',') : '')).join(';')
    : '';
  return `${mapWidth}x${mapHeight}:${battle.width}x${battle.height}:${rows}`;
}

function renderHeightMap() {
  const { battle } = ui;
  const visible = Boolean(battle && ui.heightMap.enabled);
  heightMapCanvas.hidden = !visible;
  heightMapCanvas.style.opacity = String(ui.heightMap.opacity);
  if (!visible) return;

  const signature = heightMapSignature(battle);
  if (signature === renderedHeightSignature) return;
  renderedHeightSignature = signature;

  const scale = Math.min(2, 4096 / Math.max(mapWidth, mapHeight, 1));
  const canvasW = Math.max(1, Math.round(mapWidth * scale));
  const canvasH = Math.max(1, Math.round(mapHeight * scale));
  heightMapCanvas.width = canvasW;
  heightMapCanvas.height = canvasH;
  const ctx = heightMapCanvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvasW, canvasH);

  // 使用整数像素边界，保证格子紧贴无缝、接缝锐利工整
  const colX = Array.from({ length: battle.width + 1 }, (_, x) => Math.round(x * CELL_WIDTH * scale));
  const rowY = Array.from({ length: battle.height + 1 }, (_, y) => Math.round(y * cellHeight * scale));
  const styles = new Map();
  const styleFor = h => {
    let cached = styles.get(h);
    if (!cached) {
      cached = heightCellColors(h);
      styles.set(h, cached);
    }
    return cached;
  };

  // Pass 1：无缝铺满色块
  for (let y = 0; y < battle.height; y++) {
    const y0 = rowY[y];
    const hPx = rowY[y + 1] - y0;
    for (let x = 0; x < battle.width; x++) {
      const x0 = colX[x];
      const wPx = colX[x + 1] - x0;
      ctx.fillStyle = styleFor(cellHeightAt(x, y)).fill;
      ctx.fillRect(x0, y0, wPx, hPx);
    }
  }

  // Pass 2：紧贴格边的直角细边框（相邻格直接衔接为干净利落的网格线）
  const lineW = Math.max(1, Math.round(0.85 * scale));
  const half = lineW / 2;
  ctx.lineWidth = lineW;
  ctx.lineJoin = 'miter';

  for (let y = 0; y < battle.height; y++) {
    const y0 = rowY[y];
    const hPx = rowY[y + 1] - y0;
    for (let x = 0; x < battle.width; x++) {
      const x0 = colX[x];
      const wPx = colX[x + 1] - x0;
      ctx.strokeStyle = styleFor(cellHeightAt(x, y)).border;
      ctx.strokeRect(x0 + half, y0 + half, wPx - lineW, hPx - lineW);
    }
  }
}

function renderHeightLabels() {
  const { battle, hoveredCell } = ui;
  if (!battle || !ui.heightMap.enabled || !hoveredCell) {
    heightLabels.replaceChildren();
    return;
  }
  const radius = HEIGHT_MAP_RADIUS;
  const maxDistSq = radius * radius;
  const parts = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const distSq = dx * dx + dy * dy;
      if (distSq > maxDistSq) continue;
      const x = hoveredCell.x + dx;
      const y = hoveredCell.y + dy;
      if (!inMap({ x, y })) continue;

      const h = cellHeightAt(x, y);
      const label = formatHeight(h);
      const isCenter = distSq === 0;
      const isOuter = distSq >= maxDistSq;
      const opacity = isCenter ? 1 : isOuter ? 0.74 : 0.90;
      const baseFont = isCenter ? 17 : isOuter ? 14 : 15.5;
      const fontSize = label.length >= 5 ? baseFont * 0.74 : label.length >= 4 ? baseFont * 0.84 : baseFont;
      const pillH = isCenter ? 25 : isOuter ? 20 : 22;
      const pillW = Math.min(CELL_WIDTH - 6, Math.max(pillH + 4, label.length * fontSize * 0.64 + 12));
      const cx = (x + 0.5) * CELL_WIDTH;
      const cy = (y + 0.5) * cellHeight;

      let textFill = '#ebe1cb';
      let pillFill = isCenter ? 'rgba(20, 17, 14, 0.86)' : 'rgba(18, 15, 12, 0.72)';
      let pillStroke = isCenter ? 'rgba(235, 225, 203, 0.72)' : 'rgba(235, 225, 203, 0.36)';
      if (h > 0) {
        textFill = '#ffe0a3';
        pillFill = isCenter ? 'rgba(26, 18, 10, 0.88)' : 'rgba(22, 16, 10, 0.76)';
        pillStroke = isCenter ? 'rgba(240, 194, 108, 0.88)' : 'rgba(228, 178, 92, 0.56)';
      } else if (h < 0) {
        textFill = '#b6ddf5';
        pillFill = isCenter ? 'rgba(10, 18, 28, 0.88)' : 'rgba(10, 17, 25, 0.76)';
        pillStroke = isCenter ? 'rgba(128, 190, 232, 0.88)' : 'rgba(106, 168, 212, 0.56)';
      }

      parts.push(`<g class="hm-cell${isCenter ? ' center' : ''}" opacity="${opacity}">` +
        `<rect class="hm-pill" x="${(cx - pillW / 2).toFixed(1)}" y="${(cy - pillH / 2).toFixed(1)}" ` +
        `width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${(pillH / 2).toFixed(1)}" ` +
        `fill="${pillFill}" stroke="${pillStroke}"/>` +
        `<text class="hm-lbl" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" ` +
        `font-size="${fontSize.toFixed(1)}" fill="${textFill}">${html(label)}</text></g>`);
    }
  }
  heightLabels.innerHTML = parts.join('');
}

function toggleHeightMap() {
  if (!ui.battle) return;
  ui.heightMap.enabled = !ui.heightMap.enabled;
  renderHeightMap();
  renderHeightLabels();
  renderMapTools();
}

function setHeightMapOpacity(opacity) {
  ui.heightMap.opacity = clamp(opacity, HEIGHT_MAP_MIN_OPACITY, 1);
  heightMapCanvas.style.opacity = String(ui.heightMap.opacity);
  saveHeightMapOpacity(ui.heightMap.opacity);
}

const SETTLE_REASON_PRESETS = ['双方停手', '战术撤退', '剧情转折'];

function openSettleModal() {
  const { battle } = ui;
  if (!battle || battle.phase === 'finished' || battle.phase === 'preparing' || battle.busy || ui.loading) return;
  ui.settleOpen = true;
  renderSettleModal();
  $('#settle-modal .settle-input')?.focus();
}

function closeSettleModal() {
  if (!ui.settleOpen) return;
  ui.settleOpen = false;
  renderSettleModal();
}

function confirmEarlySettle() {
  const { battle } = ui;
  if (!battle || battle.phase === 'finished' || battle.phase === 'preparing' || battle.busy || ui.loading) return;
  const reason = ui.settleReason.trim();
  ui.settleOpen = false;
  ui.settleReason = '';
  renderSettleModal();
  sendAction(reason ? { kind: 'settle', reason } : { kind: 'settle' });
}

function renderSettleModal() {
  const modal = $('#settle-modal');
  if (!modal) return;
  const { battle } = ui;
  if (!ui.settleOpen || !battle || battle.phase === 'finished' || battle.phase === 'preparing') {
    ui.settleOpen = false;
    modal.hidden = true;
    modal.replaceChildren();
    return;
  }
  modal.hidden = false;
  const chips = SETTLE_REASON_PRESETS.map(preset =>
    `<button type="button" class="settle-chip${ui.settleReason.trim() === preset ? ' on' : ''}" data-settle-preset="${html(preset)}">${html(preset)}</button>`,
  ).join('');
  modal.innerHTML = `<div class="settle-dialog glass" role="dialog" aria-modal="true" aria-label="提前结算战斗">
    <h2>提前结算战斗</h2>
    <p class="settle-desc">将按当前回合经过、各方伤势与剩余资源直接结束本场战斗并生成结算记录，不强行判胜负。</p>
    <div class="settle-presets">${chips}</div>
    <input type="text" class="settle-input" maxlength="120" placeholder="可选：补充终止原因（留空默认为「战斗中途终止」）" value="${html(ui.settleReason)}">
    <div class="settle-actions">
      <button type="button" class="settle-btn" data-settle-cancel>取消</button>
      <button type="button" class="settle-btn primary" data-settle-confirm>确认结算</button>
    </div>
  </div>`;
  modal.onclick = event => {
    if (event.target === modal) closeSettleModal();
  };
  const input = modal.querySelector('.settle-input');
  input.oninput = () => {
    ui.settleReason = input.value;
    for (const chip of modal.querySelectorAll('[data-settle-preset]')) {
      chip.classList.toggle('on', chip.dataset.settlePreset === ui.settleReason.trim());
    }
  };
  input.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmEarlySettle();
    }
  };
  for (const chip of modal.querySelectorAll('[data-settle-preset]')) {
    chip.onclick = () => {
      ui.settleReason = chip.dataset.settlePreset || '';
      input.value = ui.settleReason;
      for (const other of modal.querySelectorAll('[data-settle-preset]')) {
        other.classList.toggle('on', other === chip);
      }
      input.focus();
    };
  }
  modal.querySelector('[data-settle-cancel]').onclick = closeSettleModal;
  modal.querySelector('[data-settle-confirm]').onclick = confirmEarlySettle;
}

function renderMapTools() {
  const container = $('#map-tools');
  if (!ui.battle) {
    container.replaceChildren();
    return;
  }
  const enabled = ui.heightMap.enabled;
  const pct = Math.round(ui.heightMap.opacity * 100);
  const sliderPct = ((pct - HEIGHT_MAP_MIN_OPACITY * 100) / (100 - HEIGHT_MAP_MIN_OPACITY * 100)) * 100;
  const body = enabled
    ? `<div class="hm-body">
        <label class="hm-opacity">
          <span class="hm-opacity-head"><span>不透明度</span><b data-hm-pct>${pct}%</b></span>
          <input type="range" class="hm-slider" data-hm-opacity min="${Math.round(HEIGHT_MAP_MIN_OPACITY * 100)}" max="100" step="1"
            value="${pct}" style="--pct:${sliderPct.toFixed(1)}%" aria-label="高度图不透明度">
        </label>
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
  container.innerHTML = `${settleBtn}<div class="hm-card glass${enabled ? ' on' : ''}">
    <button type="button" class="hm-toggle" data-hm-toggle aria-pressed="${enabled}">
      ${icon('terrain')}<span class="ttl">高度图</span><span class="hm-dot" aria-hidden="true"></span><kbd>H</kbd>
    </button>${body}</div>`;
  const settleOpenBtn = container.querySelector('[data-settle-open]');
  if (settleOpenBtn) settleOpenBtn.onclick = openSettleModal;
  container.querySelector('[data-hm-toggle]').onclick = toggleHeightMap;
  const slider = container.querySelector('[data-hm-opacity]');
  if (slider) {
    const pctLabel = container.querySelector('[data-hm-pct]');
    slider.addEventListener('input', () => {
      const value = Number(slider.value);
      setHeightMapOpacity(value / 100);
      const fillRatio = ((value - Number(slider.min)) / (Number(slider.max) - Number(slider.min))) * 100;
      slider.style.setProperty('--pct', `${fillRatio.toFixed(1)}%`);
      if (pctLabel) pctLabel.textContent = `${value}%`;
    });
  }
}

function gridDistance121(deltaA, deltaB) {
  const absA = Math.abs(deltaA);
  const absB = Math.abs(deltaB);
  return Math.max(absA, absB) + Math.floor(Math.min(absA, absB) / 2);
}

function gridDistance3D121(from, to) {
  const planar = gridDistance121(to.x - from.x, to.y - from.y);
  const vertical = Math.abs(to.height - from.height);
  return gridDistance121(planar, vertical);
}

function isDirectionalTargeting(targeting) {
  if (targeting?.mode !== 'area') return false;
  return targeting.shape === 'line' || targeting.shape === 'cone' || targeting.shape === 'sector';
}

function sameCell(left, right) {
  return left.x === right.x && left.y === right.y;
}

// 与后端 radiusHelper.ts 的 getAreaCoveredCells 同步。
function cellsInArea(actorPos, targetPos, targeting) {
  const battle = ui.battle;
  const { radius, shape = 'circle', innerRadius = 1 } = targeting;
  if (!battle || radius === undefined || !Number.isFinite(radius) || radius < 0) return [];
  const directional = isDirectionalTargeting(targeting);
  const remote = targeting.mode === 'area' && targeting.origin === 'target';
  const start = targeting.mode === 'self' || (directional && !remote) ? actorPos : targetPos;
  const startCoord = { x: start.x, y: start.y, height: cellHeightAt(start.x, start.y) };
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
      const distance = gridDistance3D121(startCoord, { x, y, height: cellHeightAt(x, y) });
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

function cellRect(x, y, cls, inset = 5, radius = 8) {
  return `<rect class="${cls}" x="${x * CELL_WIDTH + inset}" y="${y * cellHeight + inset}" width="${CELL_WIDTH - inset * 2}" height="${cellHeight - inset * 2}" rx="${radius}"/>`;
}

function renderOverlay() {
  const cell = ui.hoveredCell;
  const hoveredUnit = cell && unitAt(cell);
  const actor = currentUnit();
  const selected = canAct() ? resolveSelectedAction(actor) : null;
  const shapes = [];
  const coveredCellKeys = new Set();

  if (selected) {
    const { targeting } = selected;
    const { mode } = targeting;
    if (mode === 'unit') {
      if (cell && hoveredUnit) shapes.push(cellRect(cell.x, cell.y, 'dest'));
    } else if (mode === 'cell') {
      if (cell) shapes.push(cellRect(cell.x, cell.y, hoveredUnit ? 'dest bad' : 'dest cell-pick'));
    } else if (mode === 'area' || mode === 'self') {
      const targetPos = mode === 'self' ? actor?.position : cell;
      if (actor && targetPos) {
        if (isDirectionalTargeting(targeting) && sameCell(targetPos, actor.position)) {
          shapes.push(cellRect(targetPos.x, targetPos.y, 'dest bad'));
        } else {
          for (const item of cellsInArea(actor.position, targetPos, targeting)) {
            coveredCellKeys.add(`${item.x},${item.y}`);
            shapes.push(cellRect(item.x, item.y, mode === 'self' ? 'aoe self-area' : 'aoe', 3, 6));
          }
          const marker = mode === 'self' ? 'dest cell-pick' : 'aoe-center';
          shapes.push(cellRect(targetPos.x, targetPos.y, marker));
        }
      }
    } else if (cell) {
      // mode === 'any'
      shapes.push(cellRect(cell.x, cell.y, hoveredUnit ? 'dest' : 'dest cell-pick'));
    }
  } else if (cell && canAct() && !ui.dockInspectId && !hoveredUnit && resource(actor, 'MOVE').current > 0) {
    shapes.push(cellRect(cell.x, cell.y, 'dest'));
  }

  overlay.innerHTML = shapes.join('');

  const mode = selected?.targeting.mode ?? null;
  for (const token of $('#tokens').children) {
    const target = findUnit(token.dataset.unitId);
    const isAlive = Boolean(target && alive(target));
    const inArea = isAlive && coveredCellKeys.has(`${target.position.x},${target.position.y}`);
    const unitSelectable = isAlive && Boolean(selected) && (
      mode === 'unit' || mode === 'any' || (mode === 'self' && target === actor)
    );
    const highlightFoe = (unitSelectable || inArea) && !isFriendly(target);
    const highlightAlly = (unitSelectable || inArea) && isFriendly(target);
    token.classList.toggle('tgt', highlightFoe);
    token.classList.toggle('ally-tgt', highlightAlly);
    token.classList.toggle('aoe-hit', inArea);
    token.classList.toggle('hot', Boolean(target) && (target === hoveredUnit || (mode === 'self' && target === actor)));
  }
}

function bar(kind, hp) {
  return `<div class="bar ${kind}"><i style="--v:${fraction(hp)}"></i></div>`;
}

function bindUnitControls(container) {
  for (const element of container.querySelectorAll('[data-inspect]')) {
    const unitId = element.dataset.inspect;
    element.onclick = () => inspectUnitInDock(unitId);
  }
}

function renderInitiative() {
  const element = $('#initiative');
  const { battle } = ui;
  if (!battle) {
    element.replaceChildren();
    return;
  }
  const now = currentUnit();
  const order = battle.turnOrder.map(findUnit).filter(Boolean);
  const start = Math.max(0, order.indexOf(now));
  const arranged = [...order.slice(start), ...order.slice(0, start)];
  const chips = arranged.map(unit => {
    const relation = unitRelation(unit);
    const sideCls = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally-ai' : 'ally';
    return `<button type="button" class="chip ${sideCls}${unit === now ? ' now' : ''}${unit.id === ui.dockInspectId ? ' inspected' : ''}"
      data-inspect="${html(unit.id)}" title="${html(unit.name)}" aria-label="${html(unit.name)}">${portrait(unit)}${bar('', resource(unit, 'HP'))}</button>`;
  });
  const label = canAct() ? '你的回合' : '战斗阶段';
  element.innerHTML = `<div class="ribbon glass"><div class="round"><span>第</span><b>${battle.round}</b><span>轮</span></div>
      ${chips.join('')}</div>
    <div class="turn-cap">${html(now?.name ?? battle.title)}${now ? `<small>${label}</small>` : ''}</div>`;
  bindUnitControls(element);
}

function renderParty() {
  const element = $('#party');
  const players = (ui.battle?.units ?? []).filter(isPlayer);
  element.innerHTML = players.map((unit, unitIndex) => {
    const hp = resource(unit, 'HP');
    const hpRatio = fraction(hp);
    const lostPct = Number(((1 - hpRatio) * 100).toFixed(2));
    const isNow = unit === currentUnit();
    const isAlive = alive(unit);
    const isInspected = unit.id === ui.dockInspectId;
    const visibleBuffs = unit.buffs.slice(0, 8);
    const extraBuffs = unit.buffs.length - visibleBuffs.length;
    const buffsHtml = unit.buffs.length
      ? `<div class="party-buffs">${visibleBuffs.map((buff, buffIndex) => {
        const rounds = buff.remainingRounds !== null && buff.remainingRounds !== undefined
          ? `<sup>${html(buff.remainingRounds)}</sup>` : '';
        return `<span class="party-buff" data-party-unit="${unitIndex}" data-party-buff="${buffIndex}" title="${html(buff.name)}">${icon(buff.iconKey, DEFAULT_ICONS.buffs)}${rounds}</span>`;
      }).join('')}${extraBuffs > 0 ? `<span class="party-buff more">+${extraBuffs}</span>` : ''}</div>`
      : '';
    return `<div class="party-row${isNow ? ' now' : ''}${isAlive ? '' : ' down'}">
      <button type="button" class="party-card${isNow ? ' now' : ''}${isInspected ? ' inspected' : ''}${isAlive ? '' : ' down'}" data-inspect="${html(unit.id)}" aria-label="${html(unit.name)}">
        <div class="party-frame" style="--lost-pct:${lostPct}">
          ${portrait(unit)}
          ${lostPct > 0 && isAlive ? '<div class="dmg-wash" aria-hidden="true"></div>' : ''}
        </div>
      </button>
      <div class="party-aside">
        <span class="party-nm">${html(unit.name)}</span>
        ${buffsHtml}
      </div>
    </div>`;
  }).join('');
  bindUnitControls(element);
  for (const badge of element.querySelectorAll('[data-party-buff]')) {
    const unit = players[Number(badge.dataset.partyUnit)];
    const buff = unit?.buffs[Number(badge.dataset.partyBuff)];
    if (!buff) continue;
    badge.onmouseenter = () => showTip(badge, buff);
    badge.onmouseleave = hideTip;
    badge.onclick = event => {
      event.stopPropagation();
      inspectUnitInDock(unit.id, { tab: 'buffs' });
    };
  }
}

function renderMedal(unit, isInspecting = false) {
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
  return `<div class="medal">
    <div class="medal-frame${isAlive ? '' : ' down'}" style="--lost-pct:${lostPct}">
      ${portrait(unit)}
      ${lostPct > 0 && isAlive ? '<div class="dmg-wash" aria-hidden="true"></div>' : ''}
    </div>${levelHtml}${badgeHtml}</div>`;
}

function renderResources(unit) {
  const hp = resource(unit, 'HP');
  const mp = resource(unit, 'MP');
  const sp = resource(unit, 'SP');
  const shield = resource(unit, 'SHIELD');
  const action = resource(unit, 'ACTION');
  const bonusAction = resource(unit, 'BONUS_ACTION');
  const reaction = resource(unit, 'REACTION');
  const move = resource(unit, 'MOVE');
  const meter = (kind, value) => `<div class="${kind.toLowerCase()}" data-resource="${kind}"><small>${kind}</small><b>${value.current}</b><span>/ ${value.max}</span></div>`;
  const shieldCount = shield.current > 0
    ? `<div class="shield" data-resource="SHIELD"><small>盾</small><b>${shield.current}</b></div>` : '';
  const extra = Object.entries(unit.resources)
    .filter(([key]) => !STANDARD_RESOURCES.has(key))
    .map(([key, value]) => `<span data-resource="${html(key)}" title="${html(value.description ?? value.name)}">${html(value.name)} <b>${value.current}/${value.max}</b></span>`)
    .join('');
  return `<div class="info"><div class="nm">${html(unit.name)}</div>
    <div class="res">${meter('HP', hp)}${meter('MP', mp)}${meter('SP', sp)}${shieldCount}</div>
    ${extra ? `<div class="extra-res">${extra}</div>` : ''}
    <div class="eco"><div class="e${action.current <= 0 ? ' used' : ''}"><span>动作</span><b data-resource="ACTION">${action.current}</b></div>
    <div class="e${bonusAction.current <= 0 ? ' used' : ''}"><span>附赠</span><b data-resource="BONUS_ACTION">${bonusAction.current}</b></div>
    <div class="e react${reaction.current <= 0 ? ' used' : ''}"><span>反应</span><b data-resource="REACTION">${reaction.current}</b></div>
    <div class="mv"><span>移动 <b data-resource="MOVE">${move.current}</b> 格</span>${bar('', move)}</div></div></div>`;
}

function deckSlots(unit) {
  const entries = unit[ui.tab];
  const stats = ui.tab === 'buffs'
    ? STATS.map(([key, label]) => ({ stat: label, value: unit.stats[key] }))
    : [];
  if (stats.length) stats.push(null);
  const slots = [...stats, ...entries];
  ui.pages = Math.max(1, Math.ceil(slots.length / PAGE_SIZE));
  ui.page = clamp(ui.page, 0, ui.pages - 1);
  const visible = slots.slice(ui.page * PAGE_SIZE, (ui.page + 1) * PAGE_SIZE);
  while (visible.length < PAGE_SIZE) visible.push(null);
  return visible;
}

function targetingLabel(targeting) {
  if (!targeting) return undefined;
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

function slotHTML(entry, index, unit, isInspecting = false) {
  if (!entry) return '<div class="slot empty"></div>';
  if (entry.stat) return `<div class="slot stat"><small>${entry.stat}</small><b>${entry.value}</b></div>`;
  const isEquipment = ui.tab === 'equipments';
  const isBuff = ui.tab === 'buffs';
  const actionKind = ui.tab === 'skills' ? 'skill' : ui.tab === 'items' ? 'item' : isEquipment ? 'equipment' : null;
  const cooling = actionKind === 'skill' && (entry.remainingCooldown ?? 0) > 0;
  const exhausted = actionKind === 'skill' && entry.remainingUses === 0;
  const duration = entry.remainingRounds === null ? '—' : entry.remainingRounds;
  let badge = isEquipment ? (entry.isEquipped ? '穿' : undefined) : (entry.count ?? duration);
  if (isBuff && entry.stacks > 1) badge = `×${entry.stacks}`;
  if (cooling) {
    badge = `CD ${entry.remainingCooldown}`;
  } else if (actionKind === 'skill' && entry.remainingUses !== undefined) {
    badge = entry.maxUses === undefined ? `${entry.remainingUses}` : `${entry.remainingUses}/${entry.maxUses}`;
  }
  const iconKey = own(ICONS, entry.iconKey) ? entry.iconKey : DEFAULT_ICONS[ui.tab];
  const selected = !isInspecting && Boolean(actionKind)
    && ui.selectedAction?.kind === actionKind && ui.selectedAction?.id === entry.id;
  const readonly = isInspecting || !actionKind;
  const equipCls = isEquipment ? (entry.isEquipped ? ' equipped' : ' unequipped') : '';
  const buffCls = isBuff ? (entry.category === 'debuff' ? ' st bad' : ' st') : '';
  const skillCls = `${cooling ? ' cooling' : ''}${exhausted ? ' exhausted' : ''}`;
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

function slotTip(entry, { canToggleEquip = false } = {}) {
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
    entry.remainingRounds === undefined ? undefined
      : entry.remainingRounds === null ? '持续时间依效果决定' : `剩余 ${entry.remainingRounds} 回合`,
    own(BUFF_CATEGORIES, entry.category), own(BUFF_SOURCES, entry.sourceType), stackLabel,
  ].filter(Boolean);
  const rules = [...Object.values(entry.effect ?? {}), ...Object.values(entry.specialRules ?? {})];
  const equipHint = canToggleEquip && entry.isEquipped !== undefined
    ? `<p class="tt-d" style="color:var(--gold)">点击选中后可${entry.isEquipped ? '卸下' : '穿戴'}</p>`
    : '';
  return `<div class="tt-h"><b>${html(entry.name)}</b></div>
    <div class="tt-m">${html(detail.join(' · '))}</div><div class="tt-d">${html(entry.description)}</div>
    ${rules.map(rule => `<p class="tt-d">${html(rule)}</p>`).join('')}${equipHint}`;
}

const tip = $('#tip');
function showTip(element, entry, options) {
  tip.innerHTML = slotTip(entry, options);
  const bounds = element.getBoundingClientRect();
  tip.classList.add('on');
  tip.style.left = `${clamp(bounds.left + (bounds.width - tip.offsetWidth) / 2, 8, innerWidth - tip.offsetWidth - 8)}px`;
  const preferTop = bounds.top - tip.offsetHeight - 10;
  tip.style.top = `${preferTop >= 8 ? preferTop : Math.min(innerHeight - tip.offsetHeight - 8, bounds.bottom + 10)}px`;
}
function hideTip() { tip.classList.remove('on'); }

function selectTab(tab) {
  ui.tab = tab;
  ui.page = 0;
  if (ui.dockInspectId) {
    hideTip();
    renderDock();
    return;
  }
  ui.prevPlayerTab = tab;
  ui.selectedAction = null;
  hideTip();
  renderDock();
  renderOverlay();
}

function flipPage(direction) {
  const page = clamp(ui.page + direction, 0, ui.pages - 1);
  if (page === ui.page) return;
  ui.page = page;
  hideTip();
  renderDock();
}

function renderSelectedHint(selected) {
  if (!selected) return '';
  const name = html(selected.entry.name);
  if (selected.kind === 'equipment') {
    const verb = selected.entry.isEquipped ? '卸下' : '穿戴';
    return `<span><b>${name}</b></span><button type="button" class="hint-cast-btn" data-cast-self>${verb}</button>`;
  }
  const { targeting } = selected;
  const { mode } = targeting;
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

function renderDock() {
  const dock = $('#dock');
  const active = activeControlUnit();
  const inspected = ui.dockInspectId ? findUnit(ui.dockInspectId) : null;
  const isInspecting = Boolean(inspected && inspected !== active);
  const unit = isInspecting ? inspected : active;
  if (!unit) {
    dock.replaceChildren();
    return;
  }
  const slots = deckSlots(unit);
  const tabs = TABS.map(([key, label]) => `<button type="button" class="tab${ui.tab === key ? ' on' : ''}" data-tab="${key}"
    aria-pressed="${ui.tab === key}">${label}<sup>${unit[key].length}</sup></button>`).join('');
  const selected = !isInspecting ? resolveSelectedAction(unit) : null;
  const pager = ui.pages > 1 ? `<span class="pager">
    <button type="button" data-page="-1" class="pg-btn" aria-label="上一页"${ui.page === 0 ? ' disabled' : ''}>${icon('chevL')}</button>
    <span>${ui.page + 1}/${ui.pages}</span>
    <button type="button" data-page="1" class="pg-btn" aria-label="下一页"${ui.page === ui.pages - 1 ? ' disabled' : ''}>${icon('chevR')}</button></span>` : '';
  const hintHtml = isInspecting
    ? '<span>只读查看 · 悬停看详情 · <b>右键 / ESC</b> 返回</span>'
    : renderSelectedHint(selected);
  const delayReason = isInspecting ? '' : delayTurnUnavailableReason();
  const endHtml = isInspecting
    ? `<button type="button" class="endbtn return-btn" data-exit-inspect title="返回当前行动角色（ESC / 右键）">
        ${icon('chevL')}<span>返回操控</span><span class="ret-sub">${html(active?.name ?? '')}</span><kbd>ESC</kbd></button>`
    : `<button type="button" class="endbtn${canAct() ? '' : ' wait'}" data-end-turn${canAct() ? '' : ' disabled'}>
        ${icon('hourglass')}<span>结束回合</span><kbd>SPACE</kbd></button>
      <button type="button" class="delaybtn" data-delay-turn title="${html(delayReason || '移至本轮末尾')}"${delayReason ? ' disabled' : ''}>
        ${icon('whirl')}<span>延迟行动</span></button>`;
  const inspectCls = isInspecting ? ` inspecting inspect-${unitRelation(unit)}` : '';
  dock.innerHTML = `<div class="capsule glass${inspectCls}">${renderMedal(unit, isInspecting)}${renderResources(unit)}<div class="sep"></div>
    <div class="deck"><div class="tabs">${tabs}<div class="hint">${hintHtml}</div>${pager}</div>
      <div class="grid">${slots.map((entry, index) => slotHTML(entry, index, unit, isInspecting)).join('')}</div></div>
    <div class="endwrap">${endHtml}</div></div>`;
  for (const tab of dock.querySelectorAll('[data-tab]')) {
    tab.onclick = () => selectTab(tab.dataset.tab);
  }
  for (const page of dock.querySelectorAll('[data-page]')) {
    page.onclick = () => flipPage(Number(page.dataset.page));
  }
  dock.querySelector('.grid').addEventListener('wheel', event => {
    if (ui.pages <= 1 || Math.abs(event.deltaY) <= 4) return;
    event.preventDefault();
    flipPage(Math.sign(event.deltaY));
  }, { passive: false });
  for (const slot of dock.querySelectorAll('[data-slot]')) {
    const entry = slots[slot.dataset.slot];
    const canToggleEquip = !isInspecting && canAct() && ui.tab === 'equipments';
    slot.onmouseenter = slot.onfocus = () => showTip(slot, entry, { canToggleEquip });
    slot.onmouseleave = slot.onblur = hideTip;
    if (!isInspecting && slot.dataset.actionKind && slot.dataset.actionId) {
      slot.onclick = () => selectAction(slot.dataset.actionKind, slot.dataset.actionId);
    }
  }
  const castSelfBtn = dock.querySelector('[data-cast-self]');
  if (castSelfBtn) castSelfBtn.onclick = () => submitSelectedAction({ kind: 'self' });
  const endBtn = dock.querySelector('[data-end-turn]');
  if (endBtn) endBtn.onclick = endTurn;
  const delayBtn = dock.querySelector('[data-delay-turn]');
  if (delayBtn) delayBtn.onclick = () => {
    if (canDelayTurn()) sendAction({ kind: 'delayTurn' });
  };
  const exitBtn = dock.querySelector('[data-exit-inspect]');
  if (exitBtn) exitBtn.onclick = exitDockInspect;
}

function endTurn() {
  if (canAct()) sendAction({ kind: 'endTurn' });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unitRefBadge(unit) {
  const relation = unitRelation(unit);
  const side = relation === 'foe' ? 'foe' : relation === 'ally-ai' ? 'ally-ai' : 'ally';
  return `<button type="button" class="unit-ref ${side}" data-inspect="${html(unit.id)}">${html(unit.name)}</button>`;
}

function formatNarrationText(rawText) {
  const text = String(rawText ?? '');
  const units = ui.battle?.units ?? [];
  if (!units.length) return html(text);
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const sortedIds = [...byId.keys()].sort((a, b) => b.length - a.length);
  const idAlt = sortedIds.map(escapeRegExp).join('|');
  // 优先匹配 [[unit_id]]，再以 ASCII 词边界安全兜底裸 unit_id。
  const pattern = new RegExp(`\\[\\[([^\\]]+)\\]\\]|(?<![A-Za-z0-9_])(${idAlt})(?![A-Za-z0-9_])`, 'g');
  let cursor = 0;
  let result = '';
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    result += html(text.slice(cursor, start));
    const unitId = match[1] ?? match[2];
    const unit = byId.get(unitId);
    result += unit ? unitRefBadge(unit) : html(match[0]);
    cursor = start + match[0].length;
  }
  result += html(text.slice(cursor));
  return result;
}

function renderLog() {
  const log = $('#log');
  const { battle } = ui;
  if (!battle) {
    log.replaceChildren();
    log.className = '';
    return;
  }
  const entries = battle.narrations.slice(ui.logOpen ? -60 : -5);
  const rows = entries.map(raw => {
    const entry = typeof raw === 'string' ? { text: raw, tone: 'normal' } : raw;
    const actor = entry.actorId ? findUnit(entry.actorId) : null;
    const toneClass = entry.tone && entry.tone !== 'normal' ? ` t-${entry.tone}` : '';
    const actorRelation = actor ? unitRelation(actor) : '';
    const whoCls = actorRelation === 'foe' ? ' foe' : actorRelation === 'ally-ai' ? ' ally-ai' : '';
    const whoHtml = actor
      ? `<span class="who${whoCls}">${portrait(actor)}</span>`
      : `<i class="who mark">${icon('spark')}</i>`;
    return `<div class="le${toneClass}">${whoHtml}<span class="tx">${formatNarrationText(entry.text)}</span></div>`;
  }).join('');
  log.className = `glass${ui.logOpen ? ' open' : ''}`;
  log.innerHTML = `<button type="button" class="log-h" aria-expanded="${ui.logOpen}">
    <span class="ttl">${icon('scroll')}战斗记录</span><small>${battle.narrations.length} 条</small>${icon('chevR')}</button><div class="log-b">${rows}</div>`;
  const body = log.querySelector('.log-b');
  body.scrollTop = body.scrollHeight;
  log.querySelector('.log-h').onclick = () => {
    ui.logOpen = !ui.logOpen;
    renderLog();
  };
  bindUnitControls(log);
}

/* ==================== AI 紧凑灵动胶囊 + 透视卡 ==================== */
function startAiClock() {
  if (aiElapsedTimer) return;
  if (!ui.ai.startedAt) ui.ai.startedAt = performance.now();
  aiElapsedTimer = setInterval(() => {
    if (!ui.ai.active && !ui.playing && !ui.battle?.busy) {
      stopAiClock();
      return;
    }
    ui.ai.elapsedSec = (performance.now() - ui.ai.startedAt) / 1000;
    const el = $('#ai-pill-wrap .elapsed');
    if (el) el.textContent = `${ui.ai.elapsedSec.toFixed(1)}s`;
  }, 100);
}

function stopAiClock() {
  clearInterval(aiElapsedTimer);
  aiElapsedTimer = null;
}

function setCompactPillTitle(title, kind = '', immediate = false) {
  const now = performance.now();
  const elapsed = now - ui.ai.lastTitleAt;
  if (immediate || !ui.ai.compactTitle || elapsed >= PILL_TITLE_THROTTLE_MS) {
    clearTimeout(pillTitleTimer);
    pillTitleTimer = null;
    ui.ai.compactTitle = title;
    ui.ai.compactKind = kind;
    ui.ai.lastTitleAt = now;
    ui.ai.pendingTitle = null;
    renderAiPill();
    return;
  }
  ui.ai.pendingTitle = { title, kind };
  if (!pillTitleTimer) {
    pillTitleTimer = setTimeout(() => {
      pillTitleTimer = null;
      if (ui.ai.pendingTitle) {
        const next = ui.ai.pendingTitle;
        ui.ai.pendingTitle = null;
        setCompactPillTitle(next.title, next.kind, true);
      }
    }, PILL_TITLE_THROTTLE_MS - elapsed);
  }
}

function pillTagForTool(toolName) {
  if (toolName === 'roll_dice') return { tag: '掷骰', cls: 'dice' };
  if (toolName === 'execute_operations') return { tag: '操作', cls: 'exec' };
  return { tag: '查询', cls: 'tool' };
}

function clearPillDismissTimers() {
  clearTimeout(pillDismissTimer);
  clearTimeout(pillFadeTimer);
  pillDismissTimer = null;
  pillFadeTimer = null;
  ui.ai.fading = false;
}

function dismissAiPill() {
  clearPillDismissTimers();
  clearTimeout(pillTitleTimer);
  pillTitleTimer = null;
  ui.ai.settled = false;
  ui.ai.pendingTitle = null;
  renderAiPill();
}

function scheduleCompactPillDismiss() {
  clearPillDismissTimers();
  pillDismissTimer = setTimeout(() => {
    pillDismissTimer = null;
    if (!ui.ai.settled || ui.pillOpen || ui.ai.active || ui.playing) return;
    ui.ai.fading = true;
    renderAiPill();
    pillFadeTimer = setTimeout(() => {
      pillFadeTimer = null;
      if (!ui.ai.settled || ui.pillOpen || ui.ai.active || ui.playing) return;
      ui.ai.settled = false;
      ui.ai.fading = false;
      renderAiPill();
    }, PILL_FADE_OUT_MS);
  }, PILL_COMPACT_LINGER_MS);
}

function finishAiPillIfIdle() {
  if (ui.ai.active || ui.playing || playbackQueue.length > 0) return;
  stopAiClock();
  clearTimeout(pillTitleTimer);
  pillTitleTimer = null;
  ui.ai.pendingTitle = null;
  const hasContent = Boolean(ui.ai.thinking || ui.ai.items.length > 0 || ui.ai.text);
  if (!hasContent) {
    ui.ai.settled = false;
    renderAiPill();
    return;
  }
  ui.ai.settled = true;
  ui.ai.fading = false;
  ui.ai.compactTitle = ui.ai.lastError ? '✕ 结算中断' : '✓ 结算完成';
  ui.ai.compactKind = ui.ai.lastError ? 'err' : 'idle';
  renderAiPill();
  if (!ui.pillOpen) {
    scheduleCompactPillDismiss();
  }
}

function renderAiPill() {
  const wrap = $('#ai-pill-wrap');
  if (!wrap) return;
  const visible = ui.ai.active || ui.playing || ui.ai.settled || Boolean(ui.battle?.busy);
  wrap.hidden = !visible;
  if (!visible) {
    wrap.classList.remove('fading');
    return;
  }

  wrap.classList.toggle('open', ui.pillOpen);
  wrap.classList.toggle('fading', ui.ai.fading);
  const titleText = ui.ai.compactTitle || (ui.ai.scope === 'setup' ? '正在构建战场…' : 'AI 正在结算…');
  const skipBtn = ui.playing
    ? '<button type="button" class="ai-skip-btn" data-skip-playback>跳过</button>'
    : '';
  const dismissBtn = ui.ai.settled && ui.pillOpen && !ui.ai.active && !ui.playing
    ? '<button type="button" class="ai-dismiss-btn" data-pill-dismiss aria-label="关闭本轮面板" title="关闭（保留下次展开习惯）">✕</button>'
    : '';

  const hasItems = ui.ai.items.length > 0;
  const thinkHtml = ui.ai.thinking
    ? `<div class="pill-think${hasItems ? ' compact' : ''}" data-pill-think>${html(ui.ai.thinking.slice(-1400))}${ui.ai.active && !hasItems ? '<span class="ai-caret"></span>' : ''}</div>`
    : '';

  const listHtml = ui.ai.items.map(item => {
    const { tag, cls } = pillTagForTool(item.toolName);
    const isErr = item.status === 'err';
    const isCur = item.status === 'plan' || item.status === 'running' || item.status === 'playing';
    const stateText = item.status === 'plan' ? '拟定中…'
      : item.status === 'running' ? '执行中…'
      : item.status === 'playing' ? '⚔ 演出中'
      : item.status === 'err' ? '✕ 回滚'
      : '✓';
    const stateCls = item.status === 'done' ? 'ok' : isErr ? 'err' : item.status === 'playing' ? 'play' : '';
    return `<div class="pill-ev${isCur ? ' cur' : ''}${isErr ? ' err' : ''}">
      <span class="ai-tag ${isErr ? 'err' : cls}">${tag}</span>
      <div class="ev-tx"><b>${html(item.label)}</b>${item.summary ? `<div class="ev-sub">${html(item.summary)}</div>` : ''}</div>
      <span class="ev-st ${stateCls}">${stateText}</span>
    </div>`;
  }).join('');

  const textHtml = ui.ai.text
    ? `<div class="pill-ev"><span class="ai-tag text">回复</span><div class="ev-tx">${html(ui.ai.text)}</div></div>`
    : '';

  const emptyHint = !thinkHtml && !listHtml && !textHtml
    ? '<div class="pill-ev"><div class="ev-tx">正在等待模型响应…</div></div>'
    : '';

  wrap.innerHTML = `<div class="ai-pill">
      <button type="button" class="ai-pill-main" data-pill-toggle aria-expanded="${ui.pillOpen}" title="${ui.ai.settled && ui.pillOpen ? '点击收起并关闭' : '点击展开/收起 AI 实时思考与操作'}">
        <i class="ai-dot ${html(ui.ai.compactKind || '')}"></i>
        <span class="stage">${html(titleText)}</span>
        <span class="elapsed">${ui.ai.elapsedSec.toFixed(1)}s</span>
        <span class="chev">${icon('chevR')}</span>
      </button>${skipBtn}${dismissBtn}
    </div>
    <div class="ai-pill-drawer" data-pill-drawer>${thinkHtml}<div class="pill-timeline">${listHtml}${textHtml}${emptyHint}</div></div>`;

  wrap.querySelector('[data-pill-toggle]').onclick = () => {
    const nextOpen = !ui.pillOpen;
    ui.pillOpen = nextOpen;
    saveAiPillOpen(nextOpen);
    if (nextOpen) {
      // 缓冲期间点开，取消倒计时转为稳态驻留。
      clearPillDismissTimers();
      renderAiPill();
    } else if (ui.ai.settled && !ui.ai.active && !ui.playing) {
      // 已结算完毕的展开态，点收起直接消失。
      dismissAiPill();
    } else {
      renderAiPill();
    }
  };
  const skip = wrap.querySelector('[data-skip-playback]');
  if (skip) skip.onclick = skipPlayback;
  const dismiss = wrap.querySelector('[data-pill-dismiss]');
  if (dismiss) dismiss.onclick = dismissAiPill;
  if (ui.pillOpen) {
    const thinkBox = wrap.querySelector('[data-pill-think]');
    if (thinkBox) thinkBox.scrollTop = thinkBox.scrollHeight;
    const drawer = wrap.querySelector('[data-pill-drawer]');
    if (drawer) drawer.scrollTop = drawer.scrollHeight;
  }
}

/* ==================== 演出队列 + 8 方向 7 种移动特效 ==================== */
function cellCenterPx(cell) {
  return { cx: (cell.x + 0.5) * CELL_WIDTH, cy: (cell.y + 0.5) * cellHeight };
}

function clearMoveTrail() {
  if (trailOverlay) trailOverlay.innerHTML = '';
}

function sleepPlayback(ms, token) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (token !== playbackToken) reject('skipped');
      else resolve();
    }, ms);
    if (token !== playbackToken) {
      clearTimeout(timer);
      reject('skipped');
    }
  });
}

function animatePlaybackRaf(durationMs, token, onFrame) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    function tick(now) {
      if (token !== playbackToken) { reject('skipped'); return; }
      const t = clamp((now - started) / Math.max(1, durationMs), 0, 1);
      onFrame(t);
      if (t >= 1) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

function findGridPath(from, to, unitId) {
  if (!ui.battle || (from.x === to.x && from.y === to.y)) return [from];
  const width = ui.battle.width;
  const height = ui.battle.height;
  const key = (x, y) => `${x},${y}`;
  const startKey = key(from.x, from.y);
  const targetKey = key(to.x, to.y);
  const blocked = new Set(
    ui.battle.units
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

function renderWalkTrail(path, doneIdx, foe, fading = false) {
  if (!trailOverlay || !path || path.length < 2) {
    clearMoveTrail();
    return;
  }
  const pts = path.map(cellCenterPx);
  const toPoints = arr => arr.map(p => `${p.cx},${p.cy}`).join(' ');
  const donePts = pts.slice(0, Math.min(pts.length, doneIdx + 1));
  const remPts = pts.slice(Math.max(0, doneIdx));
  const start = pts[0];
  const dest = path[path.length - 1];
  const destPt = pts[pts.length - 1];
  const nodes = pts.slice(1, -1).map((p, i) =>
    `<circle class="move-node${i + 1 <= doneIdx ? ' done' : ''}" cx="${p.cx}" cy="${p.cy}" r="3.2"/>`,
  ).join('');
  trailOverlay.innerHTML = `<g class="${foe ? 'move-trail-foe' : ''}${fading ? ' trail-fade' : ''}">
    <rect class="move-dest" x="${dest.x * CELL_WIDTH + 5}" y="${dest.y * cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${cellHeight - 10}"/>
    <polyline class="move-trail-bg" points="${toPoints(pts)}"/>
    ${donePts.length >= 2 ? `<polyline class="move-trail-done" points="${toPoints(donePts)}"/>` : ''}
    ${remPts.length >= 2 ? `<polyline class="move-trail-rem" points="${toPoints(remPts)}"/>` : ''}
    <circle class="move-origin" cx="${start.cx}" cy="${start.cy}" r="7"/>
    ${nodes}
    <text class="move-dist" x="${destPt.cx}" y="${dest.y * cellHeight - 6}">${path.length - 1} 格</text>
  </g>`;
}

function spawnFloatAt(unitId, text, cls) {
  if (!fxLayer) return;
  const unit = findUnit(unitId);
  if (!unit) return;
  const el = document.createElement('div');
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${(unit.position.x + 0.5) * CELL_WIDTH}px`;
  el.style.top = `${(unit.position.y + 0.25) * cellHeight}px`;
  fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

async function playMovement(movement, token) {
  const { unitId, from, to, style = 'walk' } = movement;
  if (!from || !to || (from.x === to.x && from.y === to.y)) return;
  const unit = findUnit(unitId);
  const foe = unit ? !isFriendly(unit) : false;
  const p1 = cellCenterPx(from);
  const p2 = cellCenterPx(to);
  const tokenEl = () => $(`#tokens .token[data-unit-id="${CSS.escape(unitId)}"]`);

  animatingUnitIds.add(unitId);
  lookAt({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, true);
  try {
    const startEl = tokenEl();
    if (startEl) {
      startEl.style.left = `${p1.cx}px`;
      startEl.style.top = `${p1.cy}px`;
    }

    if (style === 'teleport') {
      const mx = (p1.cx + p2.cx) / 2;
      const my = Math.min(p1.cy, p2.cy) - 56;
      const drawTp = (fading = false) => {
        if (!trailOverlay) return;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="tp-ring" cx="${p1.cx}" cy="${p1.cy}" r="18"/>
          <circle class="tp-ring" cx="${p2.cx}" cy="${p2.cy}" r="22"/>
          <path class="tp-arc" d="M ${p1.cx} ${p1.cy} Q ${mx} ${my} ${p2.cx} ${p2.cy}"/>
        </g>`;
      };
      drawTp(false);
      startEl?.classList.add('blink-out');
      await sleepPlayback(240, token);
      if (startEl) {
        startEl.classList.remove('blink-out');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
        startEl.classList.add('blink-in');
      }
      await sleepPlayback(260, token);
      startEl?.classList.remove('blink-in');
      drawTp(true);
      await sleepPlayback(280, token);
      clearMoveTrail();
      return;
    }

    if (style === 'charge') {
      const dx = p2.cx - p1.cx;
      const dy = p2.cy - p1.cy;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const drawCharge = (t, fading = false) => {
        if (!trailOverlay) return;
        const cx = p1.cx + dx * t;
        const cy = p1.cy + dy * t;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="charge-wake" x1="${p1.cx + nx * 10}" y1="${p1.cy + ny * 10}" x2="${cx + nx * 6}" y2="${cy + ny * 6}"/>
          <line class="charge-wake" x1="${p1.cx - nx * 10}" y1="${p1.cy - ny * 10}" x2="${cx - nx * 6}" y2="${cy - ny * 6}"/>
          <line class="charge-line" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${cellHeight - 10}"/>
        </g>`;
      };
      drawCharge(0);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = t < 0.82 ? Math.pow(t / 0.82, 0.55) * 1.04 : 1.04 - ((t - 0.82) / 0.18) * 0.04;
        if (startEl) {
          startEl.style.left = `${p1.cx + dx * ease}px`;
          startEl.style.top = `${p1.cy + dy * ease}px`;
          startEl.style.transform = `scale(${t < 0.85 ? 1.08 : 1}, ${t < 0.85 ? 0.94 : 1})`;
        }
        drawCharge(clamp(ease, 0, 1));
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring" cx="${p2.cx}" cy="${p2.cy}" r="24"/>`;
      await sleepPlayback(220, token);
      drawCharge(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'jump') {
      const mx = (p1.cx + p2.cx) / 2;
      const peakLift = 88;
      const my = Math.min(p1.cy, p2.cy) - peakLift;
      const drawJump = (gx, gy, lift, fading = false) => {
        if (!trailOverlay) return;
        const sc = clamp(1 - lift / 180, 0.55, 1);
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${p1.cx}" y1="${p1.cy}" x2="${p2.cx}" y2="${p2.cy}"/>
          <path class="jump-arc" d="M ${p1.cx} ${p1.cy} Q ${mx} ${my} ${p2.cx} ${p2.cy}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${cellHeight - 10}"/>
          ${!fading ? `<ellipse class="air-shadow" cx="${gx}" cy="${gy + 18}" rx="${20 * sc}" ry="${9 * sc}"/>` : ''}
        </g>`;
      };
      drawJump(p1.cx, p1.cy, 0);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(520, token, t => {
        const inv = 1 - t;
        const gx = p1.cx + (p2.cx - p1.cx) * t;
        const gy = p1.cy + (p2.cy - p1.cy) * t;
        const arcX = inv * inv * p1.cx + 2 * inv * t * mx + t * t * p2.cx;
        const arcY = inv * inv * p1.cy + 2 * inv * t * my + t * t * p2.cy;
        const lift = Math.max(0, gy - arcY);
        if (startEl) {
          startEl.style.left = `${arcX}px`;
          startEl.style.top = `${arcY}px`;
          startEl.style.transform = `scale(${(1 + (lift / peakLift) * 0.26).toFixed(3)})`;
        }
        drawJump(gx, gy, lift);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
        startEl.classList.add('land-pop');
      }
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring" cx="${p2.cx}" cy="${p2.cy}" r="26"/>`;
      await sleepPlayback(240, token);
      startEl?.classList.remove('land-pop');
      drawJump(p2.cx, p2.cy, 0, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'fly') {
      const mx = (p1.cx + p2.cx) / 2;
      const my = (p1.cy + p2.cy) / 2 - 40;
      const drawFly = (gx, gy, alt, fading = false) => {
        if (!trailOverlay) return;
        const sc = clamp(1 - alt / 160, 0.62, 1);
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <line class="ground-proj" x1="${p1.cx}" y1="${p1.cy + 16}" x2="${p2.cx}" y2="${p2.cy + 16}"/>
          <path class="fly-arc" d="M ${p1.cx} ${p1.cy - 18} Q ${mx} ${my - 18} ${p2.cx} ${p2.cy - 18}"/>
          <rect class="move-dest" x="${to.x * CELL_WIDTH + 5}" y="${to.y * cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${cellHeight - 10}" style="stroke:#99d3f7;fill:rgba(153,211,247,.1)"/>
          ${!fading ? `<ellipse class="air-shadow" cx="${gx}" cy="${gy + 22}" rx="${21 * sc}" ry="${9 * sc}"/>` : ''}
        </g>`;
      };
      drawFly(p1.cx, p1.cy, 10);
      await sleepPlayback(120, token);
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(700, token, t => {
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const gx = p1.cx + (p2.cx - p1.cx) * ease;
        const gy = p1.cy + (p2.cy - p1.cy) * ease;
        const env = Math.sin(Math.PI * ease);
        const alt = 28 * Math.pow(env, 0.55) + Math.sin(t * Math.PI * 4) * 3.5 * env;
        if (startEl) {
          startEl.style.left = `${gx}px`;
          startEl.style.top = `${gy - alt}px`;
          startEl.style.transform = `scale(${(1 + 0.15 * Math.pow(env, 0.55)).toFixed(3)})`;
        }
        drawFly(gx, gy, alt);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.transform = '';
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      await sleepPlayback(200, token);
      drawFly(p2.cx, p2.cy, 0, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'burrow') {
      const drawBurrow = (prog, fading = false) => {
        if (!trailOverlay) return;
        const cx = p1.cx + (p2.cx - p1.cx) * prog;
        const cy = p1.cy + (p2.cy - p1.cy) * prog;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="burrow-dust" cx="${p1.cx}" cy="${p1.cy}" r="20"/>
          <circle class="burrow-dust" cx="${p2.cx}" cy="${p2.cy}" r="20" opacity="${prog > 0.85 ? 1 : 0.35}"/>
          ${prog > 0.02 ? `<line class="burrow-tunnel" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/><line class="burrow-crack" x1="${p1.cx}" y1="${p1.cy}" x2="${cx}" y2="${cy}"/>` : ''}
          ${!fading && prog > 0.02 && prog < 0.99 ? `<circle class="burrow-mound" cx="${cx}" cy="${cy}" r="13"/>` : ''}
        </g>`;
      };
      drawBurrow(0);
      startEl?.classList.add('dig-in');
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring earth" cx="${p1.cx}" cy="${p1.cy}" r="22"/>`;
      await sleepPlayback(260, token);
      await animatePlaybackRaf(580, token, t => drawBurrow(t));
      if (startEl) {
        startEl.classList.remove('dig-in');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
        startEl.classList.add('dig-out');
      }
      drawBurrow(1);
      if (trailOverlay) trailOverlay.innerHTML += `<circle class="shock-ring earth" cx="${p2.cx}" cy="${p2.cy}" r="26"/>`;
      await sleepPlayback(280, token);
      startEl?.classList.remove('dig-out');
      drawBurrow(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    if (style === 'forced') {
      const dx = p2.cx - p1.cx;
      const dy = p2.cy - p1.cy;
      const drawForced = (t, fading = false) => {
        if (!trailOverlay) return;
        trailOverlay.innerHTML = `<g class="${fading ? 'trail-fade' : ''}">
          <circle class="shock-ring foe" cx="${p1.cx}" cy="${p1.cy}" r="20"/>
          <line class="forced-line" x1="${p1.cx}" y1="${p1.cy}" x2="${p1.cx + dx * t}" y2="${p1.cy + dy * t}"/>
        </g>`;
      };
      startEl?.classList.add('hit');
      drawForced(0.05);
      await sleepPlayback(120, token);
      startEl?.classList.remove('hit');
      startEl?.classList.add('manual-anim');
      await animatePlaybackRaf(340, token, t => {
        const ease = 1 - Math.pow(1 - t, 3.2);
        const shake = (1 - t) * Math.sin(t * 28) * 3.5;
        if (startEl) {
          startEl.style.left = `${p1.cx + dx * ease}px`;
          startEl.style.top = `${p1.cy + dy * ease + shake}px`;
        }
        drawForced(ease);
      });
      if (startEl) {
        startEl.classList.remove('manual-anim');
        startEl.style.left = `${p2.cx}px`;
        startEl.style.top = `${p2.cy}px`;
      }
      await sleepPlayback(220, token);
      drawForced(1, true);
      await sleepPlayback(260, token);
      clearMoveTrail();
      return;
    }

    // 默认 walk：8 方向斜走寻路 + 虚线轨迹 + 沉稳平移与格间微顿
    const path = findGridPath(from, to, unitId);
    const totalSteps = path.length - 1;
    const stepMs = totalSteps > 5 ? 115 : 145;
    const stepPauseMs = totalSteps > 5 ? 45 : 75;
    renderWalkTrail(path, 0, foe, false);
    await sleepPlayback(160, token);
    if (startEl) {
      startEl.classList.add('walking');
      startEl.style.setProperty('--step-ms', `${stepMs}ms`);
    }
    for (let i = 1; i < path.length; i++) {
      const pt = cellCenterPx(path[i]);
      if (startEl) {
        startEl.style.left = `${pt.cx}px`;
        startEl.style.top = `${pt.cy}px`;
      }
      renderWalkTrail(path, i, foe, false);
      await sleepPlayback(stepMs, token);
      if (i < path.length - 1) {
        await sleepPlayback(stepPauseMs, token);
      }
    }
    startEl?.classList.remove('walking');
    await sleepPlayback(200, token);
    renderWalkTrail(path, path.length - 1, foe, true);
    await sleepPlayback(260, token);
    clearMoveTrail();
  } finally {
    const el = tokenEl();
    if (el) {
      el.classList.remove('walking', 'manual-anim', 'blink-out', 'blink-in', 'dig-in', 'dig-out', 'land-pop');
      el.style.transform = '';
    }
    animatingUnitIds.delete(unitId);
  }
}

function resolveActorActionCue(op) {
  const actorId = op.actorId;
  if (!actorId) return null;
  const actor = findUnit(actorId);
  if (!actor) return null;

  const deltas = op.resourceDeltas ?? [];
  const buffs = op.buffChanges ?? [];
  const otherTargetIds = [];
  const pushTarget = id => {
    if (id && id !== actorId && !otherTargetIds.includes(id)) otherTargetIds.push(id);
  };
  for (const d of deltas) {
    if (d.resource === 'HP') pushTarget(d.unitId);
  }
  for (const b of buffs) {
    if (b.kind === 'add') pushTarget(b.unitId);
  }

  const spentMp = deltas.some(d => d.unitId === actorId && d.resource === 'MP' && d.delta < 0);
  const spentAction = deltas.some(d => d.unitId === actorId && (d.resource === 'ACTION' || d.resource === 'BONUS_ACTION' || d.resource === 'REACTION') && d.delta < 0);
  const selfHealed = deltas.some(d => d.unitId === actorId && d.resource === 'HP' && d.delta > 0);
  const selfBuffed = buffs.some(b => b.unitId === actorId && b.kind === 'add');
  const gainedMove = deltas.some(d => d.unitId === actorId && d.resource === 'MOVE' && d.delta > 0);

  if (otherTargetIds.length > 0) {
    const primaryTarget = findUnit(otherTargetIds[0]);
    if (primaryTarget) {
      const dist = Math.hypot(primaryTarget.position.x - actor.position.x, primaryTarget.position.y - actor.position.y);
      const isHarm = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta < 0);
      const isHeal = deltas.some(d => d.unitId === primaryTarget.id && d.resource === 'HP' && d.delta > 0);
      if (isHarm && dist <= 1.6 && otherTargetIds.length === 1) {
        return { kind: 'lunge', actorId, target: primaryTarget, aura: spentMp ? 'arcane' : 'glow' };
      }
      return { kind: 'cast', actorId, aura: isHeal ? 'heal' : spentMp ? 'arcane' : 'glow' };
    }
  }

  if (op.narration?.tone === 'miss') {
    const foes = (ui.battle?.units ?? []).filter(u => alive(u) && isFriendly(u) !== isFriendly(actor));
    const nearest = foes
      .map(u => ({ unit: u, dist: Math.hypot(u.position.x - actor.position.x, u.position.y - actor.position.y) }))
      .sort((a, b) => a.dist - b.dist)[0];
    if (nearest && nearest.dist <= 1.6) {
      return { kind: 'lunge', actorId, target: nearest.unit, aura: 'glow' };
    }
    return { kind: 'cast', actorId, aura: spentMp ? 'arcane' : 'glow' };
  }

  // 自身治疗、上 Buff 或疾跑加速（排除纯回合开始自动恢复）
  if (spentAction && (selfHealed || selfBuffed || gainedMove)) {
    return { kind: 'self', actorId, aura: selfHealed ? 'heal' : spentMp ? 'arcane' : 'glow' };
  }
  return null;
}

function showCastRing(unitId, aura) {
  if (!trailOverlay) return;
  const unit = findUnit(unitId);
  if (!unit) return;
  const { cx, cy } = cellCenterPx(unit.position);
  const ringClass = aura === 'arcane' ? 'cast-ring arcane' : aura === 'heal' ? 'cast-ring heal' : 'cast-ring';
  trailOverlay.innerHTML = `<circle class="${ringClass}" cx="${cx}" cy="${cy}" r="28"/>`;
}

async function playActorActionAnimation(op, token, onImpact) {
  const cue = resolveActorActionCue(op);
  if (!cue) {
    onImpact();
    return;
  }
  const el = $(`#tokens .token[data-unit-id="${CSS.escape(cue.actorId)}"]`);
  if (!el) {
    onImpact();
    return;
  }

  const auraClass = cue.aura === 'arcane' ? 'cast-arcane' : cue.aura === 'heal' ? 'cast-heal' : 'cast-glow';
  animatingUnitIds.add(cue.actorId);
  let impacted = false;
  const triggerImpact = () => {
    if (impacted) return;
    impacted = true;
    onImpact();
  };

  try {
    el.classList.add('manual-anim', auraClass);

    if (cue.kind === 'lunge' && cue.target) {
      const actor = findUnit(cue.actorId);
      const fromPt = cellCenterPx(actor.position);
      const toPt = cellCenterPx(cue.target.position);
      const dx = toPt.cx - fromPt.cx;
      const dy = toPt.cy - fromPt.cy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      // 1. 蓄力微退
      await animatePlaybackRaf(85, token, t => {
        const pull = 7 * Math.sin(t * Math.PI * 0.5);
        el.style.transform = `translate(${(-ux * pull).toFixed(1)}px, ${(-uy * pull).toFixed(1)}px) scale(${(1 + 0.04 * t).toFixed(3)})`;
      });
      // 2. 快速突刺撞击
      await animatePlaybackRaf(95, token, t => {
        const ease = t * t;
        const reach = -7 + 31 * ease;
        el.style.transform = `translate(${(ux * reach).toFixed(1)}px, ${(uy * reach).toFixed(1)}px) scale(${(1.04 + 0.08 * ease).toFixed(3)})`;
      });
      // 撞击瞬间同步触发目标受击与伤害飘字
      triggerImpact();
      // 3. 弹性回位
      await animatePlaybackRaf(165, token, t => {
        const ease = 1 - Math.pow(1 - t, 2.4);
        const reach = 24 * (1 - ease);
        el.style.transform = `translate(${(ux * reach).toFixed(1)}px, ${(uy * reach).toFixed(1)}px) scale(${(1.12 - 0.12 * ease).toFixed(3)})`;
      });
      return;
    }

    if (cue.kind === 'cast') {
      showCastRing(cue.actorId, cue.aura);
      await animatePlaybackRaf(170, token, t => {
        const ease = Math.sin(t * Math.PI * 0.5);
        el.style.transform = `translateY(${(-3 * ease).toFixed(1)}px) scale(${(1 + 0.13 * ease).toFixed(3)})`;
      });
      triggerImpact();
      await animatePlaybackRaf(160, token, t => {
        const ease = 1 - t;
        el.style.transform = `translateY(${(-3 * ease).toFixed(1)}px) scale(${(1 + 0.13 * ease).toFixed(3)})`;
      });
      clearMoveTrail();
      return;
    }

    // 自身强化 / 治疗 / 疾跑
    showCastRing(cue.actorId, cue.aura);
    await animatePlaybackRaf(140, token, t => {
      const ease = Math.sin(t * Math.PI * 0.5);
      el.style.transform = `translateY(${(-5 * ease).toFixed(1)}px) scale(${(1 + 0.1 * ease).toFixed(3)})`;
    });
    triggerImpact();
    await animatePlaybackRaf(150, token, t => {
      const ease = 1 - t;
      el.style.transform = `translateY(${(-5 * ease).toFixed(1)}px) scale(${(1 + 0.1 * ease).toFixed(3)})`;
    });
    clearMoveTrail();
  } finally {
    el.classList.remove('manual-anim', 'cast-glow', 'cast-arcane', 'cast-heal');
    el.style.transform = '';
    animatingUnitIds.delete(cue.actorId);
    renderTokens();
  }
}

function playOperationFeedback(op) {
  for (const delta of op.resourceDeltas ?? []) {
    if (delta.resource === 'HP') {
      if (delta.delta < 0) {
        spawnFloatAt(delta.unitId, String(delta.delta), 'dmg');
        const el = $(`#tokens .token[data-unit-id="${CSS.escape(delta.unitId)}"]`);
        if (el) {
          el.classList.remove('hit');
          void el.offsetWidth;
          el.classList.add('hit');
        }
      } else if (delta.delta > 0) {
        spawnFloatAt(delta.unitId, `+${delta.delta}`, 'heal');
      }
    } else if (delta.resource === 'MP' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} MP`, 'mp');
    } else if (delta.resource === 'SP' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} SP`, 'sp');
    } else if (delta.resource === 'SHIELD' && delta.delta !== 0) {
      spawnFloatAt(delta.unitId, `${delta.delta > 0 ? '+' : ''}${delta.delta} 盾`, 'shield');
    }
  }
  for (const buff of op.buffChanges ?? []) {
    if (buff.kind === 'add') {
      spawnFloatAt(buff.unitId, `+${buff.name}`, 'info');
    }
  }
  if (op.narration?.tone === 'miss' && op.actorId) {
    spawnFloatAt(op.actorId, '未命中', 'miss');
  }
}

function operationHasVisualBeat(op) {
  const deltas = op.resourceDeltas ?? [];
  return (op.movements?.length ?? 0) > 0
    || deltas.some(d => ['HP', 'MP', 'SP', 'SHIELD'].includes(d.resource))
    || (op.buffChanges?.length ?? 0) > 0
    || Boolean(op.narration);
}

function operationRestMs(op) {
  if (!operationHasVisualBeat(op)) return 0;
  const deltas = op.resourceDeltas ?? [];
  const hasDeath = op.narration?.tone === 'death'
    || deltas.some(d => d.resource === 'HP' && d.before > 0 && d.current <= 0);
  if (hasDeath) return 800;
  const hasHeavyOutcome = deltas.some(d => d.resource === 'HP' && d.delta !== 0)
    || (op.buffChanges?.some(b => b.kind === 'add') ?? false)
    || op.narration?.tone === 'miss';
  if (hasHeavyOutcome) return 650;
  return 400;
}

async function drainPlaybackQueue() {
  if (ui.playing) return;
  ui.playing = true;
  startAiClock();
  const token = playbackToken;
  let lastVisualActorId = null;
  let lastRestMs = 0;
  try {
    while (playbackQueue.length > 0) {
      const op = playbackQueue.shift();
      const hasVisual = operationHasVisualBeat(op);
      const item = ui.ai.items.find(candidate => candidate.id === op.toolCallId);
      if (item) item.status = 'playing';

      // 切换行动者边界：先平滑移动镜头对准新行动者，并保证足够的换人呼吸停顿。
      if (hasVisual && op.actorId && lastVisualActorId && op.actorId !== lastVisualActorId) {
        const nextActor = findUnit(op.actorId);
        if (nextActor) lookAt(nextActor.position, true);
        const turnSwitchWaitMs = Math.max(420, 900 - lastRestMs);
        await sleepPlayback(turnSwitchWaitMs, token);
      }

      if (op.actorId) ui.ai.actorId = op.actorId;
      if (hasVisual) setCompactPillTitle(`执行 · ${op.name}`, 'exec', true);
      renderDock();

      for (const movement of op.movements ?? []) {
        await playMovement(movement, token);
      }
      await playActorActionAnimation(op, token, () => {
        if (op.snapshot) {
          applyBattle(op.snapshot);
          renderBattle();
        }
        playOperationFeedback(op);
      });
      if (item) item.status = 'done';
      renderAiPill();

      const restMs = operationRestMs(op);
      if (hasVisual && op.actorId) lastVisualActorId = op.actorId;
      lastRestMs = restMs;
      if (restMs > 0) {
        await sleepPlayback(restMs, token);
      }
    }
  } catch (reason) {
    if (reason !== 'skipped') console.error('战斗演出播放异常', reason);
  } finally {
    clearMoveTrail();
    animatingUnitIds.clear();
    ui.playing = false;
    if (pendingFinalBattle) {
      const finalBattle = pendingFinalBattle;
      pendingFinalBattle = null;
      applyBattle(finalBattle);
    }
    if (!ui.ai.active) {
      finishAiPillIfIdle();
    }
    renderBattle();
  }
}

function skipPlayback() {
  playbackToken += 1;
  const lastQueued = playbackQueue.at(-1);
  playbackQueue = [];
  if (!pendingFinalBattle && lastQueued?.snapshot) {
    pendingFinalBattle = lastQueued.snapshot;
  }
  for (const item of ui.ai.items) {
    if (item.status === 'playing') item.status = 'done';
  }
  clearMoveTrail();
  animatingUnitIds.clear();
  ui.playing = false;
  if (pendingFinalBattle) {
    const finalBattle = pendingFinalBattle;
    pendingFinalBattle = null;
    applyBattle(finalBattle);
  }
  if (!ui.ai.active) {
    finishAiPillIfIdle();
  }
  renderBattle();
}

/* ==================== 实时事件流接入（Web SSE / SillyTavern bridge） ==================== */
function handleStreamEvent(event) {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'activity_start') {
    clearPillDismissTimers();
    ui.ai.active = true;
    ui.ai.settled = false;
    ui.ai.lastError = '';
    ui.ai.scope = event.scope || 'battle';
    ui.ai.actorId = event.actorId ?? ui.battle?.currentUnitId ?? null;
    ui.ai.startedAt = performance.now();
    ui.ai.elapsedSec = 0;
    ui.ai.thinking = '';
    ui.ai.text = '';
    ui.ai.items = [];
    startAiClock();
    setCompactPillTitle(event.label || 'AI 思考中…', '', true);
    return;
  }
  if (event.type === 'thinking_delta') {
    if (!ui.ai.active) {
      clearPillDismissTimers();
      ui.ai.active = true;
      ui.ai.settled = false;
      ui.ai.startedAt = performance.now();
      startAiClock();
    }
    ui.ai.thinking += event.delta;
    if (ui.ai.items.length === 0) {
      setCompactPillTitle(event.scope === 'setup' ? 'AI 构建战场中…' : 'AI 思考中…', '');
    } else {
      renderAiPill();
    }
    return;
  }
  if (event.type === 'text_delta') {
    ui.ai.text += event.delta;
    setCompactPillTitle('撰写回复中…', 'text');
    return;
  }
  if (event.type === 'tool_plan' || event.type === 'tool_start') {
    if (!ui.ai.active) {
      clearPillDismissTimers();
      ui.ai.active = true;
      ui.ai.settled = false;
      ui.ai.startedAt = performance.now();
      startAiClock();
    }
    let item = ui.ai.items.find(candidate => candidate.id === event.toolCallId);
    if (!item) {
      item = { id: event.toolCallId, toolName: event.toolName, label: event.label, status: event.type === 'tool_plan' ? 'plan' : 'running' };
      ui.ai.items.push(item);
    } else {
      item.label = event.label;
      if (event.type === 'tool_start' && item.status === 'plan') item.status = 'running';
    }
    const kind = event.toolName === 'roll_dice' ? 'dice' : event.toolName === 'execute_operations' ? 'exec' : '';
    const opCount = ui.ai.items.filter(candidate => candidate.toolName === 'execute_operations').length;
    const shortTitle = event.toolName === 'roll_dice'
      ? '🎲 掷骰判定'
      : event.toolName === 'execute_operations'
        ? (event.type === 'tool_plan' ? `拟定 (${opCount}) · ${event.label}` : `执行 · ${event.label}`)
        : event.label;
    setCompactPillTitle(shortTitle, kind);
    return;
  }
  if (event.type === 'tool_end') {
    const item = ui.ai.items.find(candidate => candidate.id === event.toolCallId);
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
    return;
  }
  if (event.type === 'operation_committed') {
    if (ui.battle && event.battleId !== ui.battle.battleId) return;
    clearPillDismissTimers();
    ui.ai.settled = false;
    playbackQueue.push(event);
    void drainPlaybackQueue();
    return;
  }
  if (event.type === 'activity_end') {
    ui.ai.active = false;
    ui.ai.lastError = event.error || '';
    finishAiPillIfIdle();
    return;
  }
  if (event.type === 'battle_sync') {
    if (!event.battle) return;
    if (ui.playing || playbackQueue.length > 0) {
      pendingFinalBattle = event.battle;
    } else {
      applyBattle(event.battle);
      renderBattle();
    }
  }
}

function connectBattleStream() {
  if (typeof subscribeBattleStream === 'function') {
    subscribeBattleStream(handleStreamEvent);
    return;
  }
  if (typeof EventSource !== 'function') return;
  try {
    const source = new EventSource('/api/battle/stream');
    source.onmessage = message => {
      try {
        handleStreamEvent(JSON.parse(message.data));
      } catch {
        // 忽略格式异常帧。
      }
    };
  } catch {
    // 浏览器不支持或离线环境下静默退回普通轮询。
  }
}

function renderBattleStatus() {
  const panel = $('#battle-status');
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
  if (refresh) refresh.onclick = () => requestBattle();
  if (resume) resume.onclick = () => sendAction({ kind: 'continue' });
}

function renderBattle() {
  renderHeightMap();
  renderTokens();
  renderInitiative();
  renderParty();
  renderDock();
  renderOverlay();
  renderHeightLabels();
  renderMapTools();
  renderLog();
  renderAiPill();
  renderBattleStatus();
  renderSettleModal();
}

addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    const introLayer = $('#battle-intro');
    if (introLayer && !introLayer.hidden) stopBattleTitleIntro();
    else if (ui.settleOpen) closeSettleModal();
    else if (ui.selectedAction) clearSelectedAction();
    else if (ui.dockInspectId) exitDockInspect();
    return;
  }
  if (event.target.closest?.('button, input, textarea, [contenteditable]')) return;
  if (!ui.battle) return;
  if (event.code === 'Space' && !ui.dockInspectId) {
    event.preventDefault();
    endTurn();
  } else if ((event.key === 'h' || event.key === 'H') && !event.ctrlKey && !event.metaKey && !event.altKey) {
    toggleHeightMap();
  } else if (event.key === '[' || event.key === ']') {
    flipPage(event.key === ']' ? 1 : -1);
  } else if (/^[1-9]$/.test(event.key) && !ui.dockInspectId && (ui.tab === 'skills' || ui.tab === 'items' || ui.tab === 'equipments') && canAct()) {
    const slot = $('#dock .grid').children[Number(event.key) - 1];
    if (slot?.dataset.actionKind && slot?.dataset.actionId) {
      selectAction(slot.dataset.actionKind, slot.dataset.actionId);
    }
  }
});

ui.cam.scale = coverScale();
lookAt({ x: 7.5, y: 13.2 }, false);
loadPortraits().then(() => {
  connectBattleStream();
  return requestBattle();
});
