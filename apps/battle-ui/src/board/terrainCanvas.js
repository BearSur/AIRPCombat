import { quad, smoothStep } from './camera.js';
import { TERRAIN_BASE, faceLight, rgba } from './terrainWebgl.js';

const OVERLAY_CELL_PIXELS = 120;
const CONTACT_PIXELS = 48;

export function createCanvasTerrain(canvas) {
  const ctx = canvas.getContext('2d');
  const heightOverlays = new Map();
  const contactOverlays = new Map();
  let hitFaces = [];

  function heightOverlay(level, style) {
    const cached = heightOverlays.get(level);
    if (cached) return cached;
    const tile = document.createElement('canvas');
    tile.width = tile.height = OVERLAY_CELL_PIXELS;
    const overlay = tile.getContext('2d');
    overlay.fillStyle = style.fill;
    overlay.fillRect(0, 0, tile.width, tile.height);
    overlay.lineWidth = 2;
    overlay.strokeStyle = style.border;
    overlay.strokeRect(1, 1, tile.width - 2, tile.height - 2);
    heightOverlays.set(level, tile);
    return tile;
  }

  function contactOverlay(contact) {
    const key = contact.join(',');
    if (contactOverlays.has(key)) return contactOverlays.get(key);
    const tile = document.createElement('canvas');
    const size = CONTACT_PIXELS;
    const depth = size * 0.36;
    tile.width = tile.height = size;
    const context = tile.getContext('2d');
    const edges = [
      { line: [0, 0, 0, depth], box: [0, 0, size, depth] },
      { line: [size, 0, size - depth, 0], box: [size - depth, 0, depth, size] },
      { line: [0, size, 0, size - depth], box: [0, size - depth, size, depth] },
      { line: [0, 0, depth, 0], box: [0, 0, depth, size] },
    ];
    for (let i = 0; i < edges.length; i++) {
      if (!contact[i]) continue;
      const gradient = context.createLinearGradient(...edges[i].line);
      gradient.addColorStop(0, `rgba(0, 0, 0, ${contact[i]})`);
      gradient.addColorStop(1, 'transparent');
      context.fillStyle = gradient;
      context.fillRect(...edges[i].box);
    }
    contactOverlays.set(key, tile);
    return tile;
  }

  function path(points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
  }

  function fill(color, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function shadeCurrentPath(brightness, strength) {
    const difference = (brightness - 1) * strength;
    if (difference < 0) fill('#000', -difference);
    else if (difference > 0) fill('#fff', difference * 0.55);
  }

  function line(color, width = 1, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function imagePatch(source, points, sx, sy, sw, sh, projected) {
    if (!source) return;
    const [a, b, c, d] = points;
    function blit(origin, right, down) {
      ctx.transform(right[0] - origin[0], right[1] - origin[1], down[0] - origin[0], down[1] - origin[1], origin[0], origin[1]);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, 1, 1);
    }
    ctx.save();
    if (projected) {
      path([a, b, d]);
      ctx.clip();
    }
    blit(a, b, d);
    ctx.restore();

    if (projected) {
      ctx.save();
      path([c, d, b]);
      ctx.clip();
      ctx.translate(c[0], c[1]);
      ctx.transform(c[0] - d[0], c[1] - d[1], c[0] - b[0], c[1] - b[1], 0, 0);
      ctx.drawImage(source, sx, sy, sw, sh, -1, -1, 1, 1);
      ctx.restore();
    }
  }

  function clipReveals(points, level, reveals, w, h) {
    let clips = 0;
    for (const { position, renderLevel, opening } of reveals) {
      if (level <= renderLevel || points.every(point => point[3] >= position[3])) continue;
      const [x] = position;
      const { y, radius } = opening;
      const verticalRadius = radius * 1.15;
      if (points.every(point => point[0] < x - radius) || points.every(point => point[0] > x + radius)
        || points.every(point => point[1] < y - verticalRadius) || points.every(point => point[1] > y + verticalRadius)) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.ellipse(x, y, radius, verticalRadius, 0, 0, 2 * Math.PI);
      ctx.clip('evenodd');
      clips++;
    }
    return clips;
  }

  function foggedWallGradient(board, points, side, alpha, light, fogStrength) {
    const [topA, topB, bottomB, bottomA] = points;
    const nx = topB[1] - topA[1];
    const ny = topA[0] - topB[0];
    const topX = (topA[0] + topB[0]) / 2;
    const topY = (topA[1] + topB[1]) / 2;
    const dx = (bottomA[0] + bottomB[0]) / 2 - topX;
    const dy = (bottomA[1] + bottomB[1]) / 2 - topY;
    const depth = (dx * nx + dy * ny) / (nx * nx + ny * ny);
    if (!Number.isFinite(depth) || Math.abs(depth) < 1e-6) return null;
    const gradient = ctx.createLinearGradient(topX, topY, topX + depth * nx, topY + depth * ny);
    const wallColor = rgba(side.dark ? TERRAIN_BASE.wallShadow : TERRAIN_BASE.wall);
    const tint = side.tint ? rgba(side.tint.fill) : [0, 0, 0, 0];
    const tintAlpha = tint[3] * alpha * (side.dark ? 0.50 : 0.76);
    const brightness = 1 + (faceLight(side.dx, side.dy, 0) - 1) * light;
    const surface = wallColor.slice(0, 3).map((value, i) => (value * (1 - tintAlpha) + tint[i] * tintAlpha) * brightness);
    const fogColor = rgba(TERRAIN_BASE.fog);
    for (let i = 0; i <= 6; i++) {
      const position = i / 6;
      const level = side.top + (side.bottom - side.top) * position;
      const fog = fogStrength * (1 - smoothStep(board.floorLevel, board.fogTop, level));
      const channels = surface.map((value, index) => Math.round(255 * (value + (fogColor[index] - value) * fog * 0.55)));
      gradient.addColorStop(position, `rgba(${channels.join(',')},${(1 - fog * 0.97).toFixed(3)})`);
    }
    return gradient;
  }

  function clearCaches() {
    contactOverlays.clear();
    hitFaces = [];
  }

  function draw(board, scene, options, reveals, texture, w, h, dpr) {
    const pixelWidth = Math.round(w * dpr);
    const pixelHeight = Math.round(h * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { heightScale, perspectiveStrength, textureOpacity, lightStrength, fogStrength, depth, seesWall, project } = scene;
    const { width, height, tiles } = board;
    const usePerspective = perspectiveStrength > 0.0001;
    const alpha = options.alpha;
    const showGrid = options.grid;
    const baseImage = texture?.complete && texture.naturalWidth ? texture : null;
    const sourceWidth = baseImage ? baseImage.naturalWidth / width : 0;
    const sourceHeight = baseImage ? baseImage.naturalHeight / height : 0;
    const orderedTiles = [...tiles].sort((a, b) => depth(a.x, a.y) - depth(b.x, b.y));
    const floor = quad(project, 0, 0, 0, width, height);
    const topTexture = textureOpacity > 0;
    const wholeTexture = !usePerspective && topTexture && heightScale === 0;

    if (board.floorLevel === 0 || heightScale === 0) {
      path(floor);
      ctx.save();
      ctx.shadowColor = 'rgba(4, 11, 8, .68)';
      ctx.shadowBlur = 19;
      ctx.shadowOffsetY = 10;
      fill(TERRAIN_BASE.floor);
      ctx.restore();
    }

    if (wholeTexture && baseImage) {
      imagePatch(baseImage, floor, 0, 0, baseImage.naturalWidth, baseImage.naturalHeight, false);
    }

    hitFaces = [];
    for (const tile of orderedTiles) {
      const { x, y, level, renderLevel, style, contact } = tile;
      const z = renderLevel * heightScale;
      const top = quad(project, x, y, z);

      if (heightScale > 0) {
        for (const side of tile.walls) {
          if (!seesWall(side)) continue;
          const upper = side.top * heightScale;
          const lower = side.bottom * heightScale;
          const points = [project(...side.a, upper), project(...side.b, upper), project(...side.b, lower), project(...side.a, lower)];
          const clips = clipReveals(points, side.top, reveals, w, h);
          path(points);
          const light = lightStrength * (side.exterior ? 0.72 : 1);
          const fog = side.exterior && fogStrength > 0 && side.bottom < board.fogTop
            ? foggedWallGradient(board, points, side, alpha, light, fogStrength)
            : null;
          if (fog) {
            fill(fog);
          } else {
            fill(side.dark ? TERRAIN_BASE.wallShadow : TERRAIN_BASE.wall);
            if (side.tint) fill(side.tint.fill, alpha * (side.dark ? 0.50 : 0.76));
            shadeCurrentPath(faceLight(side.dx, side.dy, 0), light);
          }
          if (showGrid && !side.exterior) {
            line(TERRAIN_BASE.grid, 0.75);
            ctx.beginPath();
            for (let stepLevel = Math.floor(side.bottom) + 1; stepLevel < side.top; stepLevel++) {
              const stepZ = stepLevel * heightScale;
              const [ax, ay] = project(...side.a, stepZ);
              const [bx, by] = project(...side.b, stepZ);
              ctx.moveTo(ax, ay);
              ctx.lineTo(bx, by);
            }
            line(TERRAIN_BASE.grid, 0.95);
          }
          for (let i = 0; i < clips; i++) ctx.restore();
          hitFaces.push({ points, tile });
        }
      }

      const clips = clipReveals(top, renderLevel, reveals, w, h);
      const tileBase = level === 0 ? TERRAIN_BASE.ground : TERRAIN_BASE.raised;
      if (topTexture && !wholeTexture) {
        path(top);
        fill(textureOpacity === 1 ? TERRAIN_BASE.texture : tileBase);
        if (baseImage) {
          ctx.globalAlpha = textureOpacity;
          imagePatch(baseImage, top, x * sourceWidth, y * sourceHeight, sourceWidth, sourceHeight, usePerspective);
          ctx.globalAlpha = 1;
        }
      } else if (textureOpacity === 0) {
        path(top);
        fill(tileBase);
      }

      path(top);
      if (showGrid && alpha > 0) {
        ctx.globalAlpha = alpha;
        imagePatch(heightOverlay(level, style), top, 0, 0, OVERLAY_CELL_PIXELS, OVERLAY_CELL_PIXELS, usePerspective);
        ctx.globalAlpha = 1;
      } else if (alpha > 0) {
        fill(style.fill, alpha);
      }
      if (lightStrength > 0) {
        path(top);
        shadeCurrentPath(faceLight(0, 0, 1), lightStrength);
        if (contact.some(strength => strength > 0)) {
          ctx.globalAlpha = lightStrength;
          imagePatch(contactOverlay(contact), top, 0, 0, CONTACT_PIXELS, CONTACT_PIXELS, usePerspective);
          ctx.globalAlpha = 1;
        }
      }
      if (showGrid && alpha < 0.12) {
        path(top);
        line(TERRAIN_BASE.grid, 0.7, 1 - alpha / 0.12);
      }
      for (let i = 0; i < clips; i++) ctx.restore();
      hitFaces.push({ points: top, tile });
    }
  }

  function pickFace(x, y) {
    for (let index = hitFaces.length - 1; index >= 0; index--) {
      const { points, tile } = hitFaces[index];
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[j];
        if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      }
      if (inside) return tile;
    }
    return null;
  }

  return { draw, pickFace, clearCaches };
}
