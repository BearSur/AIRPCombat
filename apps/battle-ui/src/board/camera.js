import { clamp } from '../icons.js';

export const RENDER_LEVEL_LIMIT = 10;
export const HEIGHT_PER_LEVEL = 0.5;

export const DEFAULT_CAMERA = Object.freeze({
  yaw: 0.75,
  pitch: 0.95,
  panX: 0,
  panY: 0,
  zoom: 1,
});

export function smoothStep(start, end, t) {
  const v = clamp((t - start) / (end - start), 0, 1);
  return v * v * (3 - 2 * v);
}

export function quad(project, x, y, z, w = 1, h = 1) {
  return [
    project(x, y, z),
    project(x + w, y, z),
    project(x + w, y + h, z),
    project(x, y + h, z),
  ];
}

export function toRenderLevel(level) {
  return clamp(Number.isFinite(level) ? level : 0, -RENDER_LEVEL_LIMIT, RENDER_LEVEL_LIMIT);
}

export function groundRenderLevelAt(board, x, y) {
  if (!board?.tiles?.length || !board.width || !board.height) return 0;
  const gx = clamp(Math.floor(x), 0, board.width - 1);
  const gy = clamp(Math.floor(y), 0, board.height - 1);
  const tile = board.tiles[gy * board.width + gx];
  return tile ? tile.renderLevel : 0;
}

/**
 * 沿当前屏幕朝向在世界地平面上移动真实相机焦点 (focusX, focusY, focusZ)。
 * rightCells > 0 向屏幕右方移动；forwardCells > 0 向屏幕上方（前方）移动。
 */
export function moveCameraFocus(board, freeCamera, rightCells, forwardCells, effectiveYaw = 0, zBlend = 1) {
  if (!board || !freeCamera) return;
  const cosYaw = Math.cos(effectiveYaw);
  const sinYaw = Math.sin(effectiveYaw);
  const dx = rightCells * cosYaw - forwardCells * sinYaw;
  const dy = -rightCells * sinYaw - forwardCells * cosYaw;
  freeCamera.focusX = clamp(freeCamera.focusX + dx, 0, board.width);
  freeCamera.focusY = clamp(freeCamera.focusY + dy, 0, board.height);
  const targetZ = groundRenderLevelAt(board, freeCamera.focusX, freeCamera.focusY);
  const blend = clamp(zBlend, 0, 1);
  freeCamera.focusZ += (targetZ - freeCamera.focusZ) * blend;
}

/**
 * 将屏幕像素平移量 (dxPx, dyPx)（地图向屏幕右下移动为正）折算为世界地平面焦点位移。
 */
export function panScreenDeltaToFocus(board, freeCamera, dxPx, dyPx, sceneCamera, zBlend = 1) {
  if (!board || !freeCamera) return false;
  const scale = sceneCamera?.screen?.[2];
  if (!Number.isFinite(scale) || scale <= 0) return false;
  const turn = sceneCamera?.turn ?? 0;
  const effectiveYaw = freeCamera.yaw * turn;
  const effectivePitch = freeCamera.pitch * turn;
  const cosPitch = Math.max(0.28, Math.cos(effectivePitch));
  const rightCells = -dxPx / scale;
  const forwardCells = dyPx / (scale * cosPitch);
  moveCameraFocus(board, freeCamera, rightCells, forwardCells, effectiveYaw, zBlend);
  return true;
}

/**
 * 将残余的 2D 屏幕偏移 (panX, panY) 吸收进真实世界焦点，保持旋转中心锁定在屏幕中央。
 */
export function absorbPanIntoFocus(board, freeCamera, sceneCamera, zBlend = 1) {
  if (!board || !freeCamera || !sceneCamera) return false;
  if (Math.abs(freeCamera.panX) < 0.01 && Math.abs(freeCamera.panY) < 0.01) {
    freeCamera.panX = 0;
    freeCamera.panY = 0;
    return false;
  }
  const applied = panScreenDeltaToFocus(board, freeCamera, freeCamera.panX, freeCamera.panY, sceneCamera, zBlend);
  if (applied) {
    freeCamera.panX = 0;
    freeCamera.panY = 0;
  }
  return applied;
}

export function viewProjection({ width, height, distance }, yaw, pitch, strength, pivot) {
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);
  const pivotX = pivot?.[0] ?? width / 2;
  const pivotY = pivot?.[1] ?? height / 2;
  const pivotZ = pivot?.[2] ?? 0;

  return {
    facing: [sinYaw, cosYaw],
    angles: [cosYaw, sinYaw, cosPitch, sinPitch],
    distance,
    pivot: [pivotX, pivotY, pivotZ],
    eye: strength ? [
      pivotX + sinYaw * sinPitch * distance / strength,
      pivotY + cosYaw * sinPitch * distance / strength,
    ] : null,
    project(x, y, z) {
      x -= pivotX;
      y -= pivotY;
      z -= pivotZ;
      const horizontal = x * cosYaw - y * sinYaw;
      const along = x * sinYaw + y * cosYaw;
      const depth = along * sinPitch + z * cosPitch;
      const scale = 1 / (1 - strength * depth / distance);
      const fragmentDepth = 0.5 - depth * scale / (4 * distance);
      return [horizontal * scale, (along * cosPitch - z * sinPitch) * scale, scale, fragmentDepth];
    },
    unproject(horizontal, vertical, depth) {
      const w = 1 - strength * depth / distance;
      const x = horizontal * w;
      const y = vertical * w;
      const along = y * cosPitch + depth * sinPitch;
      return [
        x * cosYaw + along * sinYaw + pivotX,
        along * cosYaw - x * sinYaw + pivotY,
        depth * cosPitch - y * sinPitch + pivotZ,
      ];
    },
  };
}

function cross(origin, a, b) {
  return (a[0] - origin[0]) * (b[1] - origin[1]) - (a[1] - origin[1]) * (b[0] - origin[0]);
}

function convexHull(points) {
  const ordered = points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  function chain(sequence) {
    const result = [];
    for (const point of sequence) {
      while (result.length > 1 && cross(result.at(-2), result.at(-1), point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  }
  const lower = chain(ordered);
  return lower.concat(chain(ordered.reverse()));
}

export function keepMapOnScreen(board, freeCamera, width, height, view, scale, anchorX, anchorY) {
  const margin = 12;
  const request = [freeCamera.panX, freeCamera.panY];
  const floor = quad(view.project, 0, 0, 0, board.width, board.height);
  const viewport = [
    [margin, margin],
    [width - margin, margin],
    [width - margin, height - margin],
    [margin, height - margin],
  ];
  const limits = convexHull(viewport.flatMap(([vx, vy]) => floor.map(([fx, fy]) => [
    vx - anchorX - fx * scale,
    vy - anchorY - fy * scale,
  ])));
  if (limits.length >= 3 && limits.every((point, index) => cross(point, limits[(index + 1) % limits.length], request) >= 0)) {
    return;
  }

  let nearestDistance = Infinity;
  for (let i = 0; i < limits.length; i++) {
    const a = limits[i];
    const b = limits[(i + 1) % limits.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const denom = dx * dx + dy * dy;
    const t = denom > 0 ? clamp(((request[0] - a[0]) * dx + (request[1] - a[1]) * dy) / denom, 0, 1) : 0;
    const panX = a[0] + dx * t;
    const panY = a[1] + dy * t;
    const distance = (request[0] - panX) ** 2 + (request[1] - panY) ** 2;
    if (distance >= nearestDistance) continue;
    nearestDistance = distance;
    freeCamera.panX = panX;
    freeCamera.panY = panY;
  }
}

export function buildSceneCamera(board, freeCamera, progress, screenWidth, screenHeight) {
  const { width, height, floorLevel, maxLevel } = board;
  const turn = smoothStep(0.23, 1, progress);
  const heightScale = smoothStep(0.04, 0.88, progress) * HEIGHT_PER_LEVEL;
  // 固定采用透视投影（随立体转角平滑生效）
  const perspectiveStrength = smoothStep(0, 1, turn);
  // 俯视显示底图，切成立体时随动画渐隐隐藏
  const textureOpacity = 1 - smoothStep(0.08, 0.91, progress);
  // 立体光照与边缘薄雾常驻开启（随立体过渡渐入）
  const lightStrength = smoothStep(0.17, 0.87, progress);
  const fogStrength = smoothStep(0.25, 0.95, progress);

  const defaultPivot = [width / 2, height / 2, 0];
  const framing = viewProjection(board, DEFAULT_CAMERA.yaw * turn, DEFAULT_CAMERA.pitch * turn, perspectiveStrength, defaultPivot);

  const pivot = [
    freeCamera.focusX,
    freeCamera.focusY,
    freeCamera.focusZ * heightScale,
  ];
  const view = viewProjection(board, freeCamera.yaw * turn, freeCamera.pitch * turn, perspectiveStrength, pivot);

  const bounds = quad(framing.project, 0, 0, floorLevel * heightScale, width, height);
  if (maxLevel !== floorLevel && heightScale > 0) {
    bounds.push(...quad(framing.project, 0, 0, maxLevel * heightScale, width, height));
  }
  const minX = Math.min(...bounds.map(p => p[0]));
  const maxX = Math.max(...bounds.map(p => p[0]));
  const minY = Math.min(...bounds.map(p => p[1]));
  const maxY = Math.max(...bounds.map(p => p[1]));
  const marginX = screenWidth < 520 ? 18 : 44;
  const marginY = screenHeight < 520 ? 44 : 88;
  const fit = Math.min(
    Math.max(100, screenWidth - marginX * 2) / Math.max(0.001, maxX - minX),
    Math.max(100, screenHeight - marginY * 2) / Math.max(0.001, maxY - minY),
  );
  const scale = fit * freeCamera.zoom;

  // 默认构图略微居中偏上，留出底部状态栏的呼吸空间
  const anchorX = screenWidth / 2;
  const anchorY = screenHeight * 0.47;
  keepMapOnScreen(board, freeCamera, screenWidth, screenHeight, view, scale, anchorX, anchorY);
  const centerX = anchorX + freeCamera.panX;
  const centerY = anchorY + freeCamera.panY;
  const [fx, fy] = view.facing;

  return {
    progress,
    turn,
    heightScale,
    perspectiveStrength,
    textureOpacity,
    lightStrength,
    fogStrength,
    view,
    fit,
    screen: [centerX, centerY, scale],
    screenWidth,
    screenHeight,
    depth(x, y) {
      const tileY = y + 0.5;
      return view.eye
        ? -((x + 0.5 - view.eye[0]) ** 2 + (tileY - view.eye[1]) ** 2)
        : x * fx + tileY * fy;
    },
    seesWall({ a, dx, dy }) {
      if (turn === 0) return false;
      const [ex, ey] = view.eye ? [view.eye[0] - a[0], view.eye[1] - a[1]] : view.facing;
      return dx * ex + dy * ey > 0.0001;
    },
    project(x, y, z) {
      const [px, py, pScale, fragmentDepth] = view.project(x, y, z);
      return [centerX + scale * px, centerY + scale * py, pScale * scale, fragmentDepth];
    },
  };
}

export function pickTerrain(board, x, y, sceneCamera) {
  if (!board || !sceneCamera) return null;
  const { view, screen, heightScale } = sceneCamera;
  const { width, height, distance, floorLevel, maxLevel, tiles } = board;
  const [centerX, centerY, scale] = screen;
  const screenX = (x - centerX) / scale;
  const screenY = (y - centerY) / scale;
  const start = view.unproject(screenX, screenY, distance);
  const end = view.unproject(screenX, screenY, -distance);
  const direction = end.map((value, index) => value - start[index]);
  const limits = [[0, width], [0, height], [floorLevel * heightScale, maxLevel * heightScale]];
  const epsilon = 1e-7;
  let entry = 0;
  let exit = 1;

  for (let axis = 0; axis < 3; axis++) {
    const [min, max] = limits[axis];
    const delta = direction[axis];
    if (Math.abs(delta) < epsilon) {
      if (start[axis] < min - epsilon || start[axis] > max + epsilon) return null;
      continue;
    }
    const a = (min - start[axis]) / delta;
    const b = (max - start[axis]) / delta;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (entry > exit + epsilon) return null;
  }

  const inside = Math.min(entry + epsilon, exit);
  let cellX = clamp(Math.floor(start[0] + inside * direction[0]), 0, width - 1);
  let cellY = clamp(Math.floor(start[1] + inside * direction[1]), 0, height - 1);
  const stepX = Math.abs(direction[0]) < epsilon ? 0 : Math.sign(direction[0]);
  const stepY = Math.abs(direction[1]) < epsilon ? 0 : Math.sign(direction[1]);
  const strideX = stepX ? Math.abs(1 / direction[0]) : Infinity;
  const strideY = stepY ? Math.abs(1 / direction[1]) : Infinity;
  let nextX = (cellX + Number(stepX > 0) - start[0]) * stepX * strideX;
  let nextY = (cellY + Number(stepY > 0) - start[1]) * stepY * strideY;
  if (!stepX) nextX = Infinity;
  if (!stepY) nextY = Infinity;

  while (cellX >= 0 && cellX < width && cellY >= 0 && cellY < height && entry <= exit + epsilon) {
    const tile = tiles[cellY * width + cellX];
    const next = Math.min(nextX, nextY, exit);
    const lowZ = start[2] + Math.min(direction[2] * entry, direction[2] * next);
    if (lowZ <= tile.renderLevel * heightScale + epsilon) return tile;
    if (next >= exit) break;
    entry = next;
    if (nextX <= next + epsilon) {
      cellX += stepX;
      nextX += strideX;
    }
    if (nextY <= next + epsilon) {
      cellY += stepY;
      nextY += strideY;
    }
  }
  return null;
}
