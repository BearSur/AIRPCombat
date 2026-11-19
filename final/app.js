'use strict';

const CELL = 60, COLS = 18, ROWS = 27, MPC = 1.5;
const PAGE = 18;   // 每页 9×2 槽位
const MAP_W = COLS * CELL, MAP_H = ROWS * CELL;

const $ = s => document.querySelector(s);
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const wait = ms => new Promise(r => setTimeout(r, ms));
const m = cells => `${+(cells * MPC).toFixed(1)}m`;

const ic = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24">${I[n] || ''}</svg>`;
const sh = (a, cls = '') => `<i class="sh ${AT[a].c} ${cls}"></i>`;

/* 头像裁切：在 4×2 拼图中截取单元格内 (ox, oy) 起、宽高为 (fx, fy) 的窗口，保持原始比例 */
const CROP = {
  square: { fx: .84, fy: .84, ox: .08, oy: .07 },
  medal:  { fx: .74, fy: .74, ox: .13, oy: .07 },
  face:   { fx: .6,  fy: .6,  ox: .2,  oy: .12 },
  chip:   { fx: .6,  fy: .75, ox: .2,  oy: .07 },
};
function por(i, c = CROP.square) {
  const col = i % 4, row = i / 4 | 0;
  return `background-image:url(Character.png);background-size:${400 / c.fx}% ${200 / c.fy}%;` +
    `background-position:${(col + c.ox) / (4 - c.fx) * 100}% ${(row + c.oy) / (2 - c.fy) * 100}%`;
}

/* ============ 状态 ============ */
const units = UNITS.map(u => ({
  ...u,
  hp: u.hp[0], hpMax: u.hp[1],
  mp: u.mp ? u.mp[0] : 0, mpMax: u.mp ? u.mp[1] : 0,
  sp: u.sp ? u.sp[0] : 0, spMax: u.sp ? u.sp[1] : 0,
  status: u.status.map(([id, t]) => ({ id, t })),
  items: (u.items || []).map(([id, n]) => ({ id, n })),
  act: { action: 1, bonus: 1, reaction: 1 },
  moveLeft: u.speed,
  cd: {},
}));
const U = id => units.find(u => u.id === id);
const S = {
  order: [...INITIATIVE], turn: 0, round: 2,
  tab: 'skills', page: {}, pages: 1, visible: [], pending: null, slotHover: null, hover: null,
  busy: false, over: false, log: [],
  cam: { x: 0, y: 0, s: 1 },
};
const cur = () => S.turnDead || U(S.order[S.turn % S.order.length]);
const alive = u => u.hp > 0;
const has = (u, st) => u.status.some(s => s.id === st);
const unitAt = (x, y) => units.find(u => alive(u) && u.x === x && u.y === y);
const inMap = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const isPlayerTurn = () => !S.busy && !S.over && cur().side === 'ally';

/* ============ 镜头 ============ */
const view = $('#view'), world = $('#world');
/* 默认铺满屏幕；可缩小到整张地图完整可见并留出边距，四周由模糊底图填充 */
function coverScale() { return Math.max(innerWidth / MAP_W, innerHeight / MAP_H); }
function minScale() { return Math.min(innerWidth / MAP_W, innerHeight / MAP_H) * .88; }
function maxScale() { return coverScale() * 2.2; }
function clampAxis(v, viewLen, mapLen) {
  return mapLen <= viewLen ? (viewLen - mapLen) / 2 : clamp(v, viewLen - mapLen, 0);
}
function applyCam() {
  const c = S.cam, s = c.s;
  c.x = clampAxis(c.x, innerWidth, MAP_W * s);
  c.y = clampAxis(c.y, innerHeight, MAP_H * s);
  world.style.transform = `translate(${c.x}px, ${c.y}px) scale(${s})`;
}
function lookAt(cx, cy, glide = true) {
  const s = S.cam.s;
  S.cam.x = innerWidth / 2 - (cx + .5) * CELL * s;
  S.cam.y = innerHeight * .46 - (cy + .5) * CELL * s;
  world.classList.toggle('glide', glide);
  applyCam();
  if (glide) setTimeout(() => world.classList.remove('glide'), 600);
}
function ensureVisible(u) {
  const s = S.cam.s, px = S.cam.x + (u.x + .5) * CELL * s, py = S.cam.y + (u.y + .5) * CELL * s;
  if (px < 260 || px > innerWidth - 80 || py < 130 || py > innerHeight - 200) lookAt(u.x, u.y);
}
function screenToCell(ev) {
  const s = S.cam.s;
  return { x: Math.floor((ev.clientX - S.cam.x) / s / CELL), y: Math.floor((ev.clientY - S.cam.y) / s / CELL) };
}

let drag = null;
view.addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, cx: S.cam.x, cy: S.cam.y, moved: false };
});
addEventListener('mousemove', e => {
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; view.classList.add('drag'); }
    if (drag.moved) { S.cam.x = drag.cx + dx; S.cam.y = drag.cy + dy; applyCam(); return; }
  }
  if (!view.contains(e.target)) { if (S.hover) { S.hover = null; renderOverlay(); renderInspector(); } return; }
  const c = screenToCell(e);
  if (!S.hover || S.hover.x !== c.x || S.hover.y !== c.y) { S.hover = inMap(c.x, c.y) ? c : null; renderOverlay(); renderInspector(); }
});
addEventListener('mouseup', e => {
  if (!drag) return;
  const d = drag; drag = null; view.classList.remove('drag');
  if (!d.moved && view.contains(e.target)) clickCell(screenToCell(e));
});
view.addEventListener('wheel', e => {
  e.preventDefault();
  const c = S.cam;
  const ns = clamp(c.s * Math.exp(-e.deltaY * .0015), minScale(), maxScale());
  const wx = (e.clientX - c.x) / c.s, wy = (e.clientY - c.y) / c.s;
  c.s = ns; c.x = e.clientX - wx * ns; c.y = e.clientY - wy * ns;
  applyCam();
}, { passive: false });
view.addEventListener('contextmenu', e => { e.preventDefault(); cancelPending(); });
addEventListener('resize', () => { S.cam.s = clamp(S.cam.s, minScale(), maxScale()); applyCam(); });

/* ============ 规则 ============ */
function reachable(u) {
  const set = new Set();
  if (has(u, 'rooted')) return set;
  for (let y = u.y - u.moveLeft; y <= u.y + u.moveLeft; y++)
    for (let x = u.x - u.moveLeft; x <= u.x + u.moveLeft; x++)
      if (inMap(x, y) && !(x === u.x && y === u.y) && !unitAt(x, y)) set.add(`${x},${y}`);
  return set;
}
function cellsWithin(c, r, filter = () => true) {
  const set = new Set();
  for (let y = c.y - r; y <= c.y + r; y++)
    for (let x = c.x - r; x <= c.x + r; x++)
      if (inMap(x, y) && filter(x, y)) set.add(`${x},${y}`);
  return set;
}
function hitChance(a, t, sk) {
  if (sk.sure) return 100;
  let h = 62 + (a.hit || 5) * 3 - (t.ac + (has(t, 'guard') ? 2 : 0) - 12) * 5;
  if (has(a, 'blessed')) h += 10;
  if (has(a, 'rally')) h += 10;
  if (has(a, 'hidden')) h += 20;
  if (has(t, 'marked')) h += 15;
  return clamp(Math.round(h), 5, 95);
}
function check(u, def, item) {
  if (def.kind === 'passive') return u.act.reaction ? '' : '本轮反应已用尽';
  if (def.kind === 'none') return '战斗中无法使用';
  if (item && item.n <= 0) return '数量不足';
  if (u.act[def.a] < 1) return `${AT[def.a].n}已用尽`;
  if (def.mp && u.mp < def.mp) return '魔力值不足';
  if (def.sp && u.sp < def.sp) return '精力值不足';
  if (u.cd[def.id] > 0) return `冷却中（${u.cd[def.id]} 回合）`;
  if ((def.kind === 'charge' || def.kind === 'teleport') && has(u, 'rooted')) return '被缠绕，无法移动';
  return '';
}
function addStatus(u, id, t) {
  const s = u.status.find(s => s.id === id);
  if (s) s.t = Math.max(s.t, t); else u.status.push({ id, t });
}
function damage(t, d, src) {
  t.hp = Math.max(0, t.hp - d);
  float(t, `-${d}`, 'dmg');
  bump(t);
  if (t.hp === 0) kill(t);
}
function heal(t, v, kind = 'hp') {
  const max = t[kind + 'Max'];
  const got = Math.min(v, max - t[kind]);
  t[kind] += got;
  float(t, `+${got}`, kind === 'hp' ? 'heal' : kind);
  return got;
}
function kill(t) {
  log(`<b>${t.name}</b> 倒下了`);
  const idx = S.order.indexOf(t.id);
  if (idx >= 0) {
    S.order.splice(idx, 1);
    if (idx < S.turn) S.turn--;
    else if (idx === S.turn) S.turnDead = t;   // 下一位已顺移到当前索引，endTurn 不再前进
  }
  if (!units.some(u => u.side === 'foe' && alive(u))) finish(true);
  else if (!units.some(u => u.side === 'ally' && alive(u))) finish(false);
}

/* ============ 玩家行动 ============ */
function slotDefs(u) {
  if (S.tab === 'skills') {
    const row = ids => ids.map(id => ({ def: { ...SK[id], id }, kind: 'skill' }));
    const own = row(u.skills);
    if (own.length < 9) while (own.length < 9) own.push(null);   // 职业技能不足一行时，通用动作另起一行
    return [...own, ...row(GENERAL)];
  }
  if (S.tab === 'items') return u.items.map(it => ({ def: { ...IT[it.id], id: it.id }, item: it, kind: 'item' }));
  return [];
}
function trigger(entry) {
  const u = cur();
  if (!isPlayerTurn()) return;
  const { def, item } = entry;
  if (check(u, def, item)) return;
  if (S.pending && S.pending.def.id === def.id) return cancelPending();
  const instant = ['self', 'buff', 'nova'].includes(def.kind);
  if (instant) return execute(u, entry, null);
  S.pending = entry;
  renderAll();
}
function cancelPending() {
  if (!S.pending) return;
  S.pending = null;
  renderAll();
}
function pay(u, entry) {
  const { def, item } = entry;
  u.act[def.a] = 0;
  if (def.mp) u.mp -= def.mp;
  if (def.sp) u.sp -= def.sp;
  if (def.cd) u.cd[def.id] = def.cd;
  if (item) item.n--;
  if (has(u, 'hidden') && ['attack', 'aoe', 'nova', 'charge'].includes(def.kind)) u.status = u.status.filter(s => s.id !== 'hidden');
}
function validTarget(u, def, c) {
  const t = unitAt(c.x, c.y);
  const d = cheb(u, c);
  switch (def.kind) {
    case 'attack': case 'debuff': case 'shove': case 'charge':
      return t && t.side === 'foe' && d <= def.range ? t : null;
    case 'heal':
      return t && t.side === 'ally' && d <= def.range ? t : null;
    case 'aoe':
      return d <= def.range ? c : null;
    case 'teleport':
      return !t && d <= def.range ? c : null;
  }
  return null;
}
function clickCell(c) {
  if (!inMap(c.x, c.y)) return;
  const u = cur();
  const t = unitAt(c.x, c.y);
  if (!isPlayerTurn()) return;
  if (S.pending) {
    const target = validTarget(u, S.pending.def, c);
    if (target) execute(u, S.pending, target);
    return;
  }
  if (t) { lookAt(t.x, t.y); return; }
  if (reachable(u).has(`${c.x},${c.y}`)) moveTo(u, c);
}
async function moveTo(u, c, free = false) {
  const d = cheb(u, c);
  S.busy = true;
  if (!free) u.moveLeft -= d;
  u.x = c.x; u.y = c.y;
  renderAll();
  await wait(380);
  S.busy = false;
  renderAll();
}

async function execute(u, entry, target) {
  const { def } = entry;
  S.pending = null;
  pay(u, entry);
  const label = `<b>${u.name}</b> ${entry.kind === 'item' ? '使用' : '施展'}「${def.n}」`;
  S.busy = true;

  switch (def.kind) {
    case 'attack': case 'charge': {
      if (def.kind === 'charge') {
        const spot = [...cellsWithin(target, 1, (x, y) => !unitAt(x, y) || (x === u.x && y === u.y))]
          .map(k => k.split(',').map(Number)).sort((a, b) => cheb(u, { x: a[0], y: a[1] }) - cheb(u, { x: b[0], y: b[1] }))[0];
        if (spot) { u.x = spot[0]; u.y = spot[1]; renderAll(); await wait(380); }
      }
      strike(u, target, def, label);
      break;
    }
    case 'aoe': case 'nova': {
      const center = def.kind === 'nova' ? u : target;
      const area = cellsWithin(center, def.radius);
      const hits = units.filter(t => alive(t) && t.side === 'foe' && area.has(`${t.x},${t.y}`));
      log(`${label}，波及 ${hits.length} 名敌人`);
      hits.forEach(t => {
        const d = rnd(...def.dmg) + (has(t, 'marked') ? 3 : 0);
        damage(t, d);
        if (def.status && alive(t)) addStatus(t, def.status, def.st);
      });
      if (!hits.length) floatAt(center, '未波及', 'miss');
      break;
    }
    case 'heal': {
      const v = heal(target, rnd(...def.heal));
      log(`${label}，<b>${target.name}</b> 恢复 <span class="h">${v}</span>`);
      break;
    }
    case 'buff': {
      const hits = units.filter(t => alive(t) && t.side === 'ally' && cheb(u, t) <= def.radius);
      hits.forEach(t => { addStatus(t, def.status, def.st); float(t, ST[def.status].n, 'info'); });
      log(`${label}，${hits.length} 名盟友获得「${ST[def.status].n}」`);
      break;
    }
    case 'debuff': {
      addStatus(target, def.status, def.st);
      float(target, ST[def.status].n, 'info');
      log(`${label}，<b>${target.name}</b> 被施加「${ST[def.status].n}」`);
      break;
    }
    case 'self': {
      if (def.hp) log(`${label}，恢复 <span class="h">${heal(u, rnd(...def.hp))}</span> 生命`);
      else if (def.mp) log(`${label}，恢复 <span class="h">${heal(u, def.mp[0], 'mp')}</span> 魔力`);
      else if (def.sp) log(`${label}，恢复 <span class="h">${heal(u, def.sp[0], 'sp')}</span> 精力`);
      else if (def.cure) { u.status = u.status.filter(s => s.id !== def.cure); float(u, '解毒', 'info'); log(label); }
      else log(label);
      if (def.effect === 'dash') { u.moveLeft += u.speed; float(u, `+${m(u.speed)}`, 'info'); }
      if (def.status) addStatus(u, def.status, def.st);
      break;
    }
    case 'teleport': {
      u.x = target.x; u.y = target.y;
      log(label);
      break;
    }
    case 'shove': {
      const dx = Math.sign(target.x - u.x), dy = Math.sign(target.y - u.y);
      const nx = target.x + dx, ny = target.y + dy;
      if (Math.random() < .75 && inMap(nx, ny) && !unitAt(nx, ny)) {
        target.x = nx; target.y = ny;
        log(`${label}，<b>${target.name}</b> 被推开`);
      } else { floatAt(target, '推撞失败', 'miss'); log(`${label}，但对方站稳了`); }
      break;
    }
  }
  renderAll();
  await wait(300);
  S.busy = false;
  renderAll();
}
function strike(u, t, def, label) {
  const ch = hitChance(u, t, def);
  if (Math.random() * 100 < ch) {
    const d = rnd(...def.dmg) + (has(t, 'marked') ? 3 : 0);
    log(`${label}，命中 <b>${t.name}</b> <span class="d">${d}</span> ${def.el || ''}`);
    damage(t, d);
    if (def.status && alive(t)) { addStatus(t, def.status, def.st); }
  } else {
    floatAt(t, '未命中', 'miss');
    log(`${label}，未能命中 <b>${t.name}</b>`);
  }
}

/* ============ 回合流程 ============ */
function startTurn() {
  if (S.over) return;
  const u = cur();
  u.act = { action: 1, bonus: 1, reaction: 1 };
  u.moveLeft = has(u, 'chilled') ? Math.ceil(u.speed / 2) : u.speed;
  Object.keys(u.cd).forEach(k => { if (u.cd[k] > 0) u.cd[k]--; });

  const stunned = has(u, 'stun');
  if (has(u, 'burning')) { damage(u, 3); log(`<b>${u.name}</b> 受到燃烧伤害 <span class="d">3</span>`); }
  if (alive(u) && has(u, 'poisoned')) { damage(u, 2); log(`<b>${u.name}</b> 受到毒素伤害 <span class="d">2</span>`); }
  u.status.forEach(s => s.t--);
  u.status = u.status.filter(s => s.t > 0);

  S.pending = null;
  ensureVisible(u);
  renderAll();
  if (S.over) return;
  if (!alive(u)) { setTimeout(endTurn, 700); return; }
  if (stunned) {
    float(u, '眩晕', 'info');
    log(`<b>${u.name}</b> 处于眩晕，跳过回合`);
    S.busy = true;
    setTimeout(() => { S.busy = false; endTurn(); }, 1100);
    return;
  }
  if (u.side === 'foe') foeTurn(u);
}
function endTurn() {
  if (S.over || (S.busy && cur().side === 'ally')) return;
  S.pending = null;
  if (S.turnDead) S.turnDead = null; else S.turn++;
  if (S.turn >= S.order.length) {
    S.turn = 0; S.round++;
    log(`<span class="rd">— 第 ${S.round} 轮 —</span>`);
  }
  startTurn();
}

async function foeTurn(u) {
  S.busy = true;
  renderAll();
  await wait(650);
  const allies = units.filter(t => t.side === 'ally' && alive(t));
  const taunter = has(u, 'taunted') && allies.find(a => a.skills.includes('taunt'));
  let target = taunter || allies.sort((a, b) => cheb(u, a) - cheb(u, b) || a.hp - b.hp)[0];
  if (cheb(u, target) > 1 && !has(u, 'rooted')) {
    let best = null, bestScore = Infinity;
    reachable(u).forEach(k => {
      const [x, y] = k.split(',').map(Number);
      const score = Math.max(cheb({ x, y }, target) - 1, 0) * 100 + cheb(u, { x, y });
      if (score < bestScore) { bestScore = score; best = { x, y }; }
    });
    if (best) { u.moveLeft -= cheb(u, best); u.x = best.x; u.y = best.y; renderAll(); await wait(450); }
  }
  if (cheb(u, target) <= 1) {
    foeAttack(u, target);
    renderAll();
    await wait(900);
  } else {
    log(`<b>${u.name}</b> 逼近中`);
    renderAll();
    await wait(350);
  }
  S.busy = false;
  if (!S.over) endTurn();
}
function foeAttack(u, t) {
  const ch = clamp(70 - (t.ac + (has(t, 'guard') ? 2 : 0) - 14) * 5 + (has(u, 'hidden') ? 20 : 0), 10, 95);
  u.status = u.status.filter(s => s.id !== 'hidden');
  if (Math.random() * 100 >= ch) {
    floatAt(t, '未命中', 'miss');
    log(`<b>${u.name}</b> 攻击 <b>${t.name}</b>，未命中`);
  } else {
    let d = rnd(...u.dmg);
    const brom = U('brm');
    if (alive(brom) && brom.act.reaction && brom.mp >= SK.ward.mp && cheb(brom, t) <= 6) {
      brom.act.reaction = 0; brom.mp -= SK.ward.mp;
      d = Math.max(0, d - 4);
      log(`<span class="r">反应</span> <b>布罗姆</b>「庇护之盾」为 <b>${t.name}</b> 抵消 4 点`);
    }
    log(`<b>${u.name}</b> 攻击 <b>${t.name}</b>，造成 <span class="d">${d}</span>`);
    damage(t, d);
  }
  if (alive(t) && alive(u) && t.skills && t.skills.includes('riposte') && t.act.reaction) {
    t.act.reaction = 0;
    const d = rnd(5, 9);
    log(`<span class="r">反应</span> <b>${t.name}</b>「反击」<span class="d">${d}</span>`);
    setTimeout(() => { if (alive(u)) { damage(u, d); renderAll(); } }, 450);
  }
}
function finish(win) {
  S.over = true;
  S.busy = false;
  const b = $('#banner');
  b.innerHTML = win ? '<h1>胜 利</h1><p>敌人已被全部击败</p>' : '<h1>败 北</h1><p>队伍全员倒下</p>';
  b.classList.add('on');
}

/* ============ 反馈 ============ */
function float(u, text, cls) { floatAt(u, text, cls); }
function floatAt(c, text, cls) {
  const el = document.createElement('div');
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${(c.x + .5) * CELL + rnd(-6, 6)}px`;
  el.style.top = `${c.y * CELL}px`;
  $('#fx').appendChild(el);
  setTimeout(() => el.remove(), 1400);
}
function bump(u) {
  const el = document.querySelector(`.token[data-u="${u.id}"]`);
  if (!el) return;
  el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit');
}
/* 条目类型与行动者从文本标记推断：<b>名字</b> 为行动者，class="d/h/r/rd" 决定类型 */
let logSeq = 0;
function log(html) {
  const name = (/<b>(.+?)<\/b>/.exec(html) || [])[1];
  const type = html.includes('class="rd"') ? 'round'
    : html.includes('class="r"') ? 'react'
    : html.includes('倒下') ? 'death'
    : html.includes('class="d"') ? 'dmg'
    : html.includes('class="h"') ? 'heal'
    : /未命中|未能|站稳/.test(html) ? 'miss' : 'info';
  S.log.push({ id: ++logSeq, html, type, round: S.round, u: name && units.find(x => x.name === name) });
  if (S.log.length > 120) S.log.shift();
  renderLog();
}

/* ============ 渲染：地图 ============ */
function renderTokens() {
  const box = $('#tokens');
  const now = cur();
  const pend = S.pending && S.pending.def;
  units.forEach(u => {
    let el = box.querySelector(`[data-u="${u.id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.dataset.u = u.id;
      el.innerHTML = `<div class="halo"></div><div class="face por" style="${por(u.p, CROP.face)}"></div><div class="hpb"><i></i></div><div class="sts"></div>`;
      box.appendChild(el);
    }
    const tgt = pend && isPlayerTurn() && alive(u) && cheb(now, u) <= (pend.range ?? -1) &&
      ((['attack', 'debuff', 'shove', 'charge'].includes(pend.kind) && u.side === 'foe'));
    const allyTgt = pend && isPlayerTurn() && pend.kind === 'heal' && u.side === 'ally' && alive(u) && cheb(now, u) <= pend.range;
    el.className = `token ${u.side}${u === now ? ' now' : ''}${tgt ? ' tgt' : ''}${allyTgt ? ' ally-tgt' : ''}${alive(u) ? '' : ' dead'}` +
      (S.hover && S.hover.x === u.x && S.hover.y === u.y ? ' hot' : '');
    el.style.left = `${(u.x + .5) * CELL}px`;
    el.style.top = `${(u.y + .5) * CELL}px`;
    el.querySelector('.hpb i').style.setProperty('--v', u.hp / u.hpMax);
    el.querySelector('.sts').innerHTML = stIcons(u, 4);
  });
}

/* 减益优先显示，超出部分折叠为 +N */
function stIcons(u, max) {
  const list = [...u.status].sort((a, b) => ST[a.id].good - ST[b.id].good);
  const more = list.length - max;
  return list.slice(0, more > 0 ? max - 1 : max).map(s => ic(ST[s.id].ic, ST[s.id].good ? '' : 'bad')).join('') +
    (more > 0 ? `<span class="more">+${more + 1}</span>` : '');
}
function regionPath(set) {
  let fill = '', edge = '';
  set.forEach(k => {
    const [x, y] = k.split(',').map(Number);
    const X = x * CELL, Y = y * CELL;
    fill += `M${X} ${Y}h${CELL}v${CELL}h${-CELL}z`;
    if (!set.has(`${x},${y - 1}`)) edge += `M${X} ${Y}h${CELL}`;
    if (!set.has(`${x},${y + 1}`)) edge += `M${X} ${Y + CELL}h${CELL}`;
    if (!set.has(`${x - 1},${y}`)) edge += `M${X} ${Y}v${CELL}`;
    if (!set.has(`${x + 1},${y}`)) edge += `M${X + CELL} ${Y}v${CELL}`;
  });
  return { fill, edge };
}
function region(set, cls) {
  if (!set.size) return '';
  const p = regionPath(set);
  return `<path class="${cls}" d="${p.fill}"/><path class="${cls}-edge" d="${p.edge}"/>`;
}
function renderOverlay() {
  const svg = $('#overlay');
  const u = cur();
  if (!isPlayerTurn()) { svg.innerHTML = ''; return; }
  let html = '';
  const h = S.hover;
  const def = (S.pending && S.pending.def) || (S.slotHover && S.slotHover.def);

  if (def && def.kind !== 'passive' && def.kind !== 'none') {
    if (def.range) html += region(cellsWithin(u, def.range), 'range');
    if (def.kind === 'buff') html += region(cellsWithin(u, def.radius), 'range');
    if (def.kind === 'nova') html += region(cellsWithin(u, def.radius, (x, y) => !(x === u.x && y === u.y)), 'aoe');
    if (S.pending && h) {
      if (def.kind === 'aoe' && cheb(u, h) <= def.range) html += region(cellsWithin(h, def.radius), 'aoe');
      if (def.kind === 'teleport' && validTarget(u, def, h)) html += `<rect class="dest" x="${h.x * CELL + 4}" y="${h.y * CELL + 4}" width="${CELL - 8}" height="${CELL - 8}" rx="8"/>`;
    }
  } else if (!S.pending) {
    const reach = reachable(u);
    if (reach.size) html += region(cellsWithin(u, u.moveLeft), 'reach');
    if (h && !unitAt(h.x, h.y) && !(h.x === u.x && h.y === u.y)) {
      const ok = reach.has(`${h.x},${h.y}`);
      const d = cheb(u, h);
      const cx = (h.x + .5) * CELL, cy = (h.y + .5) * CELL;
      html += `<path class="path${ok ? '' : ' bad'}" d="M${(u.x + .5) * CELL} ${(u.y + .5) * CELL}L${cx} ${cy}"/>`;
      html += `<rect class="dest${ok ? '' : ' bad'}" x="${h.x * CELL + 5}" y="${h.y * CELL + 5}" width="${CELL - 10}" height="${CELL - 10}" rx="8"/>`;
      html += `<text class="dist${ok ? '' : ' bad'}" x="${cx}" y="${h.y * CELL - 6}" text-anchor="middle">${m(d)}</text>`;
    }
  }
  svg.innerHTML = html;
  renderTokens();
}

/* ============ 渲染：行动顺序 ============ */
function renderInit() {
  const n = S.order.length;
  const now = cur();
  let html = `<div class="round"><span>第</span><b>${S.round}</b><span>轮</span></div>`;
  let chips = 0;
  for (let k = 0; chips < 11 && k < n * 2; k++) {
    const pos = S.turn + k;
    if (k > 0 && pos % n === 0) html += `<div class="rdiv">${S.round + pos / n}</div>`;
    const u = U(S.order[pos % n]);
    html += `<div class="chip ${u.side}${k === 0 ? ' now' : ''}${k > n - 1 ? ' later' : ''}" data-u="${u.id}">` +
      `<div class="por" style="position:absolute;inset:0;${por(u.p, CROP.chip)}"></div>` +
      `<div class="bar"><i style="--v:${u.hp / u.hpMax}"></i></div></div>`;
    chips++;
  }
  const cap = now.side === 'ally'
    ? `<div class="turn-cap">${now.name}<small>你的回合</small></div>`
    : `<div class="turn-cap foe">${now.name}<small>敌方行动中</small></div>`;
  const el = $('#initiative');
  el.innerHTML = `<div class="ribbon glass">${html}</div>${cap}`;
  el.querySelectorAll('.chip').forEach(c => {
    const u = U(c.dataset.u);
    c.onmouseenter = () => { S.inspect = u; renderInspector(); };
    c.onmouseleave = () => { S.inspect = null; renderInspector(); };
    c.onclick = () => lookAt(u.x, u.y);
  });
}

/* ============ 渲染：队伍 ============ */
function renderParty() {
  const now = cur();
  const el = $('#party');
  el.innerHTML = units.filter(u => u.side === 'ally').map(u => {
    const low = u.hp / u.hpMax < .35;
    const eco = u === now ? '' : `<span class="eco">${sh('reaction', u.act.reaction ? '' : 'spent')}</span>`;
    return `<div class="pm glass${u === now ? ' now' : ''}${alive(u) ? '' : ' down'}" data-u="${u.id}">
      <div class="por" style="${por(u.p)}"></div>
      <div class="body">
        <div class="row1"><span class="nm">${u.name}</span><span class="hpn${low ? ' low' : ''}"><b>${u.hp}</b>/${u.hpMax}</span></div>
        <div class="bars">
          <div class="bar hp"><i style="--v:${u.hp / u.hpMax}"></i></div>
          <div class="bar mp"><i style="--v:${u.mp / u.mpMax}"></i></div>
          <div class="bar sp"><i style="--v:${u.sp / u.spMax}"></i></div>
        </div>
        <div class="sts">${stIcons(u, 7)}${eco}</div>
      </div></div>`;
  }).join('');
  el.querySelectorAll('.pm').forEach(p => {
    const u = U(p.dataset.u);
    p.onclick = () => lookAt(u.x, u.y);
    p.onmouseenter = () => { S.inspect = u; renderInspector(); };
    p.onmouseleave = () => { S.inspect = null; renderInspector(); };
  });
}

/* ============ 渲染：检视卡 ============ */
function renderInspector() {
  const el = $('#inspector');
  const hu = S.hover && unitAt(S.hover.x, S.hover.y);
  const u = S.inspect || hu;
  if (!u || u === cur() && !S.inspect) { el.classList.remove('on'); return; }
  const me = cur();
  let roll = '';
  const def = S.pending && S.pending.def;
  if (def && isPlayerTurn() && hu === u && validTarget(me, def, u)) {
    if (def.dmg) roll = `<div class="ins-roll"><span>命中<b>${def.kind === 'attack' || def.kind === 'charge' ? hitChance(me, u, def) + '%' : '必中'}</b></span><span>伤害<b>${def.dmg[0]}–${def.dmg[1]}</b></span></div>`;
    else if (def.heal) roll = `<div class="ins-roll"><span>治疗</span><span><b>${def.heal[0]}–${def.heal[1]}</b></span></div>`;
  } else if (u.side === 'foe' && me.side === 'ally') {
    roll = `<div class="ins-roll"><span>距离<b>${m(cheb(me, u))}</b></span><span>近战命中<b>${hitChance(me, u, {})}%</b></span></div>`;
  }
  const sorted = [...u.status].sort((a, b) => ST[a.id].good - ST[b.id].good);
  const sts = sorted.slice(0, 5).map(s => `<span class="${ST[s.id].good ? 'good' : 'bad'}">${ic(ST[s.id].ic)} ${ST[s.id].n} ${s.t}</span>`).join('') +
    (sorted.length > 5 ? `<span>等 ${sorted.length} 项</span>` : '');
  el.innerHTML = `<div class="ins-h ${u.side}"><div class="por" style="${por(u.p)}"></div>
      <div><div class="nm">${u.name}</div><div class="sub">${u.cls} · ${u.lvl} 级</div></div></div>
    <div class="ins-hp"><div class="bar"><i style="--v:${u.hp / u.hpMax}"></i></div><span><b>${u.hp}</b>/${u.hpMax}</span></div>
    <div class="ins-meta"><span>${ic('shield')} 护甲 ${u.ac}</span><span>${ic('feet')} ${m(u.speed)}</span>${sts}</div>${roll}`;
  el.classList.add('on', 'glass');
}

/* ============ 渲染：操作坞 ============ */
function arc(r, w, v, color, ghost) {
  const C = 2 * Math.PI * r, L = C * .75;
  const rot = `transform="rotate(135 80 80)"`;
  let s = `<circle class="trk" cx="80" cy="80" r="${r}" stroke-width="${w}" stroke-dasharray="${L} ${C}" ${rot}/>`;
  s += `<circle class="arc" cx="80" cy="80" r="${r}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${Math.max(L * v, .01)} ${C}" ${rot}/>`;
  if (ghost > 0) {
    const start = L * Math.max(v - ghost, 0), len = L * Math.min(ghost, v);
    s += `<circle class="ghost" cx="80" cy="80" r="${r}" stroke-width="${w}" stroke-dasharray="0 ${start} ${len} ${C}" ${rot}/>`;
  }
  return s;
}
const dockUnit = () => cur().side === 'ally' ? cur() : lastAlly();
const previewDef = () => (S.slotHover || S.pending || {}).def || {};
function medalHTML(u, prev) {
  const gm = prev.mp ? prev.mp / u.mpMax : 0, gs = prev.sp ? prev.sp / u.spMax : 0;
  return `<div class="medal">
    <svg viewBox="0 0 160 160">${arc(60, 5, u.hp / u.hpMax, 'var(--hp)', 0)}${arc(67, 3, u.mp / u.mpMax, 'var(--mp)', gm)}${arc(73, 3, u.sp / u.spMax, 'var(--sp)', gs)}</svg>
    <div class="por" style="${por(u.p, CROP.medal)}"></div>
    <div class="lvl">${u.lvl}</div></div>`;
}
function infoHTML(u, prev) {
  const ecoItem = a => `<div class="e${u.act[a] ? '' : ' used'}${prev.a === a && u.act[a] ? ' pulse' : ''}">${sh(a, u.act[a] ? '' : 'spent')}${a === 'bonus' ? '附赠' : AT[a].n}</div>`;
  return `<div class="info">
    <div><div class="nm">${u.name}</div><div class="sub">${u.cls} · ${u.lvl} 级</div></div>
    <div class="res">
      <div class="hp${u.hp / u.hpMax < .35 ? ' warn' : ''}"><small>HP</small><b>${u.hp}</b><span>/ ${u.hpMax}</span></div>
      <div class="mp"><small>MP</small><b>${u.mp}</b><span>/ ${u.mpMax}</span></div>
      <div class="sp"><small>SP</small><b>${u.sp}</b><span>/ ${u.spMax}</span></div>
    </div>
    <div class="eco">${ecoItem('action')}${ecoItem('bonus')}${ecoItem('reaction')}
      <div class="mv"><span>移动 <b>${m(u.moveLeft)}</b></span><div class="bar"><i style="--v:${Math.min(u.moveLeft / u.speed, 1)}"></i></div></div>
    </div></div>`;
}
function renderDock() {
  const u = dockUnit();
  const foeTurn = cur().side === 'foe';
  const prev = previewDef();
  const medal = medalHTML(u, prev);
  const info = infoHTML(u, prev);

  const counts = { skills: u.skills.length + GENERAL.length, items: u.items.reduce((a, b) => a + (b.n > 0), 0), equip: Object.keys(u.equip).length, status: u.status.length };
  const tabs = [['skills', '技能'], ['items', '物品'], ['equip', '装备'], ['status', '状态']]
    .map(([k, n]) => `<div class="tab${S.tab === k ? ' on' : ''}" data-tab="${k}">${n}<sup>${counts[k]}</sup></div>`).join('');
  let hint = '';
  if (S.pending) hint = `<span>选择目标 · <b>${S.pending.def.n}</b></span><span><kbd>右键</kbd> 取消</span>`;
  else if (foeTurn) hint = `<span>等待敌方行动…</span>`;
  else if (S.tab === 'skills' || S.tab === 'items') hint = `<span><kbd>1</kbd>–<kbd>9</kbd> 快捷使用</span>`;

  const end = `<div class="endwrap"><div class="endbtn${foeTurn || S.busy ? ' wait' : ''}${!foeTurn && !u.act.action && !u.act.bonus ? ' ready' : ''}">${ic('hourglass')}<span>结束回合</span><kbd>SPACE</kbd></div></div>`;

  const page = renderPage(u);
  $('#dock').innerHTML = `<div class="capsule glass${foeTurn ? ' foe-turn' : ''}">${medal}${info}<div class="sep"></div>
    <div class="deck"><div class="tabs">${tabs}<div class="hint">${hint}</div>${pagerHTML()}</div>${page}</div>${end}</div>`;

  const dock = $('#dock');
  dock.querySelectorAll('.pg-btn').forEach(b => b.onclick = () => flipPage(+b.dataset.d));
  dock.querySelectorAll('.pg-dots i').forEach(d => d.onclick = () => flipPage(+d.dataset.pg - S.page[S.tab]));
  dock.querySelector('.grid').addEventListener('wheel', e => {
    if (S.pages <= 1) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) > 4) flipPage(Math.sign(e.deltaY));
  }, { passive: false });
  dock.querySelectorAll('.tab').forEach(t => t.onclick = () => { S.tab = t.dataset.tab; S.pending = null; renderAll(); });
  dock.querySelector('.endbtn').onclick = endTurn;
  dock.querySelectorAll('.slot').forEach(s => bindSlot(s, u));
  dock.querySelectorAll('[data-st]').forEach(s => bindTip(s, () => statusTip(s.dataset.st, u)));
}
function lastAlly() {
  for (let k = 1; k <= S.order.length; k++) {
    const u = U(S.order[(S.turn - k + S.order.length * 2) % S.order.length]);
    if (u.side === 'ally') return u;
  }
  return units.find(u => u.side === 'ally');
}

let SLOT_ENTRIES = [];
const lbl = n => `<span class="nm">${n}</span>`;
function renderPage(u) {
  SLOT_ENTRIES = [];
  const cells = [];
  if (S.tab === 'status') {
    const mod = v => { const d = Math.floor((v - 10) / 2); return d >= 0 ? `+${d}` : `${d}`; };
    ['力量', '敏捷', '体质', '智力', '感知', '魅力'].forEach((n, i) =>
      cells.push(`<div class="slot stat"><small>${n}</small><b>${u.abil[i]}</b><em>${mod(u.abil[i])}</em></div>`));
    cells.push(`<div class="slot stat key-stat"><small>护甲</small><b>${u.ac + (has(u, 'guard') ? 2 : 0)}</b></div>`);
    cells.push(`<div class="slot stat key-stat"><small>命中</small><b>+${u.hit}</b></div>`);
    cells.push(`<div class="slot stat key-stat"><small>速度</small><b>${u.speed * MPC}</b><em>米</em></div>`);
    // 属性行固定，状态行按每页 9 个翻页
    const sts = u.status.map(s => `<div class="slot st${ST[s.id].good ? '' : ' bad'}" data-st="${s.id}">${ic(ST[s.id].ic)}${lbl(ST[s.id].n)}<span class="cnt">${s.t}</span></div>`);
    if (!sts.length) sts.push(`<div class="slot empty none">无</div>`);
    const pages = Math.ceil(sts.length / 9);
    const p = S.page.status = clamp(S.page.status || 0, 0, pages - 1);
    const row = sts.slice(p * 9, p * 9 + 9);
    while (row.length < 9) row.push(`<div class="slot empty"></div>`);
    S.pages = pages;
    S.visible = [];
    return `<div class="grid">${cells.join('')}${row.join('')}</div>`;
  }
  if (S.tab === 'equip') {
    SLOTS.forEach(([k, n, icon]) => {
      const e = EQ[u.equip[k]];
      if (e) { SLOT_ENTRIES.push({ eq: e, slot: n }); cells.push(`<div class="slot${e.q ? ' q-' + e.q : ''}" data-i="${SLOT_ENTRIES.length - 1}">${ic(e.ic)}${lbl(e.sn || e.n)}</div>`); }
      else cells.push(`<div class="slot empty eq">${ic(icon)}${lbl(n)}</div>`);
    });
    (u.pack || []).forEach(id => { const e = EQ[id]; SLOT_ENTRIES.push({ eq: e, slot: '背包' }); cells.push(`<div class="slot pack${e.q ? ' q-' + e.q : ''}" data-i="${SLOT_ENTRIES.length - 1}">${ic(e.ic)}${lbl(e.sn || e.n)}</div>`); });
  } else {
    slotDefs(u).forEach(entry => {
      if (!entry) { SLOT_ENTRIES.push(null); cells.push(`<div class="slot empty"></div>`); return; }
      const { def, item } = entry;
      if (item && item.n <= 0) return;
      SLOT_ENTRIES.push(entry);
      const why = check(u, def, item);
      const passive = def.kind === 'passive';
      const sel = S.pending && S.pending.def.id === def.id;
      const cost = [def.mp ? `<span class="m">${def.mp}</span>` : '', def.sp ? `<span class="s">${def.sp}</span>` : ''].join('');
      const idx = SLOT_ENTRIES.length - 1;
      cells.push(`<div class="slot${passive ? ' passive' + (u.act.reaction ? '' : ' used') : ''}${why && !passive && def.kind !== 'none' ? ' off' : ''}${sel ? ' sel' : ''}${def.tint ? ' tint-' + def.tint : ''}${def.q ? ' q-' + def.q : ''}" data-i="${idx}">
        ${def.a ? `<span class="at">${sh(def.a, '')}</span>` : ''}${ic(def.ic)}${lbl(def.sn || def.n)}
        ${item ? `<span class="cnt">${item.n}</span>` : cost ? `<span class="cost">${cost}</span>` : ''}
        ${u.cd[def.id] > 0 ? `<span class="cd">${u.cd[def.id]}</span>` : ''}</div>`);
    });
  }

  const pages = Math.max(1, Math.ceil(cells.length / PAGE));
  const p = S.page[S.tab] = clamp(S.page[S.tab] || 0, 0, pages - 1);
  const vis = cells.slice(p * PAGE, (p + 1) * PAGE);
  while (vis.length < PAGE) vis.push(`<div class="slot empty"></div>`);
  S.pages = pages;
  S.visible = vis.map(h => { const r = /data-i="(\d+)"/.exec(h); return r ? SLOT_ENTRIES[+r[1]] : null; });
  return `<div class="grid">${vis.join('')}</div>`;
}
function flipPage(d) {
  if (S.pages <= 1) return;
  const p = clamp((S.page[S.tab] || 0) + d, 0, S.pages - 1);
  if (p === S.page[S.tab]) return;
  S.page[S.tab] = p;
  hideTip();
  S.slotHover = null;
  renderDock();
  renderOverlay();
}
function pagerHTML() {
  if (S.pages <= 1) return '';
  const p = S.page[S.tab];
  const dots = Array.from({ length: S.pages }, (_, i) => `<i class="${i === p ? 'on' : ''}" data-pg="${i}"></i>`).join('');
  return `<div class="pager"><span class="pg-btn${p === 0 ? ' dis' : ''}" data-d="-1">${ic('chevL')}</span><span class="pg-dots">${dots}</span><span class="pg-btn${p === S.pages - 1 ? ' dis' : ''}" data-d="1">${ic('chevR')}</span></div>`;
}

/* ============ 槽位交互与提示 ============ */
function bindSlot(el, u) {
  if (el.dataset.i === undefined) return;
  const entry = SLOT_ENTRIES[+el.dataset.i];
  if (!entry) return;
  bindTip(el, () => entry.eq ? equipTip(entry) : skillTip(entry, u));
  if (entry.eq) return;
  el.addEventListener('mouseenter', () => {
    if (S.pending || !isPlayerTurn()) return;
    S.slotHover = entry; renderOverlay(); refreshMedal();
  });
  el.addEventListener('mouseleave', () => { S.slotHover = null; renderOverlay(); refreshMedal(); });
  el.onclick = () => { hideTip(); S.slotHover = null; trigger(entry); };
}
/* 悬停槽位时只替换头像与信息列（消耗预览），不重绘槽位本身 */
function refreshMedal() {
  const u = dockUnit(), prev = previewDef();
  const medal = $('#dock .medal'), info = $('#dock .info');
  if (medal) medal.outerHTML = medalHTML(u, prev);
  if (info) info.outerHTML = infoHTML(u, prev);
}

const tip = $('#tip');
function bindTip(el, fn) {
  el.addEventListener('mouseenter', () => {
    tip.innerHTML = fn();
    const r = el.getBoundingClientRect();
    tip.classList.add('on');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = `${clamp(r.left + r.width / 2 - tw / 2, 8, innerWidth - tw - 8)}px`;
    tip.style.top = `${r.top - th - 10}px`;
  });
  el.addEventListener('mouseleave', hideTip);
}
function hideTip() { tip.classList.remove('on'); }

function skillTip({ def, item }, u) {
  const why = check(u, def, item);
  const meta = [];
  if (def.range) meta.push(def.range === 1 ? '近战 · 1.5m' : `射程 ${m(def.range)}`);
  if (def.radius) meta.push(`半径 ${m(def.radius)}`);
  if (def.cd) meta.push(`冷却 ${def.cd} 回合`);
  if (item) meta.push(`持有 ${item.n}`);
  const cost = (def.mp || def.sp) ? `<div class="tt-c">${def.mp ? `<span class="m">MP ${def.mp}</span>` : ''}${def.sp ? `<span class="s">SP ${def.sp}</span>` : ''}</div>` : '';
  let val = '';
  if (def.dmg) val = `<div class="tt-v">${def.dmg[0]}–${def.dmg[1]}<small>${def.el || ''}伤害</small></div>`;
  if (def.heal || def.hp) { const h = def.heal || def.hp; val = `<div class="tt-v" style="color:#9fe39a">${h[0]}–${h[1]}<small>治疗</small></div>`; }
  const at = def.a ? `<span class="tt-at">${sh(def.a)}${AT[def.a].n}</span>` : '';
  return `<div class="tt-h"><b class="${def.q || ''}">${def.n}</b>${at}</div>
    ${meta.length ? `<div class="tt-m">${meta.join(' · ')}</div>` : ''}${cost}
    <div class="tt-d">${def.d}</div>${val}
    ${why && def.kind !== 'passive' ? `<div class="tt-w">${why}</div>` : ''}
    ${def.kind === 'passive' ? `<div class="tt-m" style="color:var(--react)">${why || '反应可用 · 条件满足时自动触发'}</div>` : ''}`;
}
function equipTip({ eq, slot }) {
  return `<div class="tt-h"><b class="${eq.q || ''}">${eq.n}</b><span class="tt-at">${slot}</span></div>
    <div class="tt-m">${{ rare: '稀有', epic: '史诗' }[eq.q] || '普通'}</div><div class="tt-d">${eq.d}</div>`;
}
function statusTip(id, u) {
  const s = u.status.find(x => x.id === id);
  return `<div class="tt-h"><b>${ST[id].n}</b><span class="tt-at">${ST[id].good ? '增益' : '减益'}</span></div>
    <div class="tt-d">${ST[id].d}</div><div class="tt-m">剩余 ${s ? s.t : 0} 回合</div>`;
}

/* ============ 渲染：日志 ============ */
const LOG_MARK = { dmg: 'sword', heal: 'heal', react: 'parry', death: 'skull', miss: 'back', info: 'spark' };
let logSeen = 0;
function renderLog() {
  const el = $('#log');
  const list = S.open ? S.log.slice(-60) : S.log.slice(-5);
  const rows = list.map(e => {
    if (e.type === 'round') return `<div class="le round"><span>第 ${e.round} 轮</span></div>`;
    const who = e.u
      ? `<i class="who por ${e.u.side}" style="${por(e.u.p, CROP.face)}"></i>`
      : `<i class="who mark">${ic(LOG_MARK[e.type])}</i>`;
    return `<div class="le t-${e.type}${e.id > logSeen ? ' fresh' : ''}">${who}<span class="tx">${e.html}</span></div>`;
  }).join('');
  logSeen = logSeq;
  el.className = `glass${S.open ? ' open' : ''}`;
  el.innerHTML = `<div class="log-h"><span class="ttl">${ic('scroll')}战斗记录</span><small>第 ${S.round} 轮 · ${S.log.filter(e => e.type !== 'round').length} 条</small>${ic('chevR', 'tg')}</div><div class="log-b">${rows}</div>`;
  const body = el.querySelector('.log-b');
  body.scrollTop = body.scrollHeight;
  el.querySelector('.log-h').onclick = () => { S.open = !S.open; renderLog(); };
}

function renderAll() {
  renderInit();
  renderParty();
  renderDock();
  renderOverlay();
  renderInspector();
}

/* ============ 键盘 ============ */
addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); if (isPlayerTurn()) endTurn(); return; }
  if (e.key === 'Escape') { cancelPending(); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    const tabs = ['skills', 'items', 'equip', 'status'];
    S.tab = tabs[(tabs.indexOf(S.tab) + (e.shiftKey ? 3 : 1)) % 4];
    S.pending = null; renderAll(); return;
  }
  if (e.key === '[' || e.key === ']') { flipPage(e.key === ']' ? 1 : -1); return; }
  const n = +e.key;
  if (n >= 1 && n <= 9 && (S.tab === 'skills' || S.tab === 'items')) {
    const entry = S.visible[n - 1];
    if (entry && !entry.eq) trigger(entry);
  }
});

/* ============ 启动 ============ */
S.cam.s = coverScale();
lookAt(7.5, 13.2, false);
log('<span class="rd">— 第 2 轮 —</span>');
log('<b>格罗什</b> 受到燃烧伤害 <span class="d">3</span>');
log('<b>蒙面人</b> 隐入树影之中');
startTurn();
