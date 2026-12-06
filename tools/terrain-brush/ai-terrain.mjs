#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { inspectCell } from './cell.mjs';
import { validateMapCatalog } from '../../apps/server/src/Battle/World/mapCatalogSchema.ts';
import { access, copyFile, open, rename, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const toolDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(toolDir, '../..');
const battleUiDir = resolve(projectRoot, 'apps/battle-ui');
const mapsDir = resolve(battleUiDir, 'assets/maps');
const mapsManifestPath = resolve(mapsDir, 'maps.json');
const sillyTavernBuildScript = resolve(projectRoot, 'apps/sillytavern/build.mjs');
const swiftRendererPath = resolve(toolDir, 'render-overlay.swift');

const NEGATIVE_CHARS = 'abcdefghi'; // a=-1 .. i=-9

function printHelp() {
  console.log(`AIRPCombat AI 地形标注 CLI

用法:
  inspect <mapId> [x y]     查询整图或单格 JSON
  validate [mapId]          校验清单或指定地图；可用 --grid / --layers 校验草稿
  --layers draft.json       按字段替换 surfaces / props；未提供的图层保留

  node tools/terrain-brush/ai-terrain.mjs list
      列出 maps.json 中全部地图、尺寸与非零高度统计。

  node tools/terrain-brush/ai-terrain.mjs grid <mapId> [--out <dir>] [--slices <n>]
      在地图原画上叠加带坐标编号的网格图（高度 >= 30 时默认切成上下两张，方便 AI 读图）。
      也可配合 --image <图片路径> --width <列> --height <行> 对尚未登记的新图生成网格。

  node tools/terrain-brush/ai-terrain.mjs dump <mapId> [--format ascii|tokens] [--out <file>]
      将现有地图高度导出为可读的字符矩阵（. = 0, 1~9 = +1~+9, a~i = -1~-9）。

  node tools/terrain-brush/ai-terrain.mjs apply <mapId> [gridFile] [--layers draft.json] [选项]
      解析 ASCII / 空格分隔数值矩阵，校验尺寸后写入 maps.json 并自动重编酒馆产物。
      选项:
        --title <标题>           更新或设置地图标题
        --description <描述>     更新或设置地图描述
        --create                 若 mapId 不存在则新建地图条目（需搭配 --image --width --height --title）
        --image <路径>           新图文件路径（若在项目外会自动复制到 apps/battle-ui/assets/maps/）
        --width <列数>           新图列数
        --height <行数>          新图行数
        --aspect <宽高比>        可选；省略时在 macOS 上自动读取图片宽高比
        --no-rebuild             只写 maps.json，不触发酒馆 runtime.bundle.js 重编

  node tools/terrain-brush/ai-terrain.mjs preview <mapId> [--layers draft.json] [--grid <gridFile>] [--out <dir>] [--slices <n>]
      把当前 maps.json 或草稿 <gridFile> 的高度图叠加到原画上输出 PNG：
      - 暖金→赤红表示正高度，雾青→靛蓝表示负高度；
      - 红边表示不可通行陡崖 (|dz| > 1)，黄边表示可攀爬缓阶 (0 < |dz| ≤ 1)。
`);
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (['create', 'no-rebuild', 'help'].includes(key)) {
        flags[key] = true;
      } else if (next === undefined || next.startsWith('--')) {
        throw new Error(`--${key} 缺少参数值`);
      } else {
        if (!['image','width','height','title','description','aspect','layers','grid','slices','out','format'].includes(key)) {
          throw new Error(`未知选项：--${key}`);
        }
        flags[key] = next;
        i += 1;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readMapsManifest() {
  const raw = await readFile(mapsManifestPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('maps.json 必须是数组');
  return parsed;
}

function decodeAsciiChar(ch, rowIndex, colIndex) {
  if (ch === '.' || ch === '0') return 0;
  if (ch >= '1' && ch <= '9') return Number(ch);
  const negIdx = NEGATIVE_CHARS.indexOf(ch);
  if (negIdx >= 0) return -(negIdx + 1);
  throw new Error(`第 ${rowIndex} 行第 ${colIndex} 列出现不支持的字符「${ch}」（支持 . 0 1-9 a-i，或用空格分隔任意数字）`);
}

function parseGridText(rawText, expectedWidth, expectedHeight) {
  const dataLines = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const withoutComment = rawLine.replace(/#.*$/, '').trim();
    if (!withoutComment) continue;
    dataLines.push(withoutComment);
  }
  if (dataLines.length !== expectedHeight) {
    throw new Error(`网格行数不匹配：期望 ${expectedHeight} 行，实际解析到 ${dataLines.length} 行`);
  }

  const matrix = [];
  const elevations = [];
  for (let y = 0; y < expectedHeight; y++) {
    const line = dataLines[y];
    const rowValues = [];
    if (/\s/.test(line) || (expectedWidth === 1 && line.length > 1)) {
      const tokens = line.split(/\s+/);
      if (tokens.length !== expectedWidth) {
        throw new Error(`第 ${y} 行列数不匹配：期望 ${expectedWidth} 列，实际 ${tokens.length} 列`);
      }
      for (let x = 0; x < expectedWidth; x++) {
        const token = tokens[x];
        const value = token === '.' ? 0 : Number(token);
        if (!Number.isFinite(value)) {
          throw new Error(`第 ${y} 行第 ${x} 列不是有效数值：「${token}」`);
        }
        rowValues.push(value);
        if (value !== 0) elevations.push({ x, y, height: value });
      }
    } else {
      if (line.length !== expectedWidth) {
        throw new Error(`第 ${y} 行列数不匹配：期望 ${expectedWidth} 列，实际 ${line.length} 列`);
      }
      for (let x = 0; x < expectedWidth; x++) {
        const value = decodeAsciiChar(line[x], y, x);
        rowValues.push(value);
        if (value !== 0) elevations.push({ x, y, height: value });
      }
    }
    matrix.push(rowValues);
  }
  return { matrix, elevations };
}

function buildMatrixFromElevations(width, height, elevations = []) {
  const matrix = Array.from({ length: height }, () => Array(width).fill(0));
  for (const cell of elevations) {
    if (cell.y >= 0 && cell.y < height && cell.x >= 0 && cell.x < width) {
      matrix[cell.y][cell.x] = cell.height;
    }
  }
  return matrix;
}

function analyzeTerrainStats(matrix) {
  const height = matrix.length;
  const width = matrix[0]?.length ?? 0;
  const distribution = new Map();
  let cliffEdges = 0;
  let stepEdges = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h = matrix[y][x];
      distribution.set(h, (distribution.get(h) ?? 0) + 1);
      if (x + 1 < width) {
        const diff = Math.abs(h - matrix[y][x + 1]);
        if (diff > 1) cliffEdges += 1;
        else if (diff > 0) stepEdges += 1;
      }
      if (y + 1 < height) {
        const diff = Math.abs(h - matrix[y + 1][x]);
        if (diff > 1) cliffEdges += 1;
        else if (diff > 0) stepEdges += 1;
      }
    }
  }
  const sortedDist = Object.fromEntries([...distribution.entries()].sort((a, b) => a[0] - b[0]));
  return {
    totalCells: width * height,
    nonZeroCells: width * height - (distribution.get(0) ?? 0),
    distribution: sortedDist,
    cliffEdges,
    stepEdges,
  };
}

function dumpGridText(entry, format = 'ascii') {
  const matrix = buildMatrixFromElevations(entry.width, entry.height, entry.elevations);
  const canUseAscii = format === 'ascii' && matrix.every(row =>
    row.every(v => Number.isInteger(v) && v >= -9 && v <= 9),
  );
  const header = [
    `# mapId: ${entry.id} (${entry.title})`,
    `# size: ${entry.width}x${entry.height}`,
    canUseAscii
      ? '# format: ascii (. = 0, 1-9 = +1..+9, a-i = -1..-9)'
      : '# format: tokens (空格分隔数值，. 或 0 表示平地)',
    `# ${Array.from({ length: entry.width }, (_, x) => x % 10).join(canUseAscii ? '' : ' ')}`,
  ];
  const body = matrix.map((row, y) => {
    const rendered = canUseAscii
      ? row.map(v => (v === 0 ? '.' : v > 0 ? String(v) : NEGATIVE_CHARS[Math.abs(v) - 1])).join('')
      : row.map(v => (v === 0 ? '.' : String(v))).join(' ');
    return `${rendered} # y=${String(y).padStart(2, '0')}`;
  });
  return [...header, ...body].join('\n') + '\n';
}

async function detectImageAspectRatio(imagePath) {
  if (process.platform === 'darwin') {
    const { stdout } = await execFileAsync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', imagePath]);
    const wMatch = stdout.match(/pixelWidth:\s*(\d+)/);
    const hMatch = stdout.match(/pixelHeight:\s*(\d+)/);
    if (wMatch && hMatch && Number(hMatch[1]) > 0) {
      return Number(wMatch[1]) / Number(hMatch[1]);
    }
  }
  throw new Error('无法自动探测图片宽高比，请通过 --aspect <数字> 指定（例如 0.75）');
}

async function renderOverlayImages({ mode, imagePath, outDir, prefix, cols, rows, slices, elevations, surfaces, props }) {
  if (process.platform !== 'darwin') {
    throw new Error('当前内置图像渲染器依赖 macOS Swift CoreGraphics；非 macOS 环境请使用 list / dump / apply');
  }
  if (![cols, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 200)) throw new Error('地图尺寸须为 1–200');
  if (!Number.isInteger(slices) || slices < 1 || slices > rows) throw new Error('切片数须为 1 到地图行数的整数');
  const cacheDir = '/tmp/swift-cache';
  await mkdir(cacheDir, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const tempDir = await mkdtemp(resolve(tmpdir(), 'airp-terrain-'));
  const configPath = resolve(tempDir, 'render-config.json');
  try {
    await writeFile(configPath, JSON.stringify({
      mode,
      imagePath,
      outDir,
      prefix,
      cols,
      rows,
      slices,
      elevations: elevations ?? [], surfaces, props,
    }), 'utf8');
    const { stdout } = await execFileAsync(
      'swift',
      ['-module-cache-path', cacheDir, swiftRendererPath, configPath],
      { cwd: projectRoot },
    );
    return stdout.trim().split(/\r?\n/).filter(Boolean);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function resolveMapTarget(mapId, flags) {
  const maps = await readMapsManifest();
  const existing = mapId ? maps.find(m => m.id === mapId) : undefined;
  if (existing && !flags.image) {
    return {
      id: existing.id,
      imagePath: resolve(battleUiDir, existing.image),
      width: flags.width ? Number(flags.width) : existing.width,
      height: flags.height ? Number(flags.height) : existing.height,
      entry: existing,
    };
  }
  if (!flags.image || !flags.width || !flags.height) {
    throw new Error(`找不到地图「${mapId}」；如为未登记新图，请传入 --image <路径> --width <列> --height <行>`);
  }
  const imagePath = isAbsolute(flags.image) ? flags.image : resolve(projectRoot, flags.image);
  return {
    id: mapId || basename(imagePath, extname(imagePath)),
    imagePath,
    width: Number(flags.width),
    height: Number(flags.height),
    entry: existing,
  };
}

async function prepareDraft(entry, gridFile, layerFile) {
  const draft = { ...entry };
  if (![entry.width, entry.height].every(n => Number.isInteger(n) && n >= 1 && n <= 200)) {
    throw new Error('地图尺寸须为 1–200 的整数');
  }
  if (gridFile) {
    const text = await readFile(gridFile, 'utf8');
    const { elevations } = parseGridText(text, draft.width, draft.height);
    if (elevations.length) draft.elevations = elevations;
    else delete draft.elevations;
  }
  if (layerFile) {
    const layers = JSON.parse(await readFile(layerFile, 'utf8'));
    if (!layers || typeof layers !== 'object' || !Object.keys(layers).length ||
        Object.keys(layers).some(key => key !== 'surfaces' && key !== 'props')) {
      throw new Error('图层草稿必须包含 surfaces 或 props 数组');
    }
    Object.assign(draft, layers);
  }
  validateMapCatalog([draft]);
  return draft;
}

// Keep the original text of every other entry, including compact elevation rows.
function replaceManifestEntry(source, index, draft) {
  const block = JSON.stringify(draft, null, 2).replaceAll('\n', '\n  ');
  if (index < 0) {
    const end = source.lastIndexOf(']');
    const prefix = source.slice(0, end).trimEnd();
    return prefix + (prefix.endsWith('[') ? '' : ',') + '\n  ' + block + '\n' + source.slice(end);
  }
  let depth = 0, current = -1, start = 0;
  // Match JSON strings as a whole so braces inside descriptions stay literal.
  for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token[0] === '{') {
      if (depth === 0) { start = token.index; current++; }
      depth++;
    } else if (token[0] === '}') {
      depth--;
      if (depth === 0 && current === index) return source.slice(0, start) + block + source.slice(token.index + 1);
    }
  }
  throw new Error('无法定位地图条目');
}

async function applyDraft(mapId, gridFile, flags) {
  const original = await readFile(mapsManifestPath, 'utf8');
  const maps = JSON.parse(original);
  if (!Array.isArray(maps)) throw new Error('maps.json 必须是数组');
  const index = maps.findIndex(entry => entry.id === mapId);
  let entry = { ...maps[index] };
  let source, destination;
  if (index < 0) {
    if (!flags.create || !flags.image || !flags.width || !flags.height || !flags.title) {
      throw new Error('新建地图需要 --create --image --width --height --title');
    }
    source = resolve(projectRoot, flags.image);
    if (!/\.(png|webp|jpe?g|avif)$/i.test(source)) throw new Error('地图图片须为 PNG、JPEG、WebP 或 AVIF');
    destination = resolve(mapsDir, basename(source));
    await access(source);
    entry = { id: mapId, description: '', image: 'assets/maps/' + basename(source),
      imageAspectRatio: flags.aspect ? Number(flags.aspect) : await detectImageAspectRatio(source) };
  }
  if (flags.width !== undefined) entry.width = Number(flags.width);
  if (flags.height !== undefined) entry.height = Number(flags.height);
  if (flags.title !== undefined) entry.title = flags.title;
  if (flags.description !== undefined) entry.description = flags.description;
  const draft = await prepareDraft(entry, gridFile, flags.layers);
  if (index < 0) maps.push(draft);
  else maps[index] = draft;
  validateMapCatalog(maps);
  const temp = await mkdtemp(resolve(mapsDir, '.terrain-'));
  let copied = false;
  try {
    const next = resolve(temp, 'maps.json');
    await writeFile(next, replaceManifestEntry(original, index, draft));
    if (source && source !== destination) {
      try {
        await copyFile(source, destination, constants.COPYFILE_EXCL);
        copied = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (!(await readFile(source)).equals(await readFile(destination))) {
          throw new Error(`已有不同内容的同名图片：${destination}`);
        }
      }
    }
    await rename(next, mapsManifestPath);
  } catch (error) {
    if (copied) await rm(destination);
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  console.log(`已保存 ${mapId} · 地表 ${draft.surfaces?.length ?? 0} · 物件 ${draft.props?.length ?? 0}`);
  if (!flags['no-rebuild']) {
    await execFileAsync(process.execPath, [sillyTavernBuildScript], { cwd: projectRoot });
    console.log('已重建酒馆产物');
  }
}

async function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  const [command, mapId] = positionals;
  if (mapId && !/^[a-zA-Z0-9_-]+$/.test(mapId)) throw new Error('无效地图 ID');

  if (!command || command === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (command === 'inspect' || command === 'validate') {
    const maps = await readMapsManifest();
    if (command === 'validate' && !mapId) {
      if (flags.grid || flags.layers) throw new Error('校验草稿需要指定地图 ID');
      validateMapCatalog(maps);
      console.log(`通过校验：${maps.length} 张地图`);
      return;
    }
    let entry = maps.find(m => m.id === mapId);
    if (!entry && command === 'validate' && mapId && flags.image) {
      const target = await resolveMapTarget(mapId, flags);
      await access(target.imagePath);
      entry = { id: mapId, title: flags.title ?? mapId, description: '', width: target.width, height: target.height,
        image: target.imagePath, imageAspectRatio: flags.aspect ? Number(flags.aspect) : await detectImageAspectRatio(target.imagePath) };
    }
    if (!entry) throw new Error(`找不到地图：${mapId}`);
    if (command === 'inspect') {
      if (![2,4].includes(positionals.length)) throw new Error('用法：inspect <mapId> [x y]');
      const result = positionals.length === 2 ? entry : inspectCell(entry, Number(positionals[2]), Number(positionals[3]));
      console.log(JSON.stringify(result, null, 2));
    } else {
      await prepareDraft(entry, flags.grid, flags.layers);
      console.log(`通过校验：${mapId}`);
    }
    return;
  }

  if (command === 'list') {
    const maps = await readMapsManifest();
    for (const entry of maps) {
      const matrix = buildMatrixFromElevations(entry.width, entry.height, entry.elevations);
      const stats = analyzeTerrainStats(matrix);
      const heights = Object.keys(stats.distribution).map(Number);
      const minH = Math.min(...heights);
      const maxH = Math.max(...heights);
      console.log(
        `${entry.id.padEnd(14)} ${entry.title.padEnd(10)} ${String(entry.width).padStart(2)}x${String(entry.height).padEnd(3)} `
        + `非零:${String(stats.nonZeroCells).padStart(4)} 高度:[${minH}..${maxH}] `
        + `陡崖边:${String(stats.cliffEdges).padStart(3)} 缓阶边:${String(stats.stepEdges).padStart(3)} 地表:${entry.surfaces?.length ?? 0} 物件:${entry.props?.length ?? 0}  ${entry.image}`,
      );
    }
    return;
  }

  if (command === 'grid') {
    const mapId = positionals[1];
    if (!mapId) throw new Error('用法: ai-terrain.mjs grid <mapId> [--out <dir>] [--slices <n>]');
    const target = await resolveMapTarget(mapId, flags);
    if (!(await fileExists(target.imagePath))) {
      throw new Error(`地图图片不存在：${target.imagePath}`);
    }
    const slices = flags.slices ? Number(flags.slices) : (target.height >= 30 ? 2 : 1);
    const outDir = flags.out
      ? resolve(process.cwd(), String(flags.out))
      : resolve('/tmp/airpcombat-terrain', target.id);
    const outputs = await renderOverlayImages({
      mode: 'grid',
      imagePath: target.imagePath,
      outDir,
      prefix: `${target.id}-grid`,
      cols: target.width,
      rows: target.height,
      slices,
    });
    console.log(`已生成 ${target.id} (${target.width}x${target.height}) 坐标网格图：`);
    for (const file of outputs) console.log('  ' + file);
    return;
  }

  if (command === 'dump') {
    const mapId = positionals[1];
    if (!mapId) throw new Error('用法: ai-terrain.mjs dump <mapId> [--format ascii|tokens] [--out <file>]');
    const maps = await readMapsManifest();
    const entry = maps.find(m => m.id === mapId);
    if (!entry) throw new Error(`找不到地图：${mapId}`);
    const format = flags.format === 'tokens' ? 'tokens' : 'ascii';
    const text = dumpGridText(entry, format);
    if (flags.out) {
      const outPath = resolve(process.cwd(), String(flags.out));
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, text, 'utf8');
      console.log(`已导出 ${mapId} 高度矩阵到：${outPath}`);
    } else {
      process.stdout.write(text);
    }
    return;
  }

  if (command === 'preview') {
    const mapId = positionals[1];
    if (!mapId) throw new Error('用法: ai-terrain.mjs preview <mapId> [--layers draft.json] [--grid <gridFile>] [--out <dir>] [--slices <n>]');
    const target = await resolveMapTarget(mapId, flags);
    if (!(await fileExists(target.imagePath))) {
      throw new Error(`地图图片不存在：${target.imagePath}`);
    }
    const draft = await prepareDraft({
      id: mapId, title: mapId, description: '', image: target.imagePath, imageAspectRatio: 1,
      ...target.entry, width: target.width, height: target.height,
    }, flags.grid, flags.layers);
    const { elevations = [], surfaces = [], props = [] } = draft;
    const matrix = buildMatrixFromElevations(target.width, target.height, elevations);
    const stats = analyzeTerrainStats(matrix);
    const slices = flags.slices ? Number(flags.slices) : (target.height >= 30 ? 2 : 1);
    const outDir = flags.out
      ? resolve(process.cwd(), String(flags.out))
      : resolve('/tmp/airpcombat-terrain', target.id);
    const outputs = await renderOverlayImages({
      mode: 'preview',
      imagePath: target.imagePath,
      outDir,
      prefix: `${target.id}-preview`,
      cols: target.width,
      rows: target.height,
      slices,
      elevations, surfaces, props,
    });
    console.log(`已生成 ${target.id} (${target.width}x${target.height}) 高度核对图（红边=陡崖 |dz|>1，黄边=缓阶 0<|dz|≤1）：`);
    console.log(`  统计：非零 ${stats.nonZeroCells}/${stats.totalCells} 格，陡崖边 ${stats.cliffEdges}，缓阶边 ${stats.stepEdges}，分布 ${JSON.stringify(stats.distribution)}`);
    for (const [i, surface] of surfaces.entries()) console.log(`S${i+1} ${surface.name}`);
    for (const [i, prop] of props.entries()) console.log(`P${i+1} ${prop.name} (${prop.gridPosition.x}, ${prop.gridPosition.y})`);
    for (const file of outputs) console.log('  ' + file);
    return;
  }

  if (command === 'apply') {
    if (flags.grid && positionals[2]) throw new Error('高度草稿只能指定一次');
    const gridFile = flags.grid ?? positionals[2];
    if (!mapId || (!gridFile && !flags.layers)) throw new Error('用法：apply <mapId> [gridFile] [--layers draft.json]');
    const lockPath = mapsManifestPath + '.lock';
    const lock = await open(lockPath, 'wx');
    try {
      await applyDraft(mapId, gridFile, flags);
    } finally {
      await lock.close();
      await rm(lockPath);
    }
    return;
  }

  throw new Error(`未知子命令：${command}（运行 ai-terrain.mjs help 查看用法）`);
}

main().catch(err => {
  console.error('错误：' + (err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
