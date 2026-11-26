'use strict';

const CELL_WIDTH = 60;
const PAGE_SIZE = 18;
const TABS = [
  ['skills', '技能'], ['items', '物品'], ['equipments', '装备'], ['buffs', '状态'],
];
const DEFAULT_ICONS = { skills: 'spark', items: 'potion', equipments: 'armor', buffs: 'bolt' };
const STATS = [
  ['strength', '力量'], ['dexterity', '敏捷'], ['constitution', '体质'],
  ['intelligence', '智力'], ['wisdom', '感知'], ['charisma', '魅力'],
  ['armorClass', '护甲'], ['speedCells', '速度'],
];
const CROP = {
  square: { fx: .84, fy: .84, ox: .08, oy: .07 },
  medal: { fx: .74, fy: .74, ox: .13, oy: .07 },
  face: { fx: .6, fy: .6, ox: .2, oy: .12 },
  chip: { fx: .6, fy: .75, ox: .2, oy: .07 },
};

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
const backdrop = $('#backdrop');
const overlay = $('#overlay');
const ui = {
  battle: null,
  loading: true,
  error: '',
  tab: 'skills',
  page: 0,
  pages: 1,
  selectedSkillId: null,
  hoveredCell: null,
  inspectedUnitId: null,
  logOpen: false,
  cam: { x: 0, y: 0, scale: 1 },
};
let busyRefresh;
let drag;
let mapWidth = 1080;
let mapHeight = 1620;
let cellHeight = 60;

const findUnit = id => ui.battle?.units.find(unit => unit.id === id);
const currentUnit = () => findUnit(ui.battle?.currentUnitId);
const isPlayer = unit => ui.battle.playerUnitIds.includes(unit.id);
const canAct = () => !ui.loading && !ui.battle?.busy && ui.battle?.needsPlayerInput;
const unitAt = ({ x, y }) => ui.battle?.units.find(unit =>
  alive(unit) && unit.position.x === x && unit.position.y === y);
const inMap = ({ x, y }) => ui.battle && x >= 0 && y >= 0 &&
  x < ui.battle.width && y < ui.battle.height;

function portraitStyle(key, crop = CROP.square) {
  const file = own(PORTRAIT_FILES, key);
  const cell = own(PORTRAIT_CELLS, key) ?? (file ? PORTRAIT_CELLS.warrior : undefined);
  if (cell === undefined) return '';
  const col = cell % 4;
  const row = Math.floor(cell / 4);
  const size = `${400 / crop.fx}% ${200 / crop.fy}%`;
  const position = `${(col + crop.ox) / (4 - crop.fx) * 100}% ${(row + crop.oy) / (2 - crop.fy) * 100}%`;
  if (file) {
    return `background-image:url('assets/portraits/${html(encodeURIComponent(file))}'),url(Character.png);background-size:cover,${size};background-position:center,${position}`;
  }
  return `background-image:url(Character.png);background-size:${size};background-position:${position}`;
}

function portrait(unit, crop = CROP.square) {
  const style = portraitStyle(unit.portraitKey, crop);
  return `<div class="por" data-portrait-key="${html(unit.portraitKey)}" style="${style}">${style ? '' : icon('helm')}</div>`;
}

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
    }
    if (drag.moved) {
      ui.cam.x = drag.camX + dx;
      ui.cam.y = drag.camY + dy;
      applyCam();
      return;
    }
  }
  const cell = view.contains(event.target) ? screenToCell(event) : null;
  const hovered = cell && inMap(cell) ? cell : null;
  if (hovered?.x === ui.hoveredCell?.x && hovered?.y === ui.hoveredCell?.y) return;
  ui.hoveredCell = hovered;
  renderOverlay();
  renderInspector();
});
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
}, { passive: false });
view.addEventListener('contextmenu', event => {
  event.preventDefault();
  selectSkill(null);
});
addEventListener('resize', () => {
  ui.cam.scale = clamp(ui.cam.scale, minScale(), maxScale());
  applyCam();
});

function clickCell(cell) {
  if (!inMap(cell)) return;
  const unit = unitAt(cell);
  if (canAct() && ui.selectedSkillId) {
    if (unit) sendAction({ kind: 'skill', skillId: ui.selectedSkillId, targetUnitId: unit.id });
    return;
  }
  if (unit) {
    lookAt(unit.position);
  } else if (canAct() && resource(currentUnit(), 'MOVE').current > 0) {
    sendAction({ kind: 'move', ...cell });
  }
}

function selectSkill(skillId) {
  if (skillId && !canAct()) return;
  ui.selectedSkillId = ui.selectedSkillId === skillId ? null : skillId;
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
    world.dataset.width = battle.width;
    world.dataset.height = battle.height;
    $('#tokens').replaceChildren();
    ui.cam.scale = coverScale();
  }
  if (isNewBattle || changedTurn) {
    ui.page = 0;
    ui.selectedSkillId = null;
    ui.hoveredCell = null;
    ui.inspectedUnitId = null;
    const unit = currentUnit() ?? battle?.units[0];
    if (unit) lookAt(unit.position, !isNewBattle);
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
    if (Object.hasOwn(result, 'battle')) applyBattle(result.battle);
    if (!response.ok) ui.error = result.error ?? '请求失败';
  } catch {
    ui.error = '无法连接战斗服务。请刷新状态后继续。';
  } finally {
    ui.loading = false;
    renderBattle();
    if (ui.battle?.busy && !ui.error) busyRefresh = setTimeout(requestBattle, 1200);
  }
}

function startBattle() {
  if (!ui.loading && !ui.battle?.busy) requestBattle('/api/battle', { method: 'POST' });
}

function sendAction(action) {
  if (ui.loading || ui.battle?.busy || !ui.battle) return;
  const { battleId, revision } = ui.battle;
  ui.selectedSkillId = null;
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
    if (!token) {
      token = document.createElement('div');
      token.dataset.unitId = unit.id;
      token.innerHTML = `<div class="halo"></div><div class="face">${portrait(unit, CROP.face)}</div>
        <div class="hpb"><i></i></div><div class="sts"></div>`;
      container.appendChild(token);
    }
    existing.delete(unit.id);
    const { x, y } = unit.position;
    token.dataset.x = x;
    token.dataset.y = y;
    token.className = `token ${isPlayer(unit) ? 'ally' : 'foe'}${unit === currentUnit() ? ' now' : ''}${alive(unit) ? '' : ' dead'}`;
    token.style.left = `${(x + .5) * CELL_WIDTH}px`;
    token.style.top = `${(y + .5) * cellHeight}px`;
    token.querySelector('.hpb i').style.setProperty('--v', fraction(resource(unit, 'HP')));
    token.querySelector('.sts').innerHTML = buffIcons(unit, 4);
  }
  for (const token of existing.values()) token.remove();
}

function renderOverlay() {
  const cell = ui.hoveredCell;
  const unit = cell && unitAt(cell);
  const selecting = Boolean(ui.selectedSkillId);
  const canChoose = cell && canAct() &&
    (selecting ? unit : !unit && resource(currentUnit(), 'MOVE').current > 0);
  const selection = canChoose
    ? `<rect class="dest" x="${cell.x * CELL_WIDTH + 5}" y="${cell.y * cellHeight + 5}" width="${CELL_WIDTH - 10}" height="${cellHeight - 10}" rx="8"/>`
    : '';
  overlay.innerHTML = selection;

  for (const token of $('#tokens').children) {
    const target = findUnit(token.dataset.unitId);
    const selectable = selecting && canAct() && alive(target);
    token.classList.toggle('tgt', selectable && !isPlayer(target));
    token.classList.toggle('ally-tgt', selectable && isPlayer(target));
    token.classList.toggle('hot', target === unit);
  }
}

function bar(kind, hp) {
  return `<div class="bar ${kind}"><i style="--v:${fraction(hp)}"></i></div>`;
}

function bindUnitControls(container) {
  for (const element of container.querySelectorAll('[data-inspect]')) {
    const unit = findUnit(element.dataset.inspect);
    element.onclick = () => lookAt(unit.position);
    element.onmouseenter = element.onfocus = () => {
      ui.inspectedUnitId = unit.id;
      renderInspector();
    };
    element.onmouseleave = element.onblur = () => {
      ui.inspectedUnitId = null;
      renderInspector();
    };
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
  const chips = arranged.map(unit => `<button type="button" class="chip ${isPlayer(unit) ? 'ally' : 'foe'}${unit === now ? ' now' : ''}"
    data-inspect="${html(unit.id)}" title="${html(unit.name)}" aria-label="${html(unit.name)}">${portrait(unit, CROP.chip)}${bar('', resource(unit, 'HP'))}</button>`);
  const label = canAct() ? '你的回合' : '战斗阶段';
  element.innerHTML = `<div class="ribbon glass"><div class="round"><span>第</span><b>${battle.round}</b><span>轮</span></div>
      ${chips.join('')}</div>
    <div class="turn-cap">${html(now?.name ?? battle.title)}${now ? `<small>${label}</small>` : ''}</div>`;
  bindUnitControls(element);
}

function renderParty() {
  const element = $('#party');
  element.innerHTML = (ui.battle?.units ?? []).filter(isPlayer).map(unit => {
    const hp = resource(unit, 'HP');
    const mp = resource(unit, 'MP');
    return `<button type="button" class="pm glass${unit === currentUnit() ? ' now' : ''}${alive(unit) ? '' : ' down'}"
      data-inspect="${html(unit.id)}">${portrait(unit)}<div class="body">
        <div class="row1"><span class="nm">${html(unit.name)}</span><span class="hpn"><b>${hp.current}</b>/${hp.max}</span></div>
        <div class="bars">${bar('hp', hp)}${mp.max ? bar('mp', mp) : ''}</div>
        <div class="sts">${buffIcons(unit, 7)}</div>
      </div></button>`;
  }).join('');
  bindUnitControls(element);
}

function renderInspector() {
  const element = $('#inspector');
  const unit = findUnit(ui.inspectedUnitId) ?? (ui.hoveredCell && unitAt(ui.hoveredCell));
  element.classList.toggle('on', Boolean(unit));
  if (!unit) return;
  const hp = resource(unit, 'HP');
  const buffs = unit.buffs.map(buff => `<span>${icon(buff.iconKey, DEFAULT_ICONS.buffs)} ${html(buff.name)}
    ${buff.remainingRounds ?? ''}</span>`).join('');
  const height = ui.battle.heights[unit.position.y]?.[unit.position.x] ?? 0;
  element.innerHTML = `<div class="ins-h ${isPlayer(unit) ? 'ally' : 'foe'}">${portrait(unit)}
      <div><div class="nm">${html(unit.name)}</div><div class="sub">(${unit.position.x}, ${unit.position.y}) · 高度 ${height}</div></div></div>
    <div class="ins-hp">${bar('', hp)}<span><b>${hp.current}</b>/${hp.max}</span></div>
    <div class="ins-meta"><span>${icon('shield')} 护甲 ${unit.stats.armorClass}</span>
      <span>${icon('feet')} 速度 ${unit.stats.speedCells} 格</span>${buffs}</div>`;
}

function resourceArc(radius, width, value, color) {
  const circumference = 2 * Math.PI * radius;
  const limit = circumference * .75;
  const geometry = `cx="80" cy="80" r="${radius}" stroke-width="${width}" transform="rotate(135 80 80)"`;
  return `<circle class="trk" ${geometry} stroke-dasharray="${limit} ${circumference}"/>
    <circle class="arc" ${geometry} stroke="${color}" stroke-linecap="round" stroke-dasharray="${limit * value} ${circumference}"/>`;
}

function renderMedal(unit) {
  const hp = resource(unit, 'HP');
  const mp = resource(unit, 'MP');
  return `<div class="medal"><svg viewBox="0 0 160 160" aria-hidden="true">
    ${resourceArc(60, 5, fraction(hp), 'var(--hp)')}
    ${mp.max > 0 ? resourceArc(67, 3, fraction(mp), 'var(--mp)') : ''}
    </svg>${portrait(unit, CROP.medal)}</div>`;
}

function renderResources(unit) {
  const hp = resource(unit, 'HP');
  const mp = resource(unit, 'MP');
  const action = resource(unit, 'ACTION');
  const move = resource(unit, 'MOVE');
  const meter = (kind, value) => `<div class="${kind.toLowerCase()}" data-resource="${kind}"><small>${kind}</small><b>${value.current}</b><span>/ ${value.max}</span></div>`;
  return `<div class="info"><div class="nm">${html(unit.name)}</div>
    <div class="res">${meter('HP', hp)}${mp.max > 0 ? meter('MP', mp) : ''}</div>
    <div class="eco"><div class="e"><span>动作</span><b data-resource="ACTION">${action.current}</b></div>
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

function slotHTML(entry, index) {
  if (!entry) return '<div class="slot empty"></div>';
  if (entry.stat) return `<div class="slot stat"><small>${entry.stat}</small><b>${entry.value}</b></div>`;
  const isSkill = ui.tab === 'skills';
  const duration = entry.remainingRounds === null ? '—' : entry.remainingRounds;
  const badge = entry.count ?? duration;
  const iconKey = own(ICONS, entry.iconKey) ? entry.iconKey : DEFAULT_ICONS[ui.tab];
  const selected = isSkill && entry.id === ui.selectedSkillId;
  const classes = `slot${ui.tab === 'buffs' ? ' st' : ''}${selected ? ' sel' : ''}`;
  const content = `${icon(iconKey)}<span class="nm">${html(entry.name)}</span>
    ${badge !== undefined ? `<span class="cnt">${badge}</span>` : ''}`;
  const attrs = `class="${classes}" data-slot="${index}" data-icon-key="${html(iconKey)}"`;
  if (isSkill) {
    return `<button type="button" ${attrs} data-skill-id="${html(entry.id)}"
      aria-label="${html(entry.name)}" aria-pressed="${selected}" aria-disabled="${!canAct()}">${content}</button>`;
  }
  return `<div ${attrs} tabindex="0" aria-label="${html(entry.name)}">${content}</div>`;
}

function slotTip(entry) {
  const detail = [
    entry.type, entry.target, entry.range, entry.cost, entry.slot,
    entry.isEquipped === undefined ? undefined : entry.isEquipped ? '已穿戴' : '未穿戴',
    entry.count === undefined ? undefined : `持有 ${entry.count}`,
    entry.remainingRounds === undefined ? undefined
      : entry.remainingRounds === null ? '持续时间依效果决定' : `剩余 ${entry.remainingRounds} 回合`,
  ].filter(Boolean);
  const rules = [...Object.values(entry.effect ?? {}), ...Object.values(entry.specialRules ?? {})];
  return `<div class="tt-h"><b>${html(entry.name)}</b></div>
    <div class="tt-m">${html(detail.join(' · '))}</div><div class="tt-d">${html(entry.description)}</div>
    ${rules.map(rule => `<p class="tt-d">${html(rule)}</p>`).join('')}`;
}

const tip = $('#tip');
function showTip(element, entry) {
  tip.innerHTML = slotTip(entry);
  const bounds = element.getBoundingClientRect();
  tip.classList.add('on');
  tip.style.left = `${clamp(bounds.left + (bounds.width - tip.offsetWidth) / 2, 8, innerWidth - tip.offsetWidth - 8)}px`;
  tip.style.top = `${Math.max(8, bounds.top - tip.offsetHeight - 10)}px`;
}
function hideTip() { tip.classList.remove('on'); }

function selectTab(tab) {
  ui.tab = tab;
  ui.page = 0;
  selectSkill(null);
}

function flipPage(direction) {
  const page = clamp(ui.page + direction, 0, ui.pages - 1);
  if (page === ui.page) return;
  ui.page = page;
  hideTip();
  renderDock();
}

function renderDock() {
  const dock = $('#dock');
  const now = currentUnit();
  const players = ui.battle?.units.filter(isPlayer) ?? [];
  const unit = now && isPlayer(now) ? now : players.find(alive) ?? players[0];
  if (!unit) {
    dock.replaceChildren();
    return;
  }
  const slots = deckSlots(unit);
  const tabs = TABS.map(([key, label]) => `<button type="button" class="tab${ui.tab === key ? ' on' : ''}" data-tab="${key}"
    aria-pressed="${ui.tab === key}">${label}<sup>${unit[key].length}</sup></button>`).join('');
  const selectedSkill = unit.skills.find(skill => skill.id === ui.selectedSkillId);
  const pager = ui.pages > 1 ? `<span class="pager">
    <button type="button" data-page="-1" class="pg-btn" aria-label="上一页"${ui.page === 0 ? ' disabled' : ''}>${icon('chevL')}</button>
    <span>${ui.page + 1}/${ui.pages}</span>
    <button type="button" data-page="1" class="pg-btn" aria-label="下一页"${ui.page === ui.pages - 1 ? ' disabled' : ''}>${icon('chevR')}</button></span>` : '';
  dock.innerHTML = `<div class="capsule glass">${renderMedal(unit)}${renderResources(unit)}<div class="sep"></div>
    <div class="deck"><div class="tabs">${tabs}<div class="hint">${selectedSkill ? `<span>选择目标 · <b>${html(selectedSkill.name)}</b></span>` : ''}</div>${pager}</div>
      <div class="grid">${slots.map(slotHTML).join('')}</div></div>
    <div class="endwrap"><button type="button" class="endbtn${canAct() ? '' : ' wait'}" data-end-turn${canAct() ? '' : ' disabled'}>
      ${icon('hourglass')}<span>结束回合</span><kbd>SPACE</kbd></button></div></div>`;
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
    slot.onmouseenter = slot.onfocus = () => showTip(slot, entry);
    slot.onmouseleave = slot.onblur = hideTip;
    if (ui.tab === 'skills') slot.onclick = () => selectSkill(entry.id);
  }
  dock.querySelector('[data-end-turn]').onclick = endTurn;
}

function endTurn() {
  if (canAct()) sendAction({ kind: 'endTurn' });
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
  const rows = entries.map(entry => `<div class="le"><i class="who mark">${icon('spark')}</i><span class="tx">${html(entry)}</span></div>`).join('');
  log.className = `glass${ui.logOpen ? ' open' : ''}`;
  log.innerHTML = `<button type="button" class="log-h" aria-expanded="${ui.logOpen}">
    <span class="ttl">${icon('scroll')}战斗记录</span><small>${battle.narrations.length} 条</small>${icon('chevR')}</button><div class="log-b">${rows}</div>`;
  const body = log.querySelector('.log-b');
  body.scrollTop = body.scrollHeight;
  log.querySelector('.log-h').onclick = () => {
    ui.logOpen = !ui.logOpen;
    renderLog();
  };
}

function renderBattleStatus() {
  const panel = $('#battle-status');
  const { battle } = ui;
  const error = ui.error || battle?.error;
  const waiting = ui.loading || battle?.busy;
  const finished = battle?.phase === 'finished';
  const paused = battle && !battle.needsPlayerInput && !finished && !waiting;
  panel.classList.toggle('center', !battle || finished);
  panel.hidden = Boolean(battle && !error && !waiting && !finished && !paused);
  if (panel.hidden) return;
  const title = !battle ? '哥布林伏击' : finished ? '战斗结束' : '';
  const message = error || (waiting ? (battle ? '正在结算…' : '正在读取战斗…')
    : finished ? battle.endReason : paused ? '战斗已暂停。' : '');
  const button = waiting ? '' : ui.error
    ? '<button type="button" data-refresh-battle>刷新状态</button>'
    : !battle || finished
      ? '<button type="button" data-start-battle>开始战斗</button>'
      : paused ? '<button type="button" data-continue-battle>继续结算</button>' : '';
  panel.innerHTML = `${title ? `<h1>${title}</h1>` : ''}<p role="status">${html(message)}</p>${button}`;
  const start = panel.querySelector('[data-start-battle]');
  const refresh = panel.querySelector('[data-refresh-battle]');
  const resume = panel.querySelector('[data-continue-battle]');
  if (start) start.onclick = startBattle;
  if (refresh) refresh.onclick = () => requestBattle();
  if (resume) resume.onclick = () => sendAction({ kind: 'continue' });
}

function renderBattle() {
  renderTokens();
  renderInitiative();
  renderParty();
  renderDock();
  renderOverlay();
  renderInspector();
  renderLog();
  renderBattleStatus();
}

addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    selectSkill(null);
    return;
  }
  if (event.target.closest?.('button, input, textarea, [contenteditable]')) return;
  if (!ui.battle) return;
  if (event.code === 'Space') {
    event.preventDefault();
    endTurn();
  } else if (event.key === '[' || event.key === ']') {
    flipPage(event.key === ']' ? 1 : -1);
  } else if (/^[1-9]$/.test(event.key) && ui.tab === 'skills' && canAct()) {
    const slot = $('#dock .grid').children[Number(event.key) - 1];
    if (slot.dataset.skillId) selectSkill(slot.dataset.skillId);
  }
});

ui.cam.scale = coverScale();
lookAt({ x: 7.5, y: 13.2 }, false);
requestBattle();
