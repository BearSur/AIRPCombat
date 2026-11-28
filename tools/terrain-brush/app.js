(() => {
  'use strict';

  const CELL_BASE_WIDTH = 60;
  const HEIGHT_MAP_K = 4;
  const MAX_HISTORY = 80;
  const DRAFT_STORAGE_KEY = 'airpcombat.terrainBrush.draft.v1';

  const $ = selector => document.querySelector(selector);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
  const normalizeHeight = value => {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    const rounded = Math.round(num * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  };
  const formatHeight = height => {
    const rounded = normalizeHeight(height);
    if (rounded === 0) return '0';
    return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`;
  };
  const gcd = (a, b) => {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  };

  function splitFileName(rawPath, fallbackStem = 'map_custom', fallbackExt = '.png') {
    const base = String(rawPath || '').trim().split(/[\\/]/).pop() || '';
    const match = base.match(/^(.*?)(\.[a-zA-Z0-9]{2,5})$/);
    if (match && match[1]) {
      return { stem: match[1], ext: match[2].toLowerCase() };
    }
    return { stem: base || fallbackStem, ext: fallbackExt };
  }

  function sanitizeFileStem(raw, fallback = 'map_custom') {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/^\.+|\.+$/g, '');
    return cleaned || fallback;
  }

  // ============ 零依赖纯前端 ZIP 打包器 (Store, 支持 UTF-8 文件名) ============
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZipBlob(entries) {
    const encoder = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const dataBytes = entry.data instanceof Uint8Array
        ? entry.data
        : encoder.encode(String(entry.data));
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      localParts.push(localHeader, dataBytes);
      centralParts.push(centralHeader);
      offset += localHeader.length + size;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  // DOM 引用
  const appEl = $('#app');
  const modeBadgeEl = $('#mode-badge');
  const viewportEl = $('#viewport');
  const worldEl = $('#world');
  const mapImgEl = $('#map-img');
  const emptyMapEl = $('#empty-map');
  const dropBannerEl = $('#drop-banner');
  const heatmapCanvas = $('#heatmap-canvas');
  const gridCanvas = $('#grid-canvas');
  const labelCanvas = $('#label-canvas');
  const previewCanvas = $('#preview-canvas');

  const openProjectBtn = $('#btn-open-project');
  const newMapBtn = $('#btn-new-map');
  const sourceBannerEl = $('#source-banner');
  const sourceStatusEl = $('#source-status');
  const fileInput = $('#file-input');
  const imageMetaEl = $('#image-meta');
  const gridWidthInput = $('#grid-width');
  const gridHeightInput = $('#grid-height');
  const brushStepInput = $('#brush-step');
  const targetHeightInput = $('#target-height');
  const brushOptionsEl = $('#brush-options');
  const heatmapOpacityInput = $('#heatmap-opacity');
  const heatmapOpacityVal = $('#heatmap-opacity-val');
  const gridOpacityInput = $('#grid-opacity');
  const gridOpacityVal = $('#grid-opacity-val');
  const panSensitivityInput = $('#pan-sensitivity');
  const panSensitivityVal = $('#pan-sensitivity-val');

  const undoBtn = $('#btn-undo');
  const redoBtn = $('#btn-redo');
  const panToggleBtn = $('#btn-pan-toggle');
  const zoomReadoutEl = $('#zoom-readout');
  const cursorStatusEl = $('#cursor-status');
  const statsSummaryEl = $('#stats-summary');
  const heightBreakdownEl = $('#height-breakdown');
  const toggleRightBtn = $('#btn-toggle-right');

  const metaIdInput = $('#meta-id');
  const metaTitleInput = $('#meta-title');
  const metaFileNameInput = $('#meta-filename');
  const metaExtEl = $('#meta-ext');
  const resolvedPathHintEl = $('#resolved-path-hint');
  const metaAspectInput = $('#meta-aspect');
  const metaDescInput = $('#meta-desc');

  const projectConnTagEl = $('#project-conn-tag');
  const projectExportHintEl = $('#project-export-hint');
  const rebuildCheckInput = $('#chk-rebuild-tavern');
  const saveProjectBtn = $('#btn-save-project');
  const downloadZipBtn = $('#btn-download-zip');
  const exportOutputEl = $('#export-output');
  const copyToastEl = $('#copy-toast');
  const importInputEl = $('#import-input');
  const importToastEl = $('#import-toast');

  const projectModalEl = $('#project-modal');
  const projectMapListEl = $('#project-map-list');

  // 编辑器状态
  const state = {
    width: 18,
    height: 27,
    heights: [],
    meta: {
      id: 'forestPath',
      title: '林间小道',
      description: '一处林间小道。',
      fileStem: 'map_forestPath',
      fileExt: '.png',
      aspectExpr: '1080 / 1620',
    },
    project: {
      connected: false,
      maps: [],
      editingId: null, // 若正在编辑项目里的已有地图，记录原 ID
      originalImage: null, // 原项目地图的 image 相对路径（用于未重新上传图片时保留或改名复制）
    },
    image: {
      url: '',
      objectUrl: null,
      file: null, // 本地新导入的 File 对象
      naturalWidth: 1080,
      naturalHeight: 1620,
      loaded: false,
    },
    action: 'raise',
    tool: 'brush',
    lastDrawTool: 'brush',
    step: 1,
    targetHeight: 1,
    brushSize: 1,
    brushShape: 'square',
    heatmapOpacity: 0.68,
    gridOpacity: 0.28,
    panSensitivity: 0.55,
    labelMode: 'nonzero',
    exportFormat: 'json',
    cam: { x: 0, y: 0, scale: 1 },
    hoverCell: null,
    spaceHeld: false,
    pan: null,
    stroke: null,
    undoStack: [],
    redoStack: [],
  };

  let worldWidthPx = 1080;
  let worldHeightPx = 1620;
  let cellWidthPx = CELL_BASE_WIDTH;
  let cellHeightPx = CELL_BASE_WIDTH;
  let toastTimer = null;

  function getResolvedImageFileName() {
    const ext = state.meta.fileExt || '.png';
    const raw = String(state.meta.fileStem || '').trim();
    const stripped = raw.toLowerCase().endsWith(ext.toLowerCase())
      ? raw.slice(0, -ext.length)
      : raw;
    return `${sanitizeFileStem(stripped, 'map_custom')}${ext}`;
  }

  function getResolvedImagePath() {
    return `assets/maps/${getResolvedImageFileName()}`;
  }

  // ============ 数据工具 ============
  function createZeroGrid(width, height) {
    return Array.from({ length: height }, () => Array(width).fill(0));
  }

  function cloneGrid(grid) {
    return grid.map(row => row.slice());
  }

  function captureSnapshot() {
    return {
      width: state.width,
      height: state.height,
      heights: cloneGrid(state.heights),
    };
  }

  function restoreSnapshot(snap) {
    state.width = snap.width;
    state.height = snap.height;
    state.heights = cloneGrid(snap.heights);
    gridWidthInput.value = String(state.width);
    gridHeightInput.value = String(state.height);
    updateWorldGeometry();
    renderAll();
    updateExportAndStats();
    saveDraftSoon();
  }

  function pushUndo(snapshot) {
    state.undoStack.push(snapshot);
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    state.redoStack.length = 0;
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = state.undoStack.length === 0;
    redoBtn.disabled = state.redoStack.length === 0;
    undoBtn.title = `撤销 (${state.undoStack.length}) [Ctrl/Cmd+Z]`;
    redoBtn.title = `重做 (${state.redoStack.length}) [Ctrl/Cmd+Shift+Z]`;
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(captureSnapshot());
    restoreSnapshot(state.undoStack.pop());
    updateHistoryButtons();
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(captureSnapshot());
    restoreSnapshot(state.redoStack.pop());
    updateHistoryButtons();
  }

  function inBounds(x, y) {
    return x >= 0 && y >= 0 && x < state.width && y < state.height;
  }

  function cellHeightAt(x, y) {
    return inBounds(x, y) ? state.heights[y][x] : 0;
  }

  function parseAspectRatio(expr, fallback = 1080 / 1620) {
    const trimmed = String(expr || '').trim();
    if (!trimmed) return fallback;
    const divMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (divMatch) {
      const a = Number(divMatch[1]);
      const b = Number(divMatch[2]);
      if (a > 0 && b > 0) return a / b;
    }
    const direct = Number(trimmed);
    if (Number.isFinite(direct) && direct > 0) return direct;
    return fallback;
  }

  function computeActionValue(current) {
    if (state.action === 'raise') return normalizeHeight(current + state.step);
    if (state.action === 'lower') return normalizeHeight(current - state.step);
    if (state.action === 'set') return normalizeHeight(state.targetHeight);
    return 0;
  }

  // ============ 复用 battle-ui 同款高度图配色与等高阶线渲染 ============
  function heightIntensity(height, k = HEIGHT_MAP_K) {
    const abs = Math.abs(height);
    return abs === 0 ? 0 : abs / (abs + k);
  }

  function heightCellColors(height) {
    const t = heightIntensity(height);
    if (height > 0) {
      const p = Math.pow(t, 0.62);
      const hue = 41 - 24 * p;
      const sat = 54 + 22 * p;
      const light = 62 - 14 * p;
      const alpha = 0.52 + 0.34 * p;
      return {
        kind: 'high',
        p,
        dot: `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%)`,
        fill: `hsla(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%, ${alpha.toFixed(3)})`,
        seam: `hsla(${(hue - 4).toFixed(1)}, ${(34 + 14 * p).toFixed(1)}%, ${(17 - 3 * p).toFixed(1)}%, ${(0.72 + 0.10 * p).toFixed(3)})`,
        rim: `hsla(${(hue + 5).toFixed(1)}, 68%, ${(84 - 6 * p).toFixed(1)}%, ${(0.44 + 0.24 * p).toFixed(3)})`,
        ridge: `hsla(${(hue + 6).toFixed(1)}, 78%, 85%, 1)`,
      };
    }
    if (height < 0) {
      const p = Math.pow(t, 0.62);
      const hue = 198 + 20 * p;
      const sat = 44 + 22 * p;
      const light = 57 - 17 * p;
      const alpha = 0.52 + 0.34 * p;
      return {
        kind: 'low',
        p,
        dot: `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%)`,
        fill: `hsla(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%, ${alpha.toFixed(3)})`,
        seam: `hsla(${(hue + 4).toFixed(1)}, ${(34 + 14 * p).toFixed(1)}%, ${(14 - 3 * p).toFixed(1)}%, ${(0.74 + 0.10 * p).toFixed(3)})`,
        rim: `hsla(${(hue - 6).toFixed(1)}, 60%, ${(82 - 6 * p).toFixed(1)}%, ${(0.42 + 0.22 * p).toFixed(3)})`,
        ridge: `hsla(${(hue - 5).toFixed(1)}, 70%, 84%, 1)`,
      };
    }
    return {
      kind: 'ground',
      p: 0,
      dot: 'hsl(38, 20%, 64%)',
      fill: 'hsla(38, 20%, 64%, 0.18)',
      seam: 'hsla(32, 18%, 16%, 0.44)',
      rim: 'hsla(40, 34%, 86%, 0.24)',
      ridge: 'hsla(38, 28%, 86%, 1)',
    };
  }

  function traceRoundedStepPath(ctx, x, y, width, height, radius, sides) {
    const [top, right, bottom, left] = sides;
    if (!top && !right && !bottom && !left) return false;
    const x0 = x;
    const x1 = x + width;
    const y0 = y;
    const y1 = y + height;
    const r = Math.min(radius, width / 2, height / 2);

    ctx.beginPath();
    if (top && right && bottom && left) {
      ctx.roundRect(x0, y0, width, height, r);
      return true;
    }

    const tipAngle = 0.49;
    const moveArc = (cx, cy, startAngle, endAngle) => {
      ctx.moveTo(cx + Math.cos(startAngle) * r, cy + Math.sin(startAngle) * r);
      ctx.arc(cx, cy, r, startAngle, endAngle);
    };
    const start = sides.findIndex((active, index) => active && !sides[(index + 3) % 4]);
    for (let offset = 0; offset < 4; offset++) {
      const side = (start + offset) % 4;
      if (!sides[side]) continue;
      const prev = sides[(side + 3) % 4];
      const next = sides[(side + 1) % 4];
      if (side === 0) {
        if (!prev) moveArc(x0 + r, y0 + r, -Math.PI / 2 - tipAngle, -Math.PI / 2);
        ctx.lineTo(x1 - r, y0);
        ctx.arc(x1 - r, y0 + r, r, -Math.PI / 2, next ? 0 : -Math.PI / 2 + tipAngle);
      } else if (side === 1) {
        if (!prev) moveArc(x1 - r, y0 + r, -tipAngle, 0);
        ctx.lineTo(x1, y1 - r);
        ctx.arc(x1 - r, y1 - r, r, 0, next ? Math.PI / 2 : tipAngle);
      } else if (side === 2) {
        if (!prev) moveArc(x1 - r, y1 - r, Math.PI / 2 - tipAngle, Math.PI / 2);
        ctx.lineTo(x0 + r, y1);
        ctx.arc(x0 + r, y1 - r, r, Math.PI / 2, next ? Math.PI : Math.PI / 2 + tipAngle);
      } else {
        if (!prev) moveArc(x0 + r, y1 - r, Math.PI - tipAngle, Math.PI);
        ctx.lineTo(x0, y0 + r);
        ctx.arc(x0 + r, y0 + r, r, Math.PI, next ? Math.PI * 1.5 : Math.PI + tipAngle);
      }
    }
    return true;
  }

  // ============ 尺寸与相机 ============
  function updateWorldGeometry() {
    const aspect = state.image.loaded && state.image.naturalWidth > 0 && state.image.naturalHeight > 0
      ? state.image.naturalWidth / state.image.naturalHeight
      : parseAspectRatio(state.meta.aspectExpr, state.width / Math.max(1, state.height));

    worldWidthPx = Math.max(240, state.width * CELL_BASE_WIDTH);
    worldHeightPx = Math.max(240, Math.round(worldWidthPx / aspect));
    cellWidthPx = worldWidthPx / state.width;
    cellHeightPx = worldHeightPx / state.height;

    worldEl.style.width = `${worldWidthPx}px`;
    worldEl.style.height = `${worldHeightPx}px`;

    const scale = Math.min(2, 3600 / Math.max(worldWidthPx, worldHeightPx, 1));
    const canvasW = Math.max(1, Math.round(worldWidthPx * scale));
    const canvasH = Math.max(1, Math.round(worldHeightPx * scale));

    for (const canvas of [heatmapCanvas, gridCanvas, labelCanvas, previewCanvas]) {
      canvas.width = canvasW;
      canvas.height = canvasH;
      canvas.dataset.scale = String(scale);
    }
  }

  function applyCamera() {
    worldEl.style.transform = `translate(${state.cam.x}px, ${state.cam.y}px) scale(${state.cam.scale})`;
    zoomReadoutEl.textContent = `${Math.round(state.cam.scale * 100)}%`;
  }

  function fitView() {
    const rect = viewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const padding = 36;
    const scale = Math.min(
      (rect.width - padding * 2) / worldWidthPx,
      (rect.height - padding * 2) / worldHeightPx,
      1.6,
    );
    state.cam.scale = clamp(scale, 0.12, 4);
    state.cam.x = Math.round((rect.width - worldWidthPx * state.cam.scale) / 2);
    state.cam.y = Math.round((rect.height - worldHeightPx * state.cam.scale) / 2);
    applyCamera();
  }

  function zoomAround(clientX, clientY, factor) {
    const rect = viewportEl.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const oldScale = state.cam.scale;
    const nextScale = clamp(oldScale * factor, 0.12, 5);
    if (nextScale === oldScale) return;
    const ratio = nextScale / oldScale;
    state.cam.x = px - (px - state.cam.x) * ratio;
    state.cam.y = py - (py - state.cam.y) * ratio;
    state.cam.scale = nextScale;
    applyCamera();
  }

  function cellFromClientPoint(clientX, clientY) {
    const rect = viewportEl.getBoundingClientRect();
    const worldX = (clientX - rect.left - state.cam.x) / state.cam.scale;
    const worldY = (clientY - rect.top - state.cam.y) / state.cam.scale;
    if (worldX < 0 || worldY < 0 || worldX >= worldWidthPx || worldY >= worldHeightPx) return null;
    const x = clamp(Math.floor(worldX / cellWidthPx), 0, state.width - 1);
    const y = clamp(Math.floor(worldY / cellHeightPx), 0, state.height - 1);
    return { x, y };
  }

  // ============ 渲染各层 ============
  function renderHeatmap() {
    heatmapCanvas.style.opacity = String(state.heatmapOpacity);
    const ctx = heatmapCanvas.getContext('2d');
    if (!ctx) return;

    const canvasW = heatmapCanvas.width;
    const canvasH = heatmapCanvas.height;
    const scale = Number(heatmapCanvas.dataset.scale) || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    if (state.heatmapOpacity <= 0) return;

    const colX = Array.from({ length: state.width + 1 }, (_, x) => Math.round(x * cellWidthPx * scale));
    const rowY = Array.from({ length: state.height + 1 }, (_, y) => Math.round(y * cellHeightPx * scale));
    const styles = new Map();
    const styleFor = h => {
      let cached = styles.get(h);
      if (!cached) {
        cached = heightCellColors(h);
        styles.set(h, cached);
      }
      return cached;
    };

    const cellMinPx = Math.min(cellWidthPx, cellHeightPx) * scale;
    const insetPx = Math.max(1.2, Math.round(cellMinPx * 0.036 * 2) / 2);
    const rimWidth = Math.max(1, 0.95 * scale);
    const rimHalf = rimWidth / 2;
    const ridgeShadowWidth = Math.max(2.2, 2.6 * scale);
    const ridgeWidth = Math.max(1.3, 1.55 * scale);

    const seamPath = new Path2D();
    seamPath.rect(0, 0, canvasW, canvasH);
    const cells = [];
    for (let y = 0; y < state.height; y++) {
      const y0 = rowY[y];
      const hPx = rowY[y + 1] - y0;
      for (let x = 0; x < state.width; x++) {
        const x0 = colX[x];
        const wPx = colX[x + 1] - x0;
        const tx = x0 + insetPx;
        const ty = y0 + insetPx;
        const tw = Math.max(2, wPx - insetPx * 2);
        const th = Math.max(2, hPx - insetPx * 2);
        const r = Math.min(tw, th) * 0.21;
        const h = state.heights[y][x];
        const style = styleFor(h);
        seamPath.roundRect(tx + 0.5, ty + 0.5, Math.max(1, tw - 1), Math.max(1, th - 1), Math.max(1, r - 0.5));
        cells.push({ x, y, x0, y0, wPx, hPx, tx, ty, tw, th, r, h, style });
      }
    }

    ctx.save();
    ctx.clip(seamPath, 'evenodd');
    for (const cell of cells) {
      if (cell.h === 0) continue;
      ctx.fillStyle = cell.style.seam;
      ctx.fillRect(cell.x0, cell.y0, cell.wPx, cell.hPx);
    }
    ctx.restore();

    ctx.lineWidth = rimWidth;
    ctx.lineJoin = 'round';
    for (const cell of cells) {
      if (cell.h === 0) continue;
      const { tx, ty, tw, th, r, style } = cell;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, r);
      ctx.fillStyle = style.fill;
      ctx.fill();

      const grad = ctx.createLinearGradient(tx, ty, tx, ty + th);
      if (style.kind === 'high') {
        grad.addColorStop(0, 'rgba(255, 248, 228, 0.24)');
        grad.addColorStop(0.46, 'rgba(255, 248, 228, 0)');
        grad.addColorStop(1, 'rgba(24, 14, 6, 0.18)');
      } else {
        grad.addColorStop(0, 'rgba(6, 12, 22, 0.28)');
        grad.addColorStop(0.52, 'rgba(6, 12, 22, 0)');
        grad.addColorStop(1, 'rgba(196, 232, 255, 0.14)');
      }
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.roundRect(tx + rimHalf, ty + rimHalf, Math.max(1, tw - rimWidth), Math.max(1, th - rimWidth), Math.max(1, r - rimHalf));
      ctx.strokeStyle = style.rim;
      ctx.stroke();
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const cell of cells) {
      const { x, y, tx, ty, tw, th, r, h, style } = cell;
      const neighbors = [
        y > 0 ? state.heights[y - 1][x] : h,
        x + 1 < state.width ? state.heights[y][x + 1] : h,
        y + 1 < state.height ? state.heights[y + 1][x] : h,
        x > 0 ? state.heights[y][x - 1] : h,
      ];
      const steps = neighbors.map(neighbor => h > neighbor);
      if (!steps.some(Boolean)) continue;

      const maxDrop = Math.max(...neighbors.map(neighbor => Math.max(0, h - neighbor)));
      const dropFactor = Math.pow(maxDrop / (maxDrop + 2.5), 0.55);
      const pad = rimWidth * 0.7;
      if (!traceRoundedStepPath(ctx, tx + pad, ty + pad, Math.max(2, tw - pad * 2), Math.max(2, th - pad * 2), Math.max(1, r - pad), steps)) {
        continue;
      }

      ctx.save();
      ctx.globalAlpha = 0.28 + 0.24 * dropFactor;
      ctx.lineWidth = ridgeShadowWidth;
      ctx.strokeStyle = '#120c06';
      ctx.stroke();

      ctx.globalAlpha = 0.58 + 0.34 * dropFactor;
      ctx.lineWidth = ridgeWidth;
      ctx.strokeStyle = style.ridge;
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderGrid() {
    gridCanvas.style.opacity = String(state.gridOpacity);
    const ctx = gridCanvas.getContext('2d');
    if (!ctx) return;
    const canvasW = gridCanvas.width;
    const canvasH = gridCanvas.height;
    const scale = Number(gridCanvas.dataset.scale) || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);
    if (state.gridOpacity <= 0) return;

    ctx.strokeStyle = 'rgba(235, 225, 203, 0.9)';
    ctx.lineWidth = Math.max(1, scale * 0.85);
    ctx.beginPath();
    for (let x = 0; x <= state.width; x++) {
      const px = Math.round(x * cellWidthPx * scale) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, canvasH);
    }
    for (let y = 0; y <= state.height; y++) {
      const py = Math.round(y * cellHeightPx * scale) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(canvasW, py);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(217, 181, 108, 0.95)';
    ctx.lineWidth = Math.max(1.4, scale * 1.3);
    ctx.beginPath();
    for (let x = 5; x < state.width; x += 5) {
      const px = Math.round(x * cellWidthPx * scale) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, canvasH);
    }
    for (let y = 5; y < state.height; y += 5) {
      const py = Math.round(y * cellHeightPx * scale) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(canvasW, py);
    }
    ctx.stroke();
  }

  function renderLabels() {
    const ctx = labelCanvas.getContext('2d');
    if (!ctx) return;
    const canvasW = labelCanvas.width;
    const canvasH = labelCanvas.height;
    const scale = Number(labelCanvas.dataset.scale) || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    if (state.labelMode === 'off') return;
    if (state.labelMode === 'hover' && !state.hoverCell) return;

    const minCell = Math.min(cellWidthPx, cellHeightPx) * scale;
    const fontSize = clamp(Math.round(minCell * 0.34), 10, 26);
    ctx.font = `700 ${fontSize}px "Iowan Old Style", Palatino, Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const drawLabel = (x, y, h, alpha = 1) => {
      const cx = (x + 0.5) * cellWidthPx * scale;
      const cy = (y + 0.5) * cellHeightPx * scale;
      const text = formatHeight(h);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2.5, fontSize * 0.22);
      ctx.strokeStyle = 'rgba(11, 9, 7, 0.88)';
      ctx.strokeText(text, cx, cy);
      ctx.fillStyle = h > 0 ? '#fff0c8' : h < 0 ? '#cceeff' : 'rgba(235, 225, 203, 0.72)';
      ctx.fillText(text, cx, cy);
      ctx.restore();
    };

    if (state.labelMode === 'hover') {
      const { x: hx, y: hy } = state.hoverCell;
      const radius = 2;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const distSq = dx * dx + dy * dy;
          if (distSq > radius * radius) continue;
          const x = hx + dx;
          const y = hy + dy;
          if (!inBounds(x, y)) continue;
          const alpha = distSq === 0 ? 1 : distSq >= radius * radius ? 0.65 : 0.85;
          drawLabel(x, y, state.heights[y][x], alpha);
        }
      }
      return;
    }

    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const h = state.heights[y][x];
        if (state.labelMode === 'nonzero' && h === 0) continue;
        drawLabel(x, y, h, h === 0 ? 0.55 : 0.96);
      }
    }
  }

  function getBrushFootprint(cx, cy) {
    const size = state.brushSize;
    const minOff = -Math.floor((size - 1) / 2);
    const maxOff = Math.ceil((size - 1) / 2);
    const radius = size / 2;
    const centerOff = (minOff + maxOff) / 2;
    const cells = [];

    for (let dy = minOff; dy <= maxOff; dy++) {
      for (let dx = minOff; dx <= maxOff; dx++) {
        if (state.brushShape === 'circle' && size > 1) {
          const dist = Math.hypot(dx - centerOff, dy - centerOff);
          if (dist > radius - 0.15) continue;
        }
        const x = cx + dx;
        const y = cy + dy;
        if (inBounds(x, y)) cells.push({ x, y });
      }
    }
    return cells;
  }

  function getRectCells(a, b) {
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    const cells = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (inBounds(x, y)) cells.push({ x, y });
      }
    }
    return { x0, y0, x1, y1, cells };
  }

  function renderPreview() {
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;
    const canvasW = previewCanvas.width;
    const canvasH = previewCanvas.height;
    const scale = Number(previewCanvas.dataset.scale) || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    if (!state.hoverCell || state.pan || state.spaceHeld || state.tool === 'pan') return;

    const strokeColor = state.action === 'lower'
      ? 'rgba(126, 200, 240, 0.95)'
      : state.action === 'erase'
        ? 'rgba(240, 130, 115, 0.95)'
        : 'rgba(248, 214, 132, 0.95)';
    const fillColor = state.action === 'lower'
      ? 'rgba(110, 184, 224, 0.22)'
      : state.action === 'erase'
        ? 'rgba(218, 92, 78, 0.22)'
        : 'rgba(217, 181, 108, 0.22)';

    if (state.stroke && state.stroke.type === 'rect') {
      const { x0, y0, x1, y1 } = getRectCells(state.stroke.startCell, state.hoverCell);
      const px = x0 * cellWidthPx * scale;
      const py = y0 * cellHeightPx * scale;
      const pw = (x1 - x0 + 1) * cellWidthPx * scale;
      const ph = (y1 - y0 + 1) * cellHeightPx * scale;
      ctx.fillStyle = fillColor;
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = Math.max(2, scale * 2);
      ctx.strokeRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, ph - 2));
      return;
    }

    const cells = state.tool === 'brush'
      ? getBrushFootprint(state.hoverCell.x, state.hoverCell.y)
      : [state.hoverCell];

    ctx.fillStyle = fillColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(1.6, scale * 1.5);
    for (const { x, y } of cells) {
      const px = x * cellWidthPx * scale;
      const py = y * cellHeightPx * scale;
      const pw = cellWidthPx * scale;
      const ph = cellHeightPx * scale;
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, ph - 2));
    }
  }

  function renderAll() {
    renderHeatmap();
    renderGrid();
    renderLabels();
    renderPreview();
  }

  // ============ 绘制逻辑 ============
  function applyToCell(x, y, visited) {
    if (!inBounds(x, y)) return false;
    const key = `${x},${y}`;
    if (visited && visited.has(key)) return false;
    if (visited) visited.add(key);

    const oldVal = state.heights[y][x];
    const nextVal = computeActionValue(oldVal);
    if (nextVal === oldVal) return false;
    state.heights[y][x] = nextVal;
    return true;
  }

  function paintLine(fromCell, toCell, visited) {
    let changed = false;
    let x0 = fromCell.x;
    let y0 = fromCell.y;
    const x1 = toCell.x;
    const y1 = toCell.y;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      for (const cell of getBrushFootprint(x0, y0)) {
        if (applyToCell(cell.x, cell.y, visited)) changed = true;
      }
      if (x0 === x1 && y0 === y1) break;
      const e2 = err * 2;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    return changed;
  }

  function floodFill(startCell) {
    const startHeight = cellHeightAt(startCell.x, startCell.y);
    const nextHeight = computeActionValue(startHeight);
    if (nextHeight === startHeight) return;

    const before = captureSnapshot();
    const queue = [startCell];
    const seen = new Set([`${startCell.x},${startCell.y}`]);
    let changed = false;

    while (queue.length) {
      const { x, y } = queue.shift();
      if (state.heights[y][x] !== startHeight) continue;
      state.heights[y][x] = nextHeight;
      changed = true;
      const neighbors = [
        { x: x + 1, y },
        { x: x - 1, y },
        { x, y: y + 1 },
        { x, y: y - 1 },
      ];
      for (const nb of neighbors) {
        if (!inBounds(nb.x, nb.y)) continue;
        const key = `${nb.x},${nb.y}`;
        if (seen.has(key)) continue;
        if (state.heights[nb.y][nb.x] === startHeight) {
          seen.add(key);
          queue.push(nb);
        }
      }
    }

    if (changed) {
      pushUndo(before);
      renderHeatmap();
      renderLabels();
      updateExportAndStats();
      saveDraftSoon();
    }
  }

  function pickHeightAt(cell, switchToSet = false) {
    const h = cellHeightAt(cell.x, cell.y);
    setTargetHeight(h);
    if (switchToSet) {
      setAction('set');
      if (state.tool === 'eyedropper') setTool('brush');
    }
    updateCursorStatus();
  }

  // ============ 底图导入 & 项目地图加载 ============
  function updateSourceBanner() {
    if (state.project.editingId) {
      sourceBannerEl.classList.add('is-project');
      sourceStatusEl.textContent = `正在编辑项目地图：${state.project.editingId}`;
      newMapBtn.hidden = false;
    } else {
      sourceBannerEl.classList.remove('is-project');
      sourceStatusEl.textContent = '新建地图（未关联已有项目条目）';
      newMapBtn.hidden = true;
    }
  }

  function loadImageUrl(url, { isObjectUrl = false, label = '', file = null, preserveAspect = false } = {}) {
    if (state.image.objectUrl && state.image.objectUrl !== url) {
      URL.revokeObjectURL(state.image.objectUrl);
      state.image.objectUrl = null;
    }
    if (isObjectUrl) state.image.objectUrl = url;
    state.image.file = file;

    if (!url) {
      state.image.url = '';
      state.image.loaded = false;
      mapImgEl.hidden = true;
      emptyMapEl.hidden = false;
      imageMetaEl.textContent = '支持点击导入或直接把图片拖到中间画布';
      updateWorldGeometry();
      fitView();
      renderAll();
      return;
    }

    const img = new Image();
    img.onload = () => {
      state.image.url = url;
      state.image.naturalWidth = img.naturalWidth;
      state.image.naturalHeight = img.naturalHeight;
      state.image.loaded = true;
      mapImgEl.src = url;
      mapImgEl.hidden = false;
      emptyMapEl.hidden = true;

      if (!preserveAspect) {
        const expr = `${img.naturalWidth} / ${img.naturalHeight}`;
        state.meta.aspectExpr = expr;
        metaAspectInput.value = expr;
      }
      const g = gcd(img.naturalWidth, img.naturalHeight);
      imageMetaEl.textContent = `${label ? `${label} · ` : ''}${img.naturalWidth}×${img.naturalHeight}（比例 ${img.naturalWidth / g}:${img.naturalHeight / g}）`;

      updateWorldGeometry();
      fitView();
      renderAll();
      updateExportAndStats();
      saveDraftSoon();
    };
    img.onerror = () => {
      state.image.loaded = false;
      mapImgEl.hidden = true;
      emptyMapEl.hidden = false;
      imageMetaEl.textContent = '图片加载失败，请重新选择图片';
      updateWorldGeometry();
      fitView();
      renderAll();
    };
    img.src = url;
  }

  function handleLocalFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const { stem, ext } = splitFileName(file.name, 'map_custom', '.png');
    const cleanId = stem
      .replace(/^map[_-]?/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '') || 'customMap';

    // 如果当前不在编辑已有项目地图，则自动按新图名称填充 ID/标题；如果在编辑已有项目地图，保留其 ID 与标题只换底图和文件名
    state.meta.fileStem = stem;
    state.meta.fileExt = ext;
    if (!state.project.editingId) {
      state.meta.id = cleanId;
      state.meta.title = stem;
    }

    syncMetaInputs();
    updateSourceBanner();
    const url = URL.createObjectURL(file);
    loadImageUrl(url, { isObjectUrl: true, label: file.name, file });
  }

  function openProjectMapEntry(entry) {
    if (state.heights.length) pushUndo(captureSnapshot());

    state.width = clamp(Math.round(entry.width), 1, 200);
    state.height = clamp(Math.round(entry.height), 1, 200);
    state.heights = createZeroGrid(state.width, state.height);
    for (const { x, y, height } of entry.elevations || []) {
      if (inBounds(x, y)) state.heights[y][x] = normalizeHeight(height);
    }

    const { stem, ext } = splitFileName(entry.image, `map_${entry.id}`, '.png');
    state.meta = {
      id: entry.id,
      title: entry.title || entry.id,
      description: entry.description || '',
      fileStem: stem,
      fileExt: ext,
      aspectExpr: String(entry.imageAspectRatio || `${state.width} / ${state.height}`),
    };
    state.project.editingId = entry.id;
    state.project.originalImage = entry.image;

    gridWidthInput.value = String(state.width);
    gridHeightInput.value = String(state.height);
    syncMetaInputs();
    updateSourceBanner();

    const assetUrl = `/project-assets/${encodeURI(entry.image)}?t=${Date.now()}`;
    loadImageUrl(assetUrl, {
      isObjectUrl: false,
      label: `${stem}${ext}`,
      file: null,
      preserveAspect: false,
    });
    updateExportAndStats();
    saveDraftSoon();
    closeProjectModal();
    showToast(copyToastEl, `已打开项目地图：${entry.title} (${entry.id})`);
  }

  function resetToNewMap() {
    if (state.heights.length) pushUndo(captureSnapshot());
    state.project.editingId = null;
    state.project.originalImage = null;
    state.width = 18;
    state.height = 27;
    state.heights = createZeroGrid(state.width, state.height);
    state.meta = {
      id: 'newMap',
      title: '新地图',
      description: '',
      fileStem: 'map_newMap',
      fileExt: '.png',
      aspectExpr: '18 / 27',
    };
    gridWidthInput.value = String(state.width);
    gridHeightInput.value = String(state.height);
    syncMetaInputs();
    updateSourceBanner();
    loadImageUrl('');
    updateExportAndStats();
    saveDraftSoon();
  }

  function resizeGrid(nextWidth, nextHeight, recordHistory = true) {
    const w = clamp(Math.round(Number(nextWidth) || state.width), 1, 200);
    const h = clamp(Math.round(Number(nextHeight) || state.height), 1, 200);
    gridWidthInput.value = String(w);
    gridHeightInput.value = String(h);
    if (w === state.width && h === state.height) return;

    if (recordHistory) pushUndo(captureSnapshot());
    const nextGrid = createZeroGrid(w, h);
    const copyW = Math.min(w, state.width);
    const copyH = Math.min(h, state.height);
    for (let y = 0; y < copyH; y++) {
      for (let x = 0; x < copyW; x++) {
        nextGrid[y][x] = state.heights[y][x];
      }
    }
    state.width = w;
    state.height = h;
    state.heights = nextGrid;
    updateWorldGeometry();
    fitView();
    renderAll();
    updateExportAndStats();
    saveDraftSoon();
  }

  function fitSquareRows() {
    const aspect = state.image.loaded && state.image.naturalWidth > 0
      ? state.image.naturalWidth / state.image.naturalHeight
      : parseAspectRatio(state.meta.aspectExpr, 1);
    const idealRows = clamp(Math.round(state.width / aspect), 1, 200);
    resizeGrid(state.width, idealRows, true);
  }

  // ============ 导出与导入 ============
  function getNonZeroElevations() {
    const list = [];
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const h = state.heights[y][x];
        if (h !== 0) list.push({ x, y, height: h });
      }
    }
    return list;
  }

  function buildMapEntryObject() {
    const elevations = getNonZeroElevations();
    const idRaw = state.meta.id.trim() || 'customMap';
    const aspectExpr = state.meta.aspectExpr.trim() || `${state.width} / ${state.height}`;
    const entry = {
      id: idRaw,
      title: state.meta.title.trim() || idRaw,
      description: state.meta.description.trim(),
      width: state.width,
      height: state.height,
      image: getResolvedImagePath(),
      imageAspectRatio: parseAspectRatio(aspectExpr, state.width / state.height),
    };
    if (elevations.length) entry.elevations = elevations;
    return entry;
  }

  function buildExportText(format = state.exportFormat) {
    const entry = buildMapEntryObject();
    if (format === 'elevations') {
      return JSON.stringify(entry.elevations || [], null, 2);
    }
    return JSON.stringify(entry, null, 2);
  }

  function updateExportAndStats() {
    metaExtEl.textContent = state.meta.fileExt || '.png';
    resolvedPathHintEl.innerHTML = `项目路径：<code>${escapeHtml(getResolvedImagePath())}</code>`;
    exportOutputEl.value = buildExportText(state.exportFormat);

    let nonZero = 0;
    let minH = 0;
    let maxH = 0;
    const counts = new Map();
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const h = state.heights[y][x];
        if (h !== 0) {
          nonZero++;
          counts.set(h, (counts.get(h) || 0) + 1);
        }
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    const total = state.width * state.height;
    statsSummaryEl.textContent = `非零格：${nonZero} / ${total} · 范围：${formatHeight(minH)} ~ ${formatHeight(maxH)}`;

    const sortedHeights = [...counts.keys()].sort((a, b) => b - a);
    heightBreakdownEl.innerHTML = sortedHeights.map(h => {
      const color = heightCellColors(h).dot;
      return `<button type="button" class="h-stat-chip" data-pick-h="${h}">
        <span class="h-dot" style="background:${color}"></span>
        <span>${formatHeight(h)} ×${counts.get(h)}</span>
      </button>`;
    }).join('');
  }

  async function resolveCurrentImageBuffer() {
    if (state.image.file) {
      return state.image.file.arrayBuffer();
    }
    if (state.project.connected && state.image.url && state.image.url.startsWith('/project-assets/')) {
      const res = await fetch(state.image.url);
      if (res.ok) return res.arrayBuffer();
    }
    return null;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function saveToProject() {
    if (!state.project.connected) {
      showToast(copyToastEl, '请双击 tools/terrain-brush/打开地形刷.command（或运行 node tools/terrain-brush/server.mjs）后再保存到项目', true);
      return;
    }

    saveProjectBtn.disabled = true;
    saveProjectBtn.textContent = '正在写入项目...';
    try {
      const entry = buildMapEntryObject();
      const imageFileName = getResolvedImageFileName();
      let imageBase64 = null;
      if (state.image.file) {
        const buf = await state.image.file.arrayBuffer();
        imageBase64 = arrayBufferToBase64(buf);
      }

      const res = await fetch('/api/save-to-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalId: state.project.editingId,
          previousImage: state.project.originalImage,
          imageFileName,
          imageBase64,
          entry,
          rebuildSillyTavern: rebuildCheckInput.checked,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存到项目失败');

      state.project.maps = data.maps || state.project.maps;
      state.project.editingId = data.entry.id;
      state.project.originalImage = data.entry.image;
      state.image.file = null;
      state.image.url = `/project-assets/${encodeURI(data.entry.image)}?t=${Date.now()}`;
      updateSourceBanner();
      saveDraftSoon();

      const buildMsg = data.rebuilt
        ? '，已自动重建酒馆扩展包'
        : data.rebuildError
          ? `（酒馆重建失败：${data.rebuildError}）`
          : '';
      showToast(copyToastEl, `已保存到项目：${data.entry.id} → ${data.imagePath}${buildMsg}`);
    } catch (err) {
      showToast(copyToastEl, err.message || '保存到项目失败', true);
    } finally {
      saveProjectBtn.disabled = false;
      saveProjectBtn.textContent = '保存到项目';
    }
  }

  async function downloadAsZip() {
    const entry = buildMapEntryObject();
    const idSafe = sanitizeFileStem(entry.id, 'customMap');
    const imageFileName = getResolvedImageFileName();
    const folderName = sanitizeFileStem(state.meta.fileStem, idSafe);
    const jsonText = JSON.stringify(entry, null, 2);
    const imageBuffer = await resolveCurrentImageBuffer();

    const entries = [
      { name: `${folderName}/${idSafe}.terrain.json`, data: jsonText },
    ];
    if (imageBuffer) {
      entries.unshift({
        name: `${folderName}/${imageFileName}`,
        data: new Uint8Array(imageBuffer),
      });
    }

    const zipBlob = buildZipBlob(entries);
    triggerBlobDownload(zipBlob, `${folderName}.zip`);
    if (imageBuffer) {
      showToast(copyToastEl, `已下载 ${folderName}.zip（含 ${imageFileName} 与配置）`);
    } else {
      showToast(copyToastEl, `已下载 ${folderName}.zip（未载入底图，仅含配置文件）`);
    }
  }

  function parseLooseImport(rawText) {
    const trimmed = rawText.trim();
    if (!trimmed) throw new Error('请先粘贴要导入的内容');

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return { elevations: parsed };
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // 继续走 TS 片段解析
    }

    const result = {};
    const elevations = [];
    const cellRe = /\{\s*['"]?x['"]?\s*:\s*(-?\d+)\s*,\s*['"]?y['"]?\s*:\s*(-?\d+)\s*,\s*['"]?height['"]?\s*:\s*(-?\d+(?:\.\d+)?)\s*,?\s*\}/g;
    let m;
    while ((m = cellRe.exec(trimmed)) !== null) {
      elevations.push({ x: Number(m[1]), y: Number(m[2]), height: normalizeHeight(m[3]) });
    }

    const headerText = trimmed
      .replace(/\belevations\s*:\s*\[[\s\S]*?\]/g, '')
      .replace(cellRe, '');

    const idMatch = headerText.match(/^(?:['"]([^'"]+)['"]|([a-zA-Z_$][a-zA-Z0-9_$-]*))\s*:\s*\{/);
    if (idMatch) result.id = idMatch[1] || idMatch[2];

    const grabString = field => {
      const re = new RegExp(`\\b${field}\\s*:\\s*(['"])((?:\\\\.|(?!\\1).)*)\\1`);
      const match = headerText.match(re);
      return match ? match[2].replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n') : undefined;
    };
    const grabInt = field => {
      const re = new RegExp(`\\b${field}\\s*:\\s*(\\d+)`);
      const match = headerText.match(re);
      return match ? Number(match[1]) : undefined;
    };

    const title = grabString('title');
    const description = grabString('description');
    const image = grabString('image');
    const width = grabInt('width');
    const height = grabInt('height');
    const aspectMatch = headerText.match(/\bimageAspectRatio\s*:\s*([0-9.]+\s*\/\s*[0-9.]+|[0-9.]+)/);

    if (title !== undefined) result.title = title;
    if (description !== undefined) result.description = description;
    if (image !== undefined) result.image = image;
    if (width !== undefined) result.width = width;
    if (height !== undefined) result.height = height;
    if (aspectMatch) result.aspectExpr = aspectMatch[1].replace(/\s+/g, ' ');

    if (elevations.length || trimmed.includes('elevations')) {
      result.elevations = elevations;
    }

    const hasAnyField = result.width !== undefined || result.height !== undefined || Array.isArray(result.elevations) || result.title !== undefined;
    if (!hasAnyField) {
      throw new Error('未能识别有效的地图对象或 elevations 数组');
    }
    return result;
  }

  function applyImportedData(data) {
    pushUndo(captureSnapshot());

    const nextW = data.width ? clamp(Math.round(Number(data.width)), 1, 200) : state.width;
    const nextH = data.height ? clamp(Math.round(Number(data.height)), 1, 200) : state.height;
    state.width = nextW;
    state.height = nextH;
    gridWidthInput.value = String(nextW);
    gridHeightInput.value = String(nextH);

    const grid = createZeroGrid(nextW, nextH);
    let applied = 0;
    let outOfBounds = 0;
    for (const item of data.elevations || []) {
      const x = Math.round(Number(item.x));
      const y = Math.round(Number(item.y));
      const h = normalizeHeight(item.height);
      if (inBounds(x, y)) {
        grid[y][x] = h;
        if (h !== 0) applied++;
      } else {
        outOfBounds++;
      }
    }
    state.heights = grid;

    if (typeof data.id === 'string' && data.id.trim()) state.meta.id = data.id.trim();
    if (typeof data.title === 'string') state.meta.title = data.title;
    if (typeof data.description === 'string') state.meta.description = data.description;
    if (typeof data.fileName === 'string' || typeof data.image === 'string') {
      const { stem, ext } = splitFileName(data.fileName || data.image, state.meta.fileStem, state.meta.fileExt);
      state.meta.fileStem = stem;
      state.meta.fileExt = ext;
    }
    if (typeof data.aspectExpr === 'string' && data.aspectExpr.trim()) {
      state.meta.aspectExpr = data.aspectExpr.trim();
    } else if (typeof data.imageAspectRatio === 'number' && data.imageAspectRatio > 0) {
      state.meta.aspectExpr = String(Number(data.imageAspectRatio.toFixed(4)));
    }
    syncMetaInputs();

    updateWorldGeometry();
    fitView();
    renderAll();
    updateExportAndStats();
    saveDraftSoon();

    const suffix = outOfBounds ? `（忽略 ${outOfBounds} 个越界格）` : '';
    showToast(importToastEl, `已回填 ${applied} 个非零高度格${suffix}`);
  }

  // ============ 项目地图选择器弹窗 ============
  async function openProjectModal() {
    if (!state.project.connected) {
      showToast(copyToastEl, '请通过 tools/terrain-brush/打开地形刷.command 启动后即可直接打开项目地图', true);
      return;
    }
    try {
      const res = await fetch('/api/maps');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '读取项目地图失败');
      state.project.maps = data.maps || [];
      renderProjectMapCards();
      projectModalEl.hidden = false;
    } catch (err) {
      showToast(copyToastEl, err.message || '读取项目地图失败', true);
    }
  }

  function closeProjectModal() {
    projectModalEl.hidden = true;
  }

  function renderProjectMapCards() {
    if (!state.project.maps.length) {
      projectMapListEl.innerHTML = '<p class="hint">项目 maps.json 目前还没有地图。</p>';
      return;
    }
    projectMapListEl.innerHTML = state.project.maps.map(entry => {
      const count = Array.isArray(entry.elevations) ? entry.elevations.length : 0;
      const isCurrent = state.project.editingId === entry.id;
      const thumbUrl = `/project-assets/${encodeURI(entry.image)}?t=${Date.now()}`;
      return `
        <button type="button" class="map-card${isCurrent ? ' current' : ''}" data-open-map-id="${escapeHtml(entry.id)}">
          <img class="map-thumb" src="${thumbUrl}" alt="${escapeHtml(entry.title)}" loading="lazy">
          <div class="map-card-info">
            <div class="map-card-top">
              <span class="map-card-title">${escapeHtml(entry.title)}</span>
              <code>${escapeHtml(entry.id)}</code>
            </div>
            <div class="map-card-meta">${entry.width}×${entry.height} · ${count} 格高差</div>
            <div class="map-card-desc">${escapeHtml(entry.description || '无说明')}</div>
          </div>
        </button>`;
    }).join('');
  }

  // ============ 连接项目本地服务 ============
  async function detectProjectServer() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      applyOfflineModeUI();
      return;
    }
    try {
      const res = await fetch('/api/health');
      if (!res.ok) throw new Error('no server');
      const info = await res.json();
      if (!info || !info.ok) throw new Error('bad health');

      state.project.connected = true;
      modeBadgeEl.textContent = '已连接项目';
      projectConnTagEl.textContent = '已连接仓库';
      projectConnTagEl.classList.add('ok');
      saveProjectBtn.disabled = false;
      openProjectBtn.disabled = false;

      const mapsRes = await fetch('/api/maps');
      if (mapsRes.ok) {
        const mapsData = await mapsRes.json();
        state.project.maps = mapsData.maps || [];
      }

      // 如果草稿里之前正在编辑某个项目地图，自动补载它的项目底图
      if (state.project.editingId && !state.image.loaded) {
        const found = state.project.maps.find(m => m.id === state.project.editingId);
        if (found) {
          state.project.originalImage = found.image;
          const { stem, ext } = splitFileName(found.image, state.meta.fileStem, state.meta.fileExt);
          loadImageUrl(`/project-assets/${encodeURI(found.image)}?t=${Date.now()}`, {
            label: `${stem}${ext}`,
            preserveAspect: true,
          });
        }
      }
    } catch {
      applyOfflineModeUI();
    }
  }

  function applyOfflineModeUI() {
    state.project.connected = false;
    modeBadgeEl.textContent = '离线模式';
    projectConnTagEl.textContent = '未连接项目';
    projectConnTagEl.classList.remove('ok');
    projectExportHintEl.innerHTML = '双击 <code>tools/terrain-brush/打开地形刷.command</code> 启动即可一键读写项目；当前离线模式请用下方下载。';
  }

  // ============ UI 同步 ============
  function syncMetaInputs() {
    metaIdInput.value = state.meta.id;
    metaTitleInput.value = state.meta.title;
    metaFileNameInput.value = state.meta.fileStem;
    metaExtEl.textContent = state.meta.fileExt || '.png';
    metaAspectInput.value = state.meta.aspectExpr;
    metaDescInput.value = state.meta.description;
  }

  function setAction(action) {
    state.action = action;
    document.querySelectorAll('#action-group [data-action]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.action === action);
    });
    renderPreview();
    updateCursorStatus();
  }

  function setTool(tool) {
    if (tool !== 'pan') state.lastDrawTool = tool;
    state.tool = tool;
    document.querySelectorAll('#tool-group [data-tool]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    const isPan = tool === 'pan';
    panToggleBtn.classList.toggle('active', isPan);
    panToggleBtn.setAttribute('aria-pressed', String(isPan));
    brushOptionsEl.classList.toggle('dimmed', tool !== 'brush');
    viewportEl.classList.toggle('eyedropper', tool === 'eyedropper');
    viewportEl.classList.toggle('pan-tool', isPan);
    renderPreview();
    updateCursorStatus();
  }

  function setTargetHeight(value) {
    state.targetHeight = normalizeHeight(value);
    targetHeightInput.value = String(state.targetHeight);
    document.querySelectorAll('#quick-heights [data-h]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.h) === state.targetHeight);
    });
  }

  function setBrushSize(size) {
    state.brushSize = size;
    document.querySelectorAll('#size-group [data-size]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.size) === size);
    });
    renderPreview();
  }

  function setBrushShape(shape) {
    state.brushShape = shape;
    document.querySelectorAll('#shape-group [data-shape]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.shape === shape);
    });
    renderPreview();
  }

  function setLabelMode(mode) {
    state.labelMode = mode;
    document.querySelectorAll('#label-mode-group [data-labels]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.labels === mode);
    });
    renderLabels();
  }

  function updateCursorStatus() {
    const actionLabel = {
      raise: `抬高 +${state.step}`,
      lower: `降低 −${state.step}`,
      set: `设为 ${formatHeight(state.targetHeight)}`,
      erase: '归零擦除',
    }[state.action];
    const toolLabel = {
      brush: `笔刷 ${state.brushSize}×${state.brushSize}`,
      rect: '矩形框刷',
      fill: '区域填充',
      eyedropper: '吸管',
      pan: '拖拽移动地图',
    }[state.tool];

    if (state.tool === 'pan') {
      const coordText = state.hoverCell
        ? `格子 <strong>(${state.hoverCell.x}, ${state.hoverCell.y})</strong> · `
        : '';
      cursorStatusEl.innerHTML = `${coordText}当前：<strong>拖拽移动地图</strong>（灵敏度 ${Math.round(state.panSensitivity * 100)}%）· 左键按住拖动画布`;
      return;
    }

    if (!state.hoverCell) {
      cursorStatusEl.innerHTML = `当前：<strong>${toolLabel}</strong> · <strong>${actionLabel}</strong> · 滚轮缩放，右键/空格平移`;
      return;
    }
    const { x, y } = state.hoverCell;
    const h = cellHeightAt(x, y);
    let extra = '';
    if (state.stroke && state.stroke.type === 'rect') {
      const { x0, y0, x1, y1 } = getRectCells(state.stroke.startCell, state.hoverCell);
      extra = ` · 选区 <strong>${x1 - x0 + 1}×${y1 - y0 + 1}</strong>`;
    }
    cursorStatusEl.innerHTML = `格子 <strong>(${x}, ${y})</strong> · 当前高度 <strong>${formatHeight(h)}</strong> · ${toolLabel} (${actionLabel})${extra}`;
  }

  function showToast(el, message, isError = false) {
    el.textContent = message;
    el.classList.toggle('error', isError);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.textContent = '';
      el.classList.remove('error');
    }, 5200);
  }

  // ============ 自动草稿持久化 ============
  let draftTimer = null;
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({
          width: state.width,
          height: state.height,
          elevations: getNonZeroElevations(),
          meta: state.meta,
          editingId: state.project.editingId,
          originalImage: state.project.originalImage,
        }));
      } catch {
        // 忽略存储受限环境
      }
    }, 250);
  }

  function tryRestoreDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return false;
      const draft = JSON.parse(raw);
      if (!draft || !draft.width || !draft.height) return false;
      state.width = clamp(Math.round(draft.width), 1, 200);
      state.height = clamp(Math.round(draft.height), 1, 200);
      state.heights = createZeroGrid(state.width, state.height);
      for (const { x, y, height } of draft.elevations || []) {
        if (inBounds(x, y)) state.heights[y][x] = normalizeHeight(height);
      }
      if (draft.meta && typeof draft.meta === 'object') {
        const legacyImage = draft.meta.image;
        const { stem, ext } = draft.meta.fileStem
          ? { stem: draft.meta.fileStem, ext: draft.meta.fileExt || '.png' }
          : splitFileName(legacyImage, 'map_forestPath', '.png');
        state.meta = {
          ...state.meta,
          id: draft.meta.id ?? state.meta.id,
          title: draft.meta.title ?? state.meta.title,
          description: draft.meta.description ?? state.meta.description,
          aspectExpr: draft.meta.aspectExpr ?? state.meta.aspectExpr,
          fileStem: stem,
          fileExt: ext,
        };
      }
      state.project.editingId = draft.editingId || null;
      state.project.originalImage = draft.originalImage || null;
      syncMetaInputs();
      updateSourceBanner();
      gridWidthInput.value = String(state.width);
      gridHeightInput.value = String(state.height);
      loadImageUrl('');
      updateExportAndStats();
      return true;
    } catch {
      return false;
    }
  }

  // ============ 事件绑定 ============
  openProjectBtn.addEventListener('click', openProjectModal);
  newMapBtn.addEventListener('click', resetToNewMap);
  $('#btn-close-modal').addEventListener('click', closeProjectModal);
  projectModalEl.addEventListener('click', event => {
    if (event.target === projectModalEl) closeProjectModal();
  });
  projectMapListEl.addEventListener('click', event => {
    const card = event.target.closest('[data-open-map-id]');
    if (!card) return;
    const targetId = card.dataset.openMapId;
    const entry = state.project.maps.find(m => m.id === targetId);
    if (entry) openProjectMapEntry(entry);
  });

  fileInput.addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (file) handleLocalFile(file);
    fileInput.value = '';
  });

  $('#btn-fit-square').addEventListener('click', fitSquareRows);

  gridWidthInput.addEventListener('change', () => resizeGrid(gridWidthInput.value, state.height));
  gridHeightInput.addEventListener('change', () => resizeGrid(state.width, gridHeightInput.value));

  $('#action-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-action]');
    if (btn) setAction(btn.dataset.action);
  });

  $('#tool-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-tool]');
    if (btn) setTool(btn.dataset.tool);
  });

  brushStepInput.addEventListener('input', () => {
    const val = Number(brushStepInput.value);
    if (Number.isFinite(val) && val > 0) {
      state.step = normalizeHeight(val);
      updateCursorStatus();
    }
  });

  targetHeightInput.addEventListener('input', () => {
    if (targetHeightInput.value === '' || targetHeightInput.value === '-') return;
    setTargetHeight(targetHeightInput.value);
    setAction('set');
  });

  $('#quick-heights').addEventListener('click', event => {
    const btn = event.target.closest('[data-h]');
    if (!btn) return;
    setTargetHeight(Number(btn.dataset.h));
    setAction('set');
  });

  $('#size-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-size]');
    if (btn) setBrushSize(Number(btn.dataset.size));
  });

  $('#shape-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-shape]');
    if (btn) setBrushShape(btn.dataset.shape);
  });

  heatmapOpacityInput.addEventListener('input', () => {
    const pct = Number(heatmapOpacityInput.value);
    state.heatmapOpacity = pct / 100;
    heatmapOpacityVal.textContent = `${pct}%`;
    renderHeatmap();
  });

  gridOpacityInput.addEventListener('input', () => {
    const pct = Number(gridOpacityInput.value);
    state.gridOpacity = pct / 100;
    gridOpacityVal.textContent = `${pct}%`;
    renderGrid();
  });

  panSensitivityInput.addEventListener('input', () => {
    const pct = Number(panSensitivityInput.value);
    state.panSensitivity = pct / 100;
    panSensitivityVal.textContent = `${pct}%`;
    updateCursorStatus();
  });

  panToggleBtn.addEventListener('click', () => {
    setTool(state.tool === 'pan' ? state.lastDrawTool : 'pan');
  });

  $('#label-mode-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-labels]');
    if (btn) setLabelMode(btn.dataset.labels);
  });

  $('#btn-shift-up').addEventListener('click', () => {
    pushUndo(captureSnapshot());
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        state.heights[y][x] = normalizeHeight(state.heights[y][x] + state.step);
      }
    }
    renderHeatmap();
    renderLabels();
    updateExportAndStats();
    saveDraftSoon();
  });

  $('#btn-shift-down').addEventListener('click', () => {
    pushUndo(captureSnapshot());
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        state.heights[y][x] = normalizeHeight(state.heights[y][x] - state.step);
      }
    }
    renderHeatmap();
    renderLabels();
    updateExportAndStats();
    saveDraftSoon();
  });

  $('#btn-clear-all').addEventListener('click', () => {
    if (!getNonZeroElevations().length) return;
    pushUndo(captureSnapshot());
    state.heights = createZeroGrid(state.width, state.height);
    renderHeatmap();
    renderLabels();
    updateExportAndStats();
    saveDraftSoon();
  });

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  $('#btn-zoom-in').addEventListener('click', () => {
    const r = viewportEl.getBoundingClientRect();
    zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1.2);
  });
  $('#btn-zoom-out').addEventListener('click', () => {
    const r = viewportEl.getBoundingClientRect();
    zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.2);
  });
  $('#btn-fit').addEventListener('click', fitView);

  toggleRightBtn.addEventListener('click', () => {
    const collapsed = appEl.classList.toggle('right-collapsed');
    toggleRightBtn.textContent = collapsed ? '展开导出栏' : '收起导出栏';
    toggleRightBtn.setAttribute('aria-expanded', String(!collapsed));
    requestAnimationFrame(fitView);
  });

  heightBreakdownEl.addEventListener('click', event => {
    const btn = event.target.closest('[data-pick-h]');
    if (!btn) return;
    setTargetHeight(Number(btn.dataset.pickH));
    setAction('set');
  });

  for (const [el, key] of [
    [metaIdInput, 'id'],
    [metaTitleInput, 'title'],
    [metaFileNameInput, 'fileStem'],
    [metaAspectInput, 'aspectExpr'],
    [metaDescInput, 'description'],
  ]) {
    el.addEventListener('input', () => {
      state.meta[key] = el.value;
      if (key === 'aspectExpr' && !state.image.loaded) {
        updateWorldGeometry();
        renderAll();
      }
      updateExportAndStats();
      saveDraftSoon();
    });
  }

  $('#export-format-group').addEventListener('click', event => {
    const btn = event.target.closest('[data-format]');
    if (!btn) return;
    state.exportFormat = btn.dataset.format;
    document.querySelectorAll('#export-format-group [data-format]').forEach(item => {
      item.classList.toggle('active', item.dataset.format === state.exportFormat);
    });
    updateExportAndStats();
  });

  saveProjectBtn.addEventListener('click', saveToProject);
  downloadZipBtn.addEventListener('click', async () => {
    try {
      await downloadAsZip();
    } catch (err) {
      showToast(copyToastEl, err.message || '打包下载失败', true);
    }
  });

  $('#btn-copy-export').addEventListener('click', async () => {
    const text = exportOutputEl.value;
    try {
      await navigator.clipboard.writeText(text);
      showToast(copyToastEl, '已复制到剪贴板');
    } catch {
      exportOutputEl.focus();
      exportOutputEl.select();
      document.execCommand('copy');
      showToast(copyToastEl, '已复制到剪贴板');
    }
  });

  $('#btn-download-json').addEventListener('click', () => {
    const jsonText = buildExportText('json');
    const idSafe = sanitizeFileStem(state.meta.id.trim() || state.meta.fileStem, 'map');
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    triggerBlobDownload(blob, `${idSafe}.terrain.json`);
    showToast(copyToastEl, `已下载 ${idSafe}.terrain.json`);
  });

  $('#btn-import').addEventListener('click', () => {
    try {
      const parsed = parseLooseImport(importInputEl.value);
      applyImportedData(parsed);
    } catch (err) {
      showToast(importToastEl, err.message || '导入失败', true);
    }
  });

  $('#btn-clear-import').addEventListener('click', () => {
    importInputEl.value = '';
    importToastEl.textContent = '';
  });

  // ============ 画布鼠标与拖拽交互 ============
  viewportEl.addEventListener('contextmenu', event => event.preventDefault());

  viewportEl.addEventListener('wheel', event => {
    event.preventDefault();
    const zoomDelta = clamp(-event.deltaY, -120, 120) * 0.0012;
    const factor = Math.exp(zoomDelta);
    zoomAround(event.clientX, event.clientY, factor);
  }, { passive: false });

  viewportEl.addEventListener('pointerdown', event => {
    if (
      event.button === 1
      || event.button === 2
      || (event.button === 0 && (state.spaceHeld || state.tool === 'pan'))
    ) {
      event.preventDefault();
      viewportEl.setPointerCapture(event.pointerId);
      state.pan = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        camX: state.cam.x,
        camY: state.cam.y,
      };
      viewportEl.classList.add('panning');
      renderPreview();
      return;
    }

    if (event.button !== 0) return;
    const cell = cellFromClientPoint(event.clientX, event.clientY);
    if (!cell) return;
    state.hoverCell = cell;

    if (event.altKey || state.tool === 'eyedropper') {
      pickHeightAt(cell, true);
      return;
    }

    if (state.tool === 'fill') {
      floodFill(cell);
      updateCursorStatus();
      return;
    }

    viewportEl.setPointerCapture(event.pointerId);

    if (state.tool === 'rect') {
      state.stroke = {
        type: 'rect',
        pointerId: event.pointerId,
        before: captureSnapshot(),
        startCell: cell,
      };
      renderPreview();
      updateCursorStatus();
      return;
    }

    const before = captureSnapshot();
    const visited = new Set();
    const changed = paintLine(cell, cell, visited);
    state.stroke = {
      type: 'brush',
      pointerId: event.pointerId,
      before,
      visited,
      lastCell: cell,
      changed,
    };
    if (changed) {
      renderHeatmap();
      renderLabels();
      updateExportAndStats();
    }
    renderPreview();
    updateCursorStatus();
  });

  viewportEl.addEventListener('pointermove', event => {
    if (state.pan && event.pointerId === state.pan.pointerId) {
      state.cam.x = state.pan.camX + (event.clientX - state.pan.startX) * state.panSensitivity;
      state.cam.y = state.pan.camY + (event.clientY - state.pan.startY) * state.panSensitivity;
      applyCamera();
      return;
    }

    const cell = cellFromClientPoint(event.clientX, event.clientY);
    const prevHover = state.hoverCell;
    const hoverChanged = (cell?.x !== prevHover?.x) || (cell?.y !== prevHover?.y);
    state.hoverCell = cell;

    if (state.stroke && event.pointerId === state.stroke.pointerId && cell) {
      if (state.stroke.type === 'brush') {
        const changed = paintLine(state.stroke.lastCell, cell, state.stroke.visited);
        state.stroke.lastCell = cell;
        if (changed) {
          state.stroke.changed = true;
          renderHeatmap();
          renderLabels();
          updateExportAndStats();
        }
      }
      renderPreview();
      updateCursorStatus();
      return;
    }

    if (hoverChanged) {
      if (state.labelMode === 'hover') renderLabels();
      renderPreview();
      updateCursorStatus();
    }
  });

  function finishPointer(event) {
    if (state.pan && event.pointerId === state.pan.pointerId) {
      state.pan = null;
      viewportEl.classList.remove('panning');
      renderPreview();
      return;
    }

    if (!state.stroke || event.pointerId !== state.stroke.pointerId) return;
    const stroke = state.stroke;
    state.stroke = null;

    if (stroke.type === 'rect') {
      const endCell = state.hoverCell || stroke.startCell;
      const { cells } = getRectCells(stroke.startCell, endCell);
      let changed = false;
      for (const cell of cells) {
        if (applyToCell(cell.x, cell.y)) changed = true;
      }
      if (changed) {
        pushUndo(stroke.before);
        renderHeatmap();
        renderLabels();
        updateExportAndStats();
        saveDraftSoon();
      }
    } else if (stroke.type === 'brush' && stroke.changed) {
      pushUndo(stroke.before);
      saveDraftSoon();
    }

    renderPreview();
    updateCursorStatus();
  }

  viewportEl.addEventListener('pointerup', finishPointer);
  viewportEl.addEventListener('pointercancel', finishPointer);
  viewportEl.addEventListener('pointerleave', () => {
    if (state.stroke || state.pan) return;
    state.hoverCell = null;
    if (state.labelMode === 'hover') renderLabels();
    renderPreview();
    updateCursorStatus();
  });

  // 拖拽图片到画布
  let dragDepth = 0;
  viewportEl.addEventListener('dragenter', event => {
    event.preventDefault();
    dragDepth++;
    dropBannerEl.hidden = false;
  });
  viewportEl.addEventListener('dragover', event => {
    event.preventDefault();
  });
  viewportEl.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropBannerEl.hidden = true;
  });
  viewportEl.addEventListener('drop', event => {
    event.preventDefault();
    dragDepth = 0;
    dropBannerEl.hidden = true;
    const file = event.dataTransfer?.files?.[0];
    if (file) handleLocalFile(file);
  });

  // ============ 键盘快捷键 ============
  const BRUSH_SIZES = [1, 2, 3, 5, 7];

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !projectModalEl.hidden) {
      closeProjectModal();
      return;
    }

    if (event.code === 'Space' && !isEditableTarget(event.target)) {
      event.preventDefault();
      if (!state.spaceHeld) {
        state.spaceHeld = true;
        viewportEl.classList.add('space-ready');
        renderPreview();
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      redo();
      return;
    }

    if (isEditableTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key.toLowerCase();
    if (key === 'q') setAction('raise');
    else if (key === 'w') setAction('lower');
    else if (key === 'e') setAction('set');
    else if (key === 'r') setAction('erase');
    else if (key === 'b') setTool('brush');
    else if (key === 'm') setTool('rect');
    else if (key === 'g') setTool('fill');
    else if (key === 'i') setTool('eyedropper');
    else if (key === 'h') setTool(state.tool === 'pan' ? state.lastDrawTool : 'pan');
    else if (key === '[') {
      const idx = BRUSH_SIZES.indexOf(state.brushSize);
      if (idx > 0) setBrushSize(BRUSH_SIZES[idx - 1]);
    } else if (key === ']') {
      const idx = BRUSH_SIZES.indexOf(state.brushSize);
      if (idx >= 0 && idx < BRUSH_SIZES.length - 1) setBrushSize(BRUSH_SIZES[idx + 1]);
    } else if (key === '0') {
      fitView();
    } else if (key === '=' || key === '+') {
      const r = viewportEl.getBoundingClientRect();
      zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1.2);
    } else if (key === '-') {
      const r = viewportEl.getBoundingClientRect();
      zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.2);
    }
  });

  window.addEventListener('keyup', event => {
    if (event.code === 'Space' && state.spaceHeld) {
      state.spaceHeld = false;
      viewportEl.classList.remove('space-ready');
      renderPreview();
    }
  });

  window.addEventListener('blur', () => {
    if (state.spaceHeld) {
      state.spaceHeld = false;
      viewportEl.classList.remove('space-ready');
      renderPreview();
    }
  });

  window.addEventListener('resize', () => {
    applyCamera();
  });

  // ============ 初始化 ============
  if (!tryRestoreDraft()) {
    state.heights = createZeroGrid(state.width, state.height);
    syncMetaInputs();
    updateSourceBanner();
    loadImageUrl('');
    updateExportAndStats();
  }
  updateHistoryButtons();
  updateCursorStatus();
  detectProjectServer();
})();
