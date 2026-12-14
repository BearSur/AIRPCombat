import { inspectCell } from './cell.mjs';
import { EVACUATION_SIGN_SVG } from '/evacuation-sign.js';

const get = id => document.getElementById(id);
const viewport = get('viewport');
const canvas = get('overlay');
const ctx = canvas.getContext('2d');
const layers = () => new Set([...document.querySelectorAll('input:checked')].map(input => input.value));
const icons = new Map();
const iconFiles = new Map();
const evacuationSign = new Image();
let paintPending = false;
evacuationSign.onload = queuePaint;
const evacuationSvg = EVACUATION_SIGN_SVG
  .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="26" ')
  .replaceAll('currentColor', '#fff');
evacuationSign.src = 'data:image/svg+xml,' + encodeURIComponent(evacuationSvg);
let maps, map, selected, drag;
let scale = 1, left = 0, top = 0;

function setCamera() {
  get('world').style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
}

function fit() {
  if (!map) return;
  scale = Math.min(viewport.clientWidth / canvas.width, viewport.clientHeight / canvas.height) * 0.96;
  left = (viewport.clientWidth - canvas.width * scale) / 2;
  top = (viewport.clientHeight - canvas.height * scale) / 2;
  setCamera();
}

function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  const next = Math.max(0.025, Math.min(12, scale * factor));
  left = x - (x - left) * next / scale;
  top = y - (y - top) * next / scale;
  scale = next;
  setCamera();
}

const isEvacuation = prop => prop.category === 'evacuation' || prop.visual?.iconKey === 'exit';

function queuePaint() {
  if (paintPending) return;
  paintPending = true;
  requestAnimationFrame(() => {
    paintPending = false;
    paint();
  });
}

function loadVisibleIcons(props) {
  const needed = new Set(props.filter(prop => !isEvacuation(prop)).map(prop => prop.visual?.iconKey));
  for (const [key, image] of icons) {
    if (!needed.has(key)) {
      image.onload = null;
      icons.delete(key);
    }
  }
  for (const key of needed) {
    const file = iconFiles.get(key);
    if (!file || icons.has(key)) continue;
    const image = new Image();
    icons.set(key, image);
    image.onload = queuePaint;
    image.src = '/assets/props/' + encodeURIComponent(file);
  }
}

function paint() {
  if (!map) return;
  const visible = layers();
  const showBase = visible.has('base');
  get('base').hidden = !showBase;
  get('world').classList.toggle('no-base', !showBase);
  const w = canvas.width / map.width, h = canvas.height / map.height;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.max(7, Math.min(w, h) * 0.38)}px system-ui`;
  if (visible.has('height')) {
    for (const { x, y, height } of map.elevations ?? []) {
      ctx.fillStyle = height > 0 ? 'rgba(211,132,38,.48)' : 'rgba(31,115,177,.48)';
      ctx.fillRect(x*w, y*h, w, h);
      ctx.fillStyle = 'white';
      ctx.fillText(String(height), (x+.5)*w, (y+.5)*h);
    }
  }
  if (visible.has('surfaces')) {
    for (const surface of map.surfaces ?? []) {
      ctx.fillStyle = '#e08b3b';
      ctx.fillStyle = surface.visual.color ?? '#e08b3b';
      ctx.globalAlpha = surface.visual.opacity ?? 0.45;
      for (const { x, y } of surface.cells) ctx.fillRect(x*w, y*h, w, h);
    }
    ctx.globalAlpha = 1;
  }
  if (visible.has('grid')) {
    ctx.strokeStyle = 'rgba(235,243,236,.5)';
    ctx.lineWidth = Math.max(1, Math.min(w,h) / 35);
    ctx.beginPath();
    for (let x = 0; x <= map.width; x++) { ctx.moveTo(x*w, 0); ctx.lineTo(x*w, canvas.height); }
    for (let y = 0; y <= map.height; y++) { ctx.moveTo(0, y*h); ctx.lineTo(canvas.width, y*h); }
    ctx.stroke();
  }
  const props = visible.has('props') ? map.props ?? [] : [];
  loadVisibleIcons(props);
  for (const prop of props) {
    const { x, y } = prop.gridPosition;
    const centerX = (x + .5) * w, centerY = (y + .5) * h;
    const size = Math.min(w, h) * .9;
    if (isEvacuation(prop)) {
      const badgeHeight = size * .72;
      ctx.fillStyle = '#148648';
      ctx.fillRect(centerX - size / 2, centerY - badgeHeight / 2, size, badgeHeight);
      if (evacuationSign.naturalWidth) {
        const signWidth = size * .86, signHeight = signWidth * 26 / 36;
        ctx.drawImage(evacuationSign, centerX - signWidth / 2, centerY - signHeight / 2, signWidth, signHeight);
      }
      continue;
    }
    const icon = icons.get(prop.visual?.iconKey);
    if (icon?.naturalWidth) ctx.drawImage(icon, centerX - size / 2, centerY - size / 2, size, size);
    else {
      ctx.fillStyle = '#243737';
      ctx.fillRect((x+.1)*w, (y+.15)*h, w*.8, h*.7);
      ctx.fillStyle = 'white';
      ctx.fillText(prop.name.slice(0, 2), centerX, centerY, w*.8);
    }
  }
  if (selected) {
    ctx.lineWidth = Math.max(2, Math.min(w,h)*.085);
    ctx.strokeStyle = '#ffe69a';
    ctx.strokeRect(selected.x*w, selected.y*h, w, h);
  }
}

const labels = {
  passable:'可通行', extraMoveCost:'额外移动消耗', hazardLabel:'危险', hp:'耐久 HP', category:'类别',
  blocksMovement:'阻挡移动', blocksLineOfSight:'阻挡视线', pushable:'可推动', groupId:'分组', badge:'标记',
  tags:'标签', effect:'效果', specialRules:'特殊规则', remainingRounds:'剩余回合', teamId:'阵营', sourceId:'来源',
  cells:'覆盖坐标', visual:'外观',
};
function displayValue(key, value) {
  if (key === 'hp') return `${value.current}/${value.max}`;
  if (key === 'cells') return value.map(c => `(${c.x},${c.y})`).join(' ');
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null) return '常驻';
  if (Array.isArray(value)) return value.join('、');
  if (typeof value === 'object') return Object.entries(value).map(([k,v]) => `${k} · ${v}`).join('，');
  return String(value);
}
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function card(kind, entity) {
  const node = element('article', '');
  node.append(element('h3', `${kind} · ${entity.name}`));
  if (entity.description) node.append(element('p', entity.description));
  const dl = element('dl', '');
  for (const [key,label] of Object.entries(labels)) {
    if (entity[key] !== undefined) dl.append(element('dt', label), element('dd', displayValue(key, entity[key])));
  }
  node.append(dl);
  return node;
}
function selectCell(x, y) {
  selected = inspectCell(map, x, y);
  get('cell-title').textContent = `格子 (${x}, ${y})`;
  const { height, surfaces, props } = selected;
  get('details').replaceChildren(element('p', `高度 ${height} · 地表 ${surfaces.length} · 物件 ${props.length}`),
    ...surfaces.map(s => card('地表', s)), ...props.map(p => card('物件', p)));
  paint();
}
function openMap() {
  map = maps.find(entry => entry.id === get('maps').value);
  selected = null;
  drag = null;
  const ratio = map.imageAspectRatio;
  canvas.width = Math.max(1, Math.round(1800 * Math.min(1, ratio)));
  canvas.height = Math.max(1, Math.round(1800 / Math.max(1, ratio)));
  Object.assign(get('world').style, { width: canvas.width+'px', height: canvas.height+'px' });
  get('base').src = map.image;
  get('title').textContent = map.title;
  get('description').textContent = map.description;
  get('meta').textContent = `${map.width} × ${map.height} · ${map.surfaces?.length ?? 0} 个地表 · ${map.props?.length ?? 0} 个物件`;
  get('cell-title').textContent = '格子详情';
  get('details').textContent = '点击格子查看高度、地表与物件。';
  get('cursor').textContent = '拖动平移 · 点击选格';
  fit();
  paint();
}
function pointer(event) {
  const rect = viewport.getBoundingClientRect();
  const px = event.clientX - rect.left, py = event.clientY - rect.top;
  return { px, py, x: Math.floor((px-left) / (canvas.width*scale) * map.width),
    y: Math.floor((py-top) / (canvas.height*scale) * map.height) };
}
function inside({x,y}) { return x >= 0 && x < map.width && y >= 0 && y < map.height; }

viewport.onpointerdown = e => {
  if (!map || e.button !== 0) return;
  drag = { x:e.clientX, y:e.clientY, left, top, moved:false };
  viewport.setPointerCapture(e.pointerId);
};
viewport.onpointermove = e => {
  if (!map) return;
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved ||= Math.hypot(dx,dy) > 3;
    if (drag.moved) { left = drag.left + dx; top = drag.top + dy; setCamera(); }
  }
  const cell = pointer(e);
  get('cursor').textContent = inside(cell) ? `坐标 (${cell.x}, ${cell.y})` : '拖动平移 · 点击选格';
};
viewport.onpointerup = e => {
  if (drag && !drag.moved) {
    const cell = pointer(e);
    if (inside(cell)) selectCell(cell.x, cell.y);
  }
  drag = null;
};
viewport.onlostpointercapture = () => { drag = null; };
viewport.onkeydown = e => {
  if (!map || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const {x,y} = selected ?? {x:0,y:0};
  selectCell(Math.max(0, Math.min(map.width-1, x + (e.key==='ArrowRight') - (e.key==='ArrowLeft'))),
    Math.max(0, Math.min(map.height-1, y + (e.key==='ArrowDown') - (e.key==='ArrowUp'))));
};
viewport.addEventListener('wheel', e => {
  if (!map) return;
  e.preventDefault();
  const {px, py} = pointer(e);
  zoom(e.deltaY < 0 ? 1.15 : 1/1.15, px, py);
}, { passive:false });
get('minus').onclick = () => zoom(0.8);
get('plus').onclick = () => zoom(1.25);
get('fit').onclick = fit;
get('maps').onchange = openMap;
document.querySelector('fieldset').onchange = paint;
new ResizeObserver(fit).observe(viewport);

try {
  const response = await fetch('/api/maps');
  if (!response.ok) throw new Error(await response.text());
  ({maps} = await response.json());
  for (const m of maps) get('maps').add(new Option(m.title, m.id));
  openMap();
} catch (error) {
  get('details').textContent = '载入失败：' + error.message;
}

try {
  const response = await fetch('/assets/props/props.json');
  if (response.ok) {
    for (const { id, file } of await response.json()) iconFiles.set(id, file);
    queuePaint();
  }
} catch {
  // Map interaction still works with the text markers.
}
