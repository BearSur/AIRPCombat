import { ICONS } from '../../apps/battle-ui/src/icons.js';
import { computeTokenScale, syncTokensDom } from '../../apps/battle-ui/src/board/tokens.js';
import {
  clearSelectedAction, exitDockInspect, hideTip, inspectUnitInDock, renderDock, showTip, submitSelectedAction,
} from '../../apps/battle-ui/src/hud/dock.js';
import { renderInitiative, renderLog, renderParty } from '../../apps/battle-ui/src/hud/panels.js';
import { returnToActiveUnit } from '../../apps/battle-ui/src/selection.js';
import {
  $, alive, currentUnit, findUnit, hooks, resetSelectedAction, resource, ui, unitRelation,
} from '../../apps/battle-ui/src/state.js';
import { gridDistance121, resolveSelectedAction } from '../../apps/battle-ui/src/targeting.js';

const width = 18;
const height = 27;
const portraitDirectory = new URL('../../apps/battle-ui/assets/portraits/', import.meta.url);
const iconDirectory = new URL('./ink-impact/', import.meta.url);
const roster = [
  {
    id: 'shuang', name: '岑霜', portrait: 'garion-0076', hp: [86, 104], mp: 24, sp: 31, cell: [8, 15], range: 2,
    sheet: 'woodcut',
    skills: ['sweeping-slash', 'sword-thrust', 'spinning-slash', 'heavy-cleave', 'bow-shot', 'crossbow-shot',
      'throwing-dagger', 'heavy-punch', 'front-kick', 'dash', 'jumping-cleave', 'impact'],
    buffs: [
      ['shield', '戒备', 'passive', null, '保持防御架势，准备招架来袭。'],
      ['conditions/parry', '剑势', 'buff', 2, '招架后剑势未散，仍可借力反击。'],
      ['conditions/bleeding', '流血', 'debuff', 3, '伤口仍在出血。'],
      ['conditions/ankle-bind', '缚足', 'debuff', 1, '脚踝被缠住，移动受到限制。'],
    ],
  },
  {
    id: 'yu', name: '青羽', portrait: 'garion-0032', hp: [68, 82], mp: 30, sp: 38, cell: [5, 17], range: 7,
    sheet: 'maneuvers',
    skills: ['arrow-volley', 'piercing-shot', 'sprint', 'backstab', 'piercing-volley', 'explosive-thrust',
      'overhead-slash', 'whirlwind-slash', 'ground-punch', 'earth-shatter', 'repel', 'cone-blast'],
    buffs: [
      ['conditions/aimed-shot', '专注瞄准', 'buff', 2, '瞄准优势会维持数轮。'],
      ['leap', '轻捷', 'passive', null, '脚步轻巧，便于脱离纠缠。'],
      ['elements/poison-cloud', '中毒', 'debuff', 2, '毒素仍在体内。'],
    ],
  },
  {
    id: 'mi', name: '洛弥', portrait: 'garion-0058', hp: [70, 76], mp: 54, sp: 16, cell: [12, 17], range: 8,
    sheet: 'elements',
    skills: ['fireball', 'flame-eruption', 'ice-spike', 'frost-burst', 'lightning-strike', 'wind-blades',
      'astral-flash', 'vortex', 'light-pillar', 'poison-cloud', 'crystal-spike', 'arcane-beam'],
    buffs: [
      ['elements/astral-flash', '星辉庇护', 'buff', 3, '星辉环绕身边。'],
      ['heal', '再生', 'buff', 2, '生命正在缓慢恢复。'],
      ['elements/frost-burst', '霜寒', 'debuff', 1, '寒气使动作变得迟缓。'],
    ],
  },
  {
    id: 'ya', name: '赤牙', portrait: 'garion-0091', hp: [59, 90], mp: 32, sp: 26, cell: [9, 13], range: 5,
    sheet: 'conditions',
    skills: ['venom-fangs', 'venom-bolt', 'lightning-ring', 'chain', 'aimed-shot', 'dragon-strike',
      'jaw-trap', 'bleeding', 'ankle-bind', 'shield-break', 'parry', 'shockwave'],
    buffs: [
      ['conditions/dragon-strike', '龙势', 'buff', 2, '身形随龙势前压。'],
      ['conditions/shield-break', '破绽', 'debuff', 2, '防御架势已经被打破。'],
    ],
  },
  {
    id: 'kui', name: '石盔', portrait: 'garion-0046', hp: [92, 112], mp: 15, sp: 30, cell: [13, 12], range: 4,
    sheet: '',
    skills: ['crossbow', 'spear', 'leap', 'slash', 'bow', 'punch', 'blast', 'stomp', 'palm', 'shield', 'lightning', 'heal'],
    buffs: [
      ['shield', '岩甲', 'passive', null, '甲胄仍可抵挡部分冲击。'],
      ['maneuvers/earth-shatter', '震慑', 'debuff', 1, '重击过后尚未稳住身形。'],
    ],
  },
];

const playerUnitIds = ['shuang', 'yu', 'mi'];
const iconKey = source => `demo/${source}`;
const skillSource = (sheet, skill) => sheet ? `${sheet}/${skill}` : skill;
const selfSkills = new Set(['dash', 'sprint', 'aimed-shot', 'parry', 'shield', 'heal']);
const svgNamespace = 'http://www.w3.org/2000/svg';

async function registerIcons() {
  const sources = new Set(roster.flatMap(unit => [
    ...unit.skills.map(skill => skillSource(unit.sheet, skill)),
    ...unit.buffs.map(([source]) => source),
  ]));
  const parser = new DOMParser();
  const entries = await Promise.all([...sources].map(async source => {
    const response = await fetch(new URL(`${source}.svg`, iconDirectory));
    if (!response.ok) throw new Error(`无法加载 ${source}`);
    const svg = parser.parseFromString(await response.text(), 'image/svg+xml');
    const title = svg.querySelector('title')?.textContent;
    const geometry = svg.querySelector('path')?.getAttribute('d');
    if (!title || !geometry) throw new Error(`无法读取 ${source}`);
    const path = document.createElementNS(svgNamespace, 'path');
    path.setAttribute('d', geometry);
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('stroke', 'none');
    path.setAttribute('transform', 'scale(.05)');
    ICONS[iconKey(source)] = path.outerHTML;
    return [source, title];
  }));
  return new Map(entries);
}

function makeUnit(entry, titles, index) {
  const { id, name, portrait, hp, mp, sp, cell, sheet, range } = entry;
  const [x, y] = cell;
  return {
    id, name, level: 6, position: { x, y }, teamId: playerUnitIds.includes(id) ? 'party' : 'foes',
    portraitUrl: new URL(`${portrait}.png`, portraitDirectory).href,
    stats: { strength: 12 + index, dexterity: 15, constitution: 14, intelligence: 11 + index,
      wisdom: 13, charisma: 10, armorClass: 14 + index, speedCells: 6 },
    resources: {
      HP: { current: hp[0], max: hp[1] }, MP: { current: mp, max: mp + 8 },
      SP: { current: sp, max: sp + 6 }, MOVE: { current: 6, max: 6 },
      ACTION: { current: 1, max: 1 }, BONUS_ACTION: { current: 1, max: 1 },
      REACTION: { current: 1, max: 1 }, SHIELD: { current: index === 0 ? 8 : 0, max: 8 },
    },
    skills: entry.skills.map(skill => {
      const source = skillSource(sheet, skill);
      const self = selfSkills.has(skill);
      return {
        id: skill, name: titles.get(source), iconKey: iconKey(source), kind: 'custom',
        type: self ? '自身技' : '攻击技',
        range: self ? '' : `射程 ${range} 格`,
        description: self ? '预览自身技能的施放状态。' : '选中技能后，点击战场上标红的敌人。',
        targeting: { mode: self ? 'self' : 'unit', range },
      };
    }),
    buffs: entry.buffs.map(([source, name, category, remainingRounds, description]) => ({
      name, description, category, remainingRounds, iconKey: iconKey(source),
    })),
    items: [],
    equipments: [],
  };
}

function renderTokens() {
  const board = $('#demo-board').getBoundingClientRect();
  const selected = resolveSelectedAction();
  const { position } = currentUnit();
  const projections = ui.battle.units.map(unit => ({
    unit,
    sx: board.left + (unit.position.x + .5) * board.width / width,
    sy: board.top + (unit.position.y + .5) * board.height / height,
    tokenScale: Math.max(.68, computeTokenScale(board.width / width) * 1.65),
    world: { extraZ: 0, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 },
  }));
  syncTokensDom(projections);
  for (const token of document.querySelectorAll('#tokens .token')) {
    const unit = findUnit(token.dataset.unitId);
    const distance = gridDistance121(unit.position.x - position.x, unit.position.y - position.y);
    token.classList.toggle('tgt', selected?.targeting.mode === 'unit' && unitRelation(unit) === 'foe'
      && alive(unit) && distance <= selected.targeting.range);
    token.tabIndex = alive(unit) ? 0 : -1;
    token.setAttribute('role', 'button');
    token.setAttribute('aria-label', unit.name);
    token.title = unit.name;
  }
}

function render() {
  renderInitiative();
  renderParty();
  renderDock();
  renderLog();
  renderTokens();
}

function inspect(unitId, options = {}) {
  inspectUnitInDock(unitId, { tab: ui.tab === 'buffs' ? 'buffs' : 'skills', ...options });
}

function activateToken(token) {
  if (!token) return;
  const unit = findUnit(token.dataset.unitId);
  const selected = resolveSelectedAction();
  if (selected?.targeting.mode === 'unit' && token.classList.contains('tgt')) {
    submitSelectedAction({ kind: 'unit', unitId: unit.id });
  } else if (selected?.targeting.mode === 'self' && unit === currentUnit()) {
    submitSelectedAction({ kind: 'self' });
  } else {
    inspect(unit.id);
  }
}

function record(actor, text) {
  ui.battle.narrations.push({ actorId: actor.id, round: ui.battle.round, text });
  renderLog();
}

function animateHit(target, damage) {
  const token = document.querySelector(`#tokens [data-unit-id="${target.id}"]`);
  const rect = token.getBoundingClientRect();
  const number = document.createElement('span');
  number.className = 'float dmg';
  number.textContent = `−${damage}`;
  number.style.left = `${rect.left + rect.width / 2}px`;
  number.style.top = `${rect.top - 12}px`;
  $('#fx').append(number);
  number.addEventListener('animationend', () => number.remove(), { once: true });
  token.classList.remove('hit');
  requestAnimationFrame(() => token.classList.add('hit'));
}

function previewAction(action) {
  const actor = currentUnit();
  if (action.kind === 'endTurn' || action.kind === 'delayTurn') {
    const next = (playerUnitIds.indexOf(actor.id) + 1) % playerUnitIds.length;
    ui.battle.currentUnitId = playerUnitIds[next];
    if (next === 0) {
      ui.battle.round += 1;
      ui.battle.delayedUnitIds = [];
    } else if (action.kind === 'delayTurn') {
      ui.battle.delayedUnitIds.push(actor.id);
    }
    resetSelectedAction();
    returnToActiveUnit();
    render();
    return;
  }
  const skill = actor.skills.find(entry => entry.id === action.skillId);
  if (!skill) return;
  const target = action.target.kind === 'unit' ? findUnit(action.target.unitId) : null;
  resetSelectedAction();
  if (target && unitRelation(target) === 'foe' && alive(target)) {
    const hp = resource(target, 'HP');
    const damage = Math.min(Math.max(0, hp.current - 1), 9);
    hp.current -= damage;
    render();
    animateHit(target, damage);
    record(actor, `[[${actor.id}]] 施放【${skill.name}】，对 [[${target.id}]] 造成 ${damage} 点伤害。`);
  } else {
    render();
    record(actor, `[[${actor.id}]] 使用【${skill.name}】。`);
  }
}

function bindPreview() {
  Object.assign(hooks, {
    renderDock, renderParty, renderInitiative, renderTokens, showTip, hideTip,
    inspectUnitInDock: inspect,
    renderOverlay: renderTokens,
    sendAction: previewAction,
    toggleUnitAutoControl(unitId, enabled) {
      ui.battle.aiControlledPlayerUnitIds = ui.battle.aiControlledPlayerUnitIds.filter(id => id !== unitId);
      if (enabled) ui.battle.aiControlledPlayerUnitIds.push(unitId);
      render();
    },
  });
  $('#tokens').addEventListener('click', event => activateToken(event.target.closest('.token')));
  $('#tokens').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activateToken(event.target.closest('.token'));
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (ui.selectedAction) clearSelectedAction();
    else exitDockInspect();
  });
  window.addEventListener('resize', () => {
    renderDock();
    renderTokens();
  });
}

try {
  const titles = await registerIcons();
  ui.battle = {
    title: '林道伏击', phase: 'running', round: 2, width, height, playerUnitIds,
    needsPlayerInput: true, currentUnitId: 'shuang', delayedUnitIds: [], aiControlledPlayerUnitIds: [],
    turnOrder: ['shuang', 'ya', 'yu', 'kui', 'mi'],
    units: roster.map((entry, index) => makeUnit(entry, titles, index)),
    narrations: [
      { round: 1, text: '林道上的斥候吹响了警哨。' },
      { round: 1, actorId: 'yu', text: '[[yu]] 的【箭矢齐射】擦过 [[ya]] 的肩甲。' },
      { round: 2, actorId: 'ya', text: '[[ya]] 的【毒矢】使 [[yu]] 获得「中毒」。' },
    ],
  };
  ui.loading = false;
  ui.selectedUnitId = 'shuang';
  bindPreview();
  render();
  $('#demo-message').hidden = true;
} catch (error) {
  $('#demo-message').textContent = location.protocol === 'file:'
    ? '请通过本地预览服务打开此页。'
    : `预览加载失败。${error.message}`;
  console.error(error);
}
