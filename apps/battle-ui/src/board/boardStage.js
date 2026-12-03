import { clamp } from '../icons.js';
import {
  $,
  HEIGHT_MAP_MIN_OPACITY,
  cellHeightAt,
  heightCellColors,
  hooks,
  inMap,
  runtime,
  saveHeightMapOpacity,
  saveHeightMapShowNearby,
  ui,
} from '../state.js';
import {
  DEFAULT_CAMERA,
  HEIGHT_PER_LEVEL,
  absorbPanIntoFocus,
  buildSceneCamera,
  moveCameraFocus,
  panScreenDeltaToFocus,
  pickTerrain,
  quad,
  smoothStep,
  toRenderLevel,
} from './camera.js';
import { createGpuTerrain } from './terrainWebgl.js';
import { createCanvasTerrain } from './terrainCanvas.js';
import {
  computeUnitProjections,
  getRevealsFromProjections,
  pickUnitAtScreen,
  syncTokensDom,
} from './tokens.js';
import { renderProjectedHeightLabels, renderProjectedOverlay } from './overlay.js';
import { renderProjectedCellTip, renderProjectedProps } from './pluginLayers.js';

const WALL_SIDES = [
  { dx: 1, dy: 0, edge: [1, 2], dark: true },
  { dx: 0, dy: 1, edge: [2, 3], dark: false },
  { dx: -1, dy: 0, edge: [3, 0], dark: true },
  { dx: 0, dy: -1, edge: [0, 1], dark: false },
];
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];

const freeCamera = {
  ...DEFAULT_CAMERA,
  focusX: 9,
  focusY: 13.5,
  focusZ: 0,
};

const pointers = new Map();
const pressedCamKeys = new Set();
const CAM_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);
let gestureScale = null;
let progress = 0; // 0 = 90° 俯视, 1 = 3D 立体
let rafId = 0;
let lastTime = 0;
let board = null;
let sceneCamera = null;
let sceneDirty = true;
let gpu = null;
let canvasFallback = null;
let cameraAnim = null;
let resizeObserver = null;
let reducedMotion = null;
let mapTexture = null;
let mapTextureSrc = '';
let boardSignature = '';

function getStageSize() {
  const view = $('#view');
  if (!view) return { w: innerWidth || 1280, h: innerHeight || 720 };
  return {
    w: Math.max(100, view.clientWidth || innerWidth || 1280),
    h: Math.max(100, view.clientHeight || innerHeight || 720),
  };
}

function buildBoardFromBattle(battle) {
  const { width, height } = battle;
  const heights = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => cellHeightAt(x, y, battle)),
  );
  const levels = [...new Set(heights.flat())];
  const renderLevels = heights.map(row => row.map(toRenderLevel));
  const floorLevel = toRenderLevel(Math.min(0, ...levels));
  const maxLevel = toRenderLevel(Math.max(0, ...levels));
  const fogTop = floorLevel + (floorLevel < 0 ? Math.max(1.55, -floorLevel * 0.70) : 1.65);
  const heightStyles = new Map(levels.map(level => [level, heightCellColors(level)]));

  const tiles = heights.flatMap((row, y) => row.map((level, x) => ({
    x,
    y,
    level,
    renderLevel: renderLevels[y][x],
    style: heightStyles.get(level),
    contact: [
      renderLevels[y - 1]?.[x],
      renderLevels[y][x + 1],
      renderLevels[y + 1]?.[x],
      renderLevels[y][x - 1],
    ].map(neighbor => Math.min(0.39, 0.14 * Math.sqrt(Math.max(0, (neighbor ?? renderLevels[y][x]) - renderLevels[y][x])))),
    walls: WALL_SIDES.flatMap(side => {
      const nx = x + side.dx;
      const ny = y + side.dy;
      const neighbor = renderLevels[ny]?.[nx];
      const exterior = neighbor === undefined;
      const bottom = neighbor ?? floorLevel;
      const top = renderLevels[y][x];
      if (bottom >= top) return [];
      const [a, b] = side.edge.map(index => {
        const [cornerX, cornerY] = CORNERS[index];
        return [x + cornerX, y + cornerY];
      });
      const wall = { ...side, a, b, exterior };
      const highTint = heightStyles.get(level);
      const isEdgePit = !exterior && neighbor < 0 && (nx === 0 || nx === width - 1 || ny === 0 || ny === height - 1);
      if (!exterior && !isEdgePit) return [{ ...wall, bottom, top, tint: highTint }];
      return [
        { ...wall, bottom, top: Math.min(0, top), tint: isEdgePit ? heightStyles.get(heights[ny][nx]) : null },
        { ...wall, bottom: Math.max(0, bottom), top, tint: highTint },
      ].filter(segment => segment.top > segment.bottom);
    }),
  })));

  const span = Math.hypot(width, height);
  const radius = Math.hypot(span / 2, Math.max(-floorLevel, maxLevel) * HEIGHT_PER_LEVEL);
  const distance = Math.max(span * 1.08, radius * 1.55);

  return {
    id: battle.map?.id ?? battle.battleId,
    width,
    height,
    distance,
    floorLevel,
    maxLevel,
    fogTop,
    tiles,
  };
}

function battleBoardSignature(battle) {
  const rows = Array.isArray(battle.heights)
    ? battle.heights.map(row => (Array.isArray(row) ? row.join(',') : '')).join(';')
    : '';
  return `${battle.width}x${battle.height}:${battle.map?.image ?? ''}:${rows}`;
}

function updateHaze(scene) {
  const haze = $('#stage-haze');
  if (!haze || !board || !scene) return;
  const { fogStrength, project, heightScale } = scene;
  haze.hidden = fogStrength <= 0.001;
  if (haze.hidden) return;
  const footprint = quad(project, 0, 0, board.floorLevel * heightScale, board.width, board.height);
  const xs = footprint.map(point => point[0]);
  const ys = footprint.map(point => point[1]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const fogWidth = (right - left) * 1.22 + 74;
  const fogHeight = (bottom - top) * 1.22 + 88;
  const x = (left + right - fogWidth) / 2;
  const y = (top + bottom - fogHeight) / 2 + 10;
  haze.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${(fogWidth / 256).toFixed(4)}, ${(fogHeight / 256).toFixed(4)})`;
  haze.style.opacity = String(fogStrength.toFixed(3));
}

function stepAnimations(time) {
  const dt = lastTime ? Math.min(time - lastTime, 50) : 0;
  const targetProgress = ui.viewMode === 'raised' ? 1 : 0;
  const instant = Boolean(reducedMotion?.matches);
  const step = (value, target, stepSize) => value + clamp(target - value, -stepSize, stepSize);
  progress = instant ? targetProgress : step(progress, targetProgress, dt / 1100);
  let moving = progress !== targetProgress;

  if (cameraAnim) {
    const {
      startTime,
      duration,
      from,
      to,
    } = cameraAnim;
    const rawT = instant ? 1 : clamp((time - startTime) / duration, 0, 1);
    const eased = 1 - (1 - rawT) ** 3;
    freeCamera.focusX = from.focusX + (to.focusX - from.focusX) * eased;
    freeCamera.focusY = from.focusY + (to.focusY - from.focusY) * eased;
    freeCamera.focusZ = from.focusZ + (to.focusZ - from.focusZ) * eased;
    freeCamera.panX = from.panX + (to.panX - from.panX) * eased;
    freeCamera.panY = from.panY + (to.panY - from.panY) * eased;
    freeCamera.yaw = from.yaw + (to.yaw - from.yaw) * eased;
    freeCamera.pitch = from.pitch + (to.pitch - from.pitch) * eased;
    freeCamera.zoom = from.zoom + (to.zoom - from.zoom) * eased;
    if (rawT >= 1) {
      cameraAnim = null;
    } else {
      moving = true;
    }
  }

  if (pressedCamKeys.size > 0 && board) {
    const dtSec = dt > 0 ? dt / 1000 : 1 / 60;
    const moveRight = (pressedCamKeys.has('KeyD') ? 1 : 0) - (pressedCamKeys.has('KeyA') ? 1 : 0);
    const moveForward = (pressedCamKeys.has('KeyW') ? 1 : 0) - (pressedCamKeys.has('KeyS') ? 1 : 0);
    if (moveRight !== 0 || moveForward !== 0) {
      if (sceneCamera) absorbPanIntoFocus(board, freeCamera, sceneCamera, instant ? 1 : 0.35);
      const len = Math.hypot(moveRight, moveForward);
      const cellsPerSec = 10.5 / clamp(freeCamera.zoom, 0.45, 2.5);
      const effectiveYaw = freeCamera.yaw * smoothStep(0.23, 1, progress);
      const zBlend = instant ? 1 : (1 - Math.exp(-8 * dtSec));
      moveCameraFocus(
        board,
        freeCamera,
        (moveRight / len) * cellsPerSec * dtSec,
        (moveForward / len) * cellsPerSec * dtSec,
        effectiveYaw,
        zBlend,
      );
    }
    if (ui.viewMode === 'raised') {
      const yawDir = (pressedCamKeys.has('KeyE') ? 1 : 0) - (pressedCamKeys.has('KeyQ') ? 1 : 0);
      if (yawDir !== 0) {
        if (sceneCamera) absorbPanIntoFocus(board, freeCamera, sceneCamera, 1);
        freeCamera.yaw += yawDir * 1.85 * dtSec;
      }
    }
    cameraAnim = null;
    moving = true;
  }

  lastTime = moving ? time : 0;
  if (moving) scheduleDraw(true);
}

function currentRenderOptions() {
  const is3D = progress > 0.001;
  return {
    // 3D 下格线和内部台阶线常驻显示；2D 下仅在开启高度图时画格线
    grid: is3D || ui.heightMap.enabled,
    // 高度图关闭时 alpha = 0（2D 显示纯底图，3D 显示素雅深灰立体块）
    alpha: ui.heightMap.enabled ? ui.heightMap.opacity : 0,
  };
}

function drawFrame(time) {
  rafId = 0;
  if (!board) return;
  const redrawTerrain = sceneDirty;
  sceneDirty = false;
  stepAnimations(time);

  const { w, h } = getStageSize();
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
  sceneCamera = buildSceneCamera(board, freeCamera, progress, w, h);
  updateHaze(sceneCamera);

  const projections = computeUnitProjections(board, sceneCamera);
  const reveals = getRevealsFromProjections(projections);
  const options = currentRenderOptions();

  if (redrawTerrain || !gpu || reveals.length > 0 || runtime.animatingUnitIds.size > 0) {
    if (gpu) {
      gpu.draw(board, sceneCamera, options, reveals, w, h, dpr);
    } else if (canvasFallback) {
      canvasFallback.draw(board, sceneCamera, options, reveals, mapTexture, w, h, dpr);
    }
  }

  syncTokensDom(projections, sceneCamera);
  renderProjectedProps(board, sceneCamera);
  renderProjectedOverlay(board, sceneCamera);
  renderProjectedCellTip(board, sceneCamera);
  renderProjectedHeightLabels(board, sceneCamera);
  hooks.onStageFrame?.(sceneCamera, board);
}

export function scheduleDraw(redrawTerrain = true) {
  if (redrawTerrain) sceneDirty = true;
  if (!rafId && typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(drawFrame);
  }
}

function startCameraTransition(target, duration = 360) {
  cameraAnim = {
    startTime: performance.now(),
    duration,
    from: {
      focusX: freeCamera.focusX,
      focusY: freeCamera.focusY,
      focusZ: freeCamera.focusZ,
      panX: freeCamera.panX,
      panY: freeCamera.panY,
      yaw: freeCamera.yaw,
      pitch: freeCamera.pitch,
      zoom: freeCamera.zoom,
    },
    to: {
      focusX: target.focusX ?? freeCamera.focusX,
      focusY: target.focusY ?? freeCamera.focusY,
      focusZ: target.focusZ ?? freeCamera.focusZ,
      panX: target.panX ?? 0,
      panY: target.panY ?? 0,
      yaw: target.yaw ?? freeCamera.yaw,
      pitch: target.pitch ?? freeCamera.pitch,
      zoom: target.zoom ?? freeCamera.zoom,
    },
  };
  scheduleDraw(true);
}

export function centerOnCell(cell, glide = true) {
  if (!board || !cell) return;
  const cx = clamp(cell.x, 0, board.width - 1);
  const cy = clamp(cell.y, 0, board.height - 1);
  const tile = board.tiles[Math.floor(cy) * board.width + Math.floor(cx)];
  const target = {
    focusX: cx + 0.5,
    focusY: cy + 0.5,
    focusZ: tile ? tile.renderLevel : 0,
    panX: 0,
    panY: 0,
  };
  if (glide) {
    startCameraTransition(target, 320);
  } else {
    cameraAnim = null;
    Object.assign(freeCamera, target);
    scheduleDraw(true);
  }
}

export function lookAt(cell, glide = true) {
  centerOnCell(cell, glide);
}

export function resetCameraToDefault(glide = true) {
  if (!board) return;
  const target = {
    focusX: board.width / 2,
    focusY: board.height / 2,
    focusZ: 0,
    panX: 0,
    panY: 0,
    yaw: DEFAULT_CAMERA.yaw,
    pitch: DEFAULT_CAMERA.pitch,
    zoom: 1,
  };
  // 规范化当前偏航角，避免回正时绕多余整圈
  freeCamera.yaw = Math.atan2(Math.sin(freeCamera.yaw), Math.cos(freeCamera.yaw));
  if (glide) {
    startCameraTransition(target, 520);
  } else {
    cameraAnim = null;
    Object.assign(freeCamera, target);
    scheduleDraw(true);
  }
}

export function toggleViewMode() {
  if (!ui.battle || !board) return;
  const next = ui.viewMode === 'raised' ? 'top' : 'raised';
  ui.viewMode = next;
  // 切入 3D 立体时默认开启高度图着色（用户后续仍可手动关闭看灰块）
  if (next === 'raised' && !ui.heightMap.enabled) {
    ui.heightMap.enabled = true;
  }
  // 每次切换 2D/3D 均回到默认视角构图，不记忆上次转歪的角度
  resetCameraToDefault(true);
  hooks.renderMapTools();
  renderHeightLabels();
  scheduleDraw(true);
}

export function setHoveredCell(cell) {
  const hovered = cell && inMap(cell) ? cell : null;
  if (hovered?.x === ui.hoveredCell?.x && hovered?.y === ui.hoveredCell?.y) return;
  ui.hoveredCell = hovered;
  if (board && sceneCamera) {
    renderProjectedOverlay(board, sceneCamera);
    renderProjectedHeightLabels(board, sceneCamera);
  }
}

export function applyBattleMap(battle) {
  const backdrop = $('#backdrop');
  const nextSig = battleBoardSignature(battle);
  const isNewMap = nextSig !== boardSignature;
  boardSignature = nextSig;

  if (isNewMap) {
    board = buildBoardFromBattle(battle);
    canvasFallback?.clearCaches();
    gpu?.setMap(board);

    const imageUrl = battle.map?.image ?? '';
    if (backdrop && imageUrl) {
      backdrop.style.backgroundImage = `url("${imageUrl}")`;
    }
    if (imageUrl && mapTextureSrc !== imageUrl) {
      mapTextureSrc = imageUrl;
      mapTexture = new Image();
      mapTexture.onload = () => {
        if (mapTextureSrc !== imageUrl) return;
        gpu?.setImage(mapTexture);
        scheduleDraw(true);
      };
      mapTexture.src = imageUrl;
    } else if (mapTexture?.complete && mapTexture.naturalWidth) {
      gpu?.setImage(mapTexture);
    }

    // 新地图默认 90° 俯视 + 默认构图
    ui.viewMode = 'top';
    progress = 0;
    cameraAnim = null;
    Object.assign(freeCamera, {
      ...DEFAULT_CAMERA,
      focusX: board.width / 2,
      focusY: board.height / 2,
      focusZ: 0,
    });
    $('#tokens')?.replaceChildren();
  }
  scheduleDraw(true);
}

export function projectWorld(x, y, extraZ = 0) {
  if (!board || !sceneCamera) return [0, 0, 60, 0.5];
  const cx = clamp(Math.floor(x), 0, board.width - 1);
  const cy = clamp(Math.floor(y), 0, board.height - 1);
  const tile = board.tiles[cy * board.width + cx];
  const baseZ = (tile ? tile.renderLevel : 0) * sceneCamera.heightScale;
  return sceneCamera.project(x, y, baseZ + extraZ);
}

export function cellCenterPx(cell, extraZ = 0) {
  const [cx, cy, scale] = projectWorld(cell.x + 0.5, cell.y + 0.5, extraZ);
  return { cx, cy, scale };
}

export function getStageScene() {
  return sceneCamera;
}

export function getStageBoard() {
  return board;
}

export function isMapTextureReady() {
  return Boolean(mapTexture?.complete && mapTexture.naturalWidth > 0);
}

export function onMapTextureReady(callback) {
  if (isMapTextureReady()) {
    callback();
    return;
  }
  if (!mapTexture) {
    setTimeout(callback, 300);
    return;
  }
  mapTexture.addEventListener('load', callback, { once: true });
  mapTexture.addEventListener('error', callback, { once: true });
  setTimeout(callback, 800);
}

export function renderTokens() {
  scheduleDraw(false);
}

export function renderHeightMap() {
  scheduleDraw(true);
}

export function renderOverlay() {
  if (board && sceneCamera) {
    renderProjectedProps(board, sceneCamera);
    renderProjectedOverlay(board, sceneCamera);
    renderProjectedCellTip(board, sceneCamera);
  } else {
    scheduleDraw(false);
  }
}

export function renderHeightLabels() {
  if (board && sceneCamera) {
    renderProjectedHeightLabels(board, sceneCamera);
  }
}

export function toggleHeightMap() {
  if (!ui.battle) return;
  ui.heightMap.enabled = !ui.heightMap.enabled;
  renderHeightMap();
  renderHeightLabels();
  hooks.renderMapTools();
}

export function setHeightMapOpacity(opacity) {
  ui.heightMap.opacity = clamp(opacity, HEIGHT_MAP_MIN_OPACITY, 1);
  saveHeightMapOpacity(ui.heightMap.opacity);
  scheduleDraw(true);
}

export function setHeightMapShowNearby(showNearby) {
  ui.heightMap.showNearby = showNearby;
  saveHeightMapShowNearby(showNearby);
  renderHeightLabels();
}

function tileAtClientPoint(clientX, clientY) {
  const view = $('#view');
  if (!view || !board || !sceneCamera) return null;
  const rect = view.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (gpu) {
    return pickTerrain(board, x, y, sceneCamera);
  }
  return canvasFallback?.pickFace(x, y) ?? pickTerrain(board, x, y, sceneCamera);
}

function zoomAt(factor, clientX, clientY) {
  cameraAnim = null;
  const view = $('#view');
  const rect = view?.getBoundingClientRect();
  const x = clientX === undefined || !rect ? 0 : clientX - rect.left - rect.width / 2;
  const y = clientY === undefined || !rect ? 0 : clientY - rect.top - rect.height * 0.47;
  const nextZoom = clamp(freeCamera.zoom * factor, 0.35, 5);
  const ratio = nextZoom / freeCamera.zoom;
  freeCamera.panX = x + (freeCamera.panX - x) * ratio;
  freeCamera.panY = y + (freeCamera.panY - y) * ratio;
  freeCamera.zoom = nextZoom;
  scheduleDraw(true);
}

function orbitBy(dx, dy) {
  cameraAnim = null;
  if (board && sceneCamera) absorbPanIntoFocus(board, freeCamera, sceneCamera, 1);
  freeCamera.yaw += dx * 0.008;
  freeCamera.pitch = clamp(freeCamera.pitch + dy * 0.007, 0.14, 1.39);
  scheduleDraw(true);
}

function pinchInfo() {
  const [a, b] = pointers.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function setupRenderer(gpuCanvas, canvas2d) {
  const forceCanvas = typeof location !== 'undefined'
    && new URLSearchParams(location.search).get('renderer') === 'canvas';
  canvasFallback = createCanvasTerrain(canvas2d);

  if (!forceCanvas) {
    try {
      gpu = createGpuTerrain(gpuCanvas);
    } catch (error) {
      console.warn('地图 WebGL 2 初始化失败，已自动回退到 Canvas 2D', error);
      gpu = null;
    }
  }
  gpuCanvas.hidden = !gpu;
  canvas2d.hidden = Boolean(gpu);

  gpuCanvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    gpu = null;
    gpuCanvas.hidden = true;
    canvas2d.hidden = false;
    scheduleDraw(true);
  });
}

export function initStage() {
  const view = $('#view');
  const gpuCanvas = $('#terrain-gpu');
  const canvas2d = $('#terrain-2d');
  if (!view || !gpuCanvas || !canvas2d) return;

  reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  setupRenderer(gpuCanvas, canvas2d);

  function startDrag(event) {
    if (event.target?.closest?.('.board-prop, .cell-tip-anchor')) return;
    if (![0, 2].includes(event.button) || pointers.has(event.pointerId) || pointers.size >= 2) return;
    if (pointers.size && (event.pointerType !== 'touch' || [...pointers.values()].some(p => p.type !== 'touch'))) return;
    pointers.set(event.pointerId, {
      type: event.pointerType,
      button: event.button,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      // 3D 下左键拖动（Mac 单指按下拖 / 鼠标左键拖 / 手机单指拖）旋转；右键拖动或 Shift+左键拖动平移；2D 全部平移
      orbit: event.button === 0 && !event.shiftKey,
    });
    if (pointers.size >= 2) {
      for (const pointer of pointers.values()) pointer.moved = true;
    }
    try {
      view.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持指针捕获的环境。
    }
  }

  function moveDrag(event) {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) {
      if (event.pointerType === 'mouse' && pointers.size === 0 && view.contains(event.target)) {
        const tile = tileAtClientPoint(event.clientX, event.clientY);
        setHoveredCell(tile ? { x: tile.x, y: tile.y } : null);
      }
      return;
    }
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!pointer.moved && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 5) {
      return;
    }
    cameraAnim = null;
    const previous = pointers.size === 2 ? pinchInfo() : null;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.moved = true;
    view.classList.add('drag');
    setHoveredCell(null);

    if (previous) {
      const current = pinchInfo();
      freeCamera.panX += current.x - previous.x;
      freeCamera.panY += current.y - previous.y;
      if (previous.distance > 1 && current.distance > 1) {
        zoomAt(current.distance / previous.distance, current.x, current.y);
      } else {
        scheduleDraw(true);
      }
    } else if (pointer.orbit && ui.viewMode === 'raised') {
      orbitBy(dx, dy);
    } else {
      if (board && sceneCamera) {
        absorbPanIntoFocus(board, freeCamera, sceneCamera, 0.35);
        panScreenDeltaToFocus(board, freeCamera, dx, dy, sceneCamera, 0.35);
      } else {
        freeCamera.panX += dx;
        freeCamera.panY += dy;
      }
      scheduleDraw(true);
    }
  }

  function finishDrag(event) {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    pointers.delete(event.pointerId);
    if (pointers.size === 0) view.classList.remove('drag');

    if (event.type === 'pointerup' && !pointer.moved) {
      if (pointer.button === 2) {
        hooks.handleRightClick?.();
        return;
      }
      const rect = view.getBoundingClientRect();
      const hitUnit = pickUnitAtScreen(event.clientX, event.clientY, rect);
      if (hitUnit) {
        hooks.clickCell({ x: hitUnit.position.x, y: hitUnit.position.y }, hitUnit);
        return;
      }
      const tile = tileAtClientPoint(event.clientX, event.clientY);
      if (tile) {
        hooks.clickCell({ x: tile.x, y: tile.y }, null);
      }
    }
  }

  view.addEventListener('pointerdown', startDrag);
  view.addEventListener('pointermove', moveDrag);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    view.addEventListener(type, finishDrag);
  }
  view.addEventListener('contextmenu', event => event.preventDefault());
  document.documentElement.addEventListener('pointerleave', () => setHoveredCell(null));
  addEventListener('blur', () => {
    setHoveredCell(null);
    pressedCamKeys.clear();
  });

  addEventListener('keydown', event => {
    if (!CAM_KEYS.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!ui.battle || ui.settleOpen || event.target.closest?.('input, textarea, [contenteditable]')) return;
    if (ui.viewMode !== 'raised' && (event.code === 'KeyQ' || event.code === 'KeyE')) return;
    if (!pressedCamKeys.has(event.code)) {
      pressedCamKeys.add(event.code);
      scheduleDraw(true);
    }
  });

  addEventListener('keyup', event => {
    pressedCamKeys.delete(event.code);
  });

  view.addEventListener('wheel', event => {
    event.preventDefault();
    if (gestureScale !== null) return;
    cameraAnim = null;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.clientHeight : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;

    if (event.ctrlKey || event.metaKey) {
      zoomAt(Math.exp(-clamp(dy, -350, 350) * 0.006), event.clientX, event.clientY);
      return;
    }
    if (event.altKey && ui.viewMode === 'raised') {
      orbitBy(-dx, -dy);
      return;
    }
    // 区分实体鼠标滚轮（离散步进，仅垂直）与 Mac 触控板双指滑动（平滑平移）
    const isDiscreteMouseWheel = event.deltaMode === 1
      || (event.deltaX === 0 && Math.abs(event.deltaY) >= 100
        && (Math.abs(event.deltaY) % 100 === 0 || Math.abs(event.deltaY) % 120 === 0));
    if (isDiscreteMouseWheel) {
      zoomAt(Math.exp(-clamp(dy, -350, 350) * 0.0018), event.clientX, event.clientY);
      return;
    }
    if (board && sceneCamera) {
      absorbPanIntoFocus(board, freeCamera, sceneCamera, 0.35);
      panScreenDeltaToFocus(board, freeCamera, -dx, -dy, sceneCamera, 0.35);
    } else {
      freeCamera.panX -= dx;
      freeCamera.panY -= dy;
    }
    scheduleDraw(true);
  }, { passive: false });

  // Safari 触控板双指捏合
  view.addEventListener('gesturestart', event => {
    event.preventDefault();
    if (pointers.size === 0) gestureScale = 1;
  }, { passive: false });
  view.addEventListener('gesturechange', event => {
    event.preventDefault();
    if (gestureScale === null || !Number.isFinite(event.scale) || event.scale <= 0) return;
    zoomAt(event.scale / gestureScale, event.clientX, event.clientY);
    gestureScale = event.scale;
  }, { passive: false });
  view.addEventListener('gestureend', event => {
    event.preventDefault();
    gestureScale = null;
  }, { passive: false });

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => scheduleDraw(true));
    resizeObserver.observe(view);
  }
  addEventListener('resize', () => scheduleDraw(true));
}
