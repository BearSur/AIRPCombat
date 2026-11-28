#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  node tools/terrain-brush/ai-terrain.mjs list
      列出 maps.json 中全部地图、尺寸与非零高度统计。

  node tools/terrain-brush/ai-terrain.mjs grid <mapId> [--out <dir>] [--slices <n>]
      在地图原画上叠加带坐标编号的网格图（高度 >= 30 时默认切成上下两张，方便 AI 读图）。
      也可配合 --image <图片路径> --width <列> --height <行> 对尚未登记的新图生成网格。

  node tools/terrain-brush/ai-terrain.mjs dump <mapId> [--format ascii|tokens] [--out <file>]
      将现有地图高度导出为可读的字符矩阵（. = 0, 1~9 = +1~+9, a~i = -1~-9）。

  node tools/terrain-brush/ai-terrain.mjs apply <mapId> <gridFile> [选项]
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

  node tools/terrain-brush/ai-terrain.mjs preview <mapId> [--grid <gridFile>] [--out <dir>] [--slices <n>]
      把当前 maps.json 或草稿 <gridFile> 的高度图叠加到原画上输出 PNG：
      - 暖金→赤红表示正高度，雾青→靛蓝表示负高度；
      - 红边表示不可通行陡崖 (|dz| > 1)，黄边表示可攀爬缓阶 (|dz| = 1)。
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
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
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

function formatMapsJsonCompact(entries) {
  const blocks = entries.map(entry => {
    const lines = [
      '  {',
      `    "id": ${JSON.stringify(entry.id)},`,
      `    "title": ${JSON.stringify(entry.title)},`,
      `    "description": ${JSON.stringify(entry.description ?? '')},`,
      `    "width": ${entry.width},`,
      `    "height": ${entry.height},`,
      `    "image": ${JSON.stringify(entry.image)},`,
      `    "imageAspectRatio": ${entry.imageAspectRatio}${entry.elevations?.length ? ',' : ''}`,
    ];
    if (entry.elevations?.length) {
      lines.push('    "elevations": [');
      const byRow = new Map();
      for (const cell of entry.elevations) {
        if (!byRow.has(cell.y)) byRow.set(cell.y, []);
        byRow.get(cell.y).push(cell);
      }
      const rowKeys = [...byRow.keys()].sort((a, b) => a - b);
      rowKeys.forEach((y, rowIdx) => {
        const sortedRow = byRow.get(y).sort((a, b) => a.x - b.x);
        const items = sortedRow.map(c => `{"x": ${c.x}, "y": ${c.y}, "height": ${c.height}}`).join(', ');
        const comma = rowIdx < rowKeys.length - 1 ? ',' : '';
        lines.push(`      ${items}${comma}`);
      });
      lines.push('    ]');
    }
    lines.push('  }');
    return lines.join('\n');
  });
  return `[\n${blocks.join(',\n')}\n]\n`;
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
    if (/\s/.test(line)) {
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
        const rounded = Math.round(value * 100) / 100;
        rowValues.push(rounded);
        if (rounded !== 0) elevations.push({ x, y, height: rounded });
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
        if (diff > 1.0001) cliffEdges += 1;
        else if (diff > 0.0001) stepEdges += 1;
      }
      if (y + 1 < height) {
        const diff = Math.abs(h - matrix[y + 1][x]);
        if (diff > 1.0001) cliffEdges += 1;
        else if (diff > 0.0001) stepEdges += 1;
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

async function renderOverlayImages({ mode, imagePath, outDir, prefix, cols, rows, slices, elevations }) {
  if (process.platform !== 'darwin') {
    throw new Error('当前内置图像渲染器依赖 macOS Swift CoreGraphics；非 macOS 环境请使用 list / dump / apply');
  }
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
      elevations: elevations ?? [],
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

async function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  const command = positionals[0];

  if (!command || command === 'help' || flags.help) {
    printHelp();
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
        + `陡崖边:${String(stats.cliffEdges).padStart(3)} 缓阶边:${String(stats.stepEdges).padStart(3)}  ${entry.image}`,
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
    if (!mapId) throw new Error('用法: ai-terrain.mjs preview <mapId> [--grid <gridFile>] [--out <dir>] [--slices <n>]');
    const target = await resolveMapTarget(mapId, flags);
    if (!(await fileExists(target.imagePath))) {
      throw new Error(`地图图片不存在：${target.imagePath}`);
    }
    let elevations = target.entry?.elevations ?? [];
    if (flags.grid) {
      const gridText = await readFile(resolve(process.cwd(), String(flags.grid)), 'utf8');
      elevations = parseGridText(gridText, target.width, target.height).elevations;
    }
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
      elevations,
    });
    console.log(`已生成 ${target.id} (${target.width}x${target.height}) 高度核对图（红边=陡崖 |dz|>1，黄边=缓阶 |dz|=1）：`);
    console.log(`  统计：非零 ${stats.nonZeroCells}/${stats.totalCells} 格，陡崖边 ${stats.cliffEdges}，缓阶边 ${stats.stepEdges}，分布 ${JSON.stringify(stats.distribution)}`);
    for (const file of outputs) console.log('  ' + file);
    return;
  }

  if (command === 'apply') {
    const mapId = positionals[1];
    const gridFile = positionals[2];
    if (!mapId || !gridFile) {
      throw new Error('用法: ai-terrain.mjs apply <mapId> <gridFile> [--title <标题>] [--description <描述>] [--no-rebuild]');
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(mapId)) {
      throw new Error('地图 ID 只能包含英文字母、数字、下划线或连字符');
    }
    const maps = await readMapsManifest();
    let entryIndex = maps.findIndex(m => m.id === mapId);
    let entry;

    if (entryIndex < 0) {
      if (!flags.create) {
        throw new Error(`maps.json 中不存在「${mapId}」；如需新建地图条目请加 --create --image <路径> --width <列> --height <行> --title <标题>`);
      }
      if (!flags.image || !flags.width || !flags.height || !flags.title) {
        throw new Error('新建地图条目需同时提供 --image、--width、--height 与 --title');
      }
      const sourcePath = isAbsolute(String(flags.image))
        ? String(flags.image)
        : resolve(projectRoot, String(flags.image));
      if (!(await fileExists(sourcePath))) {
        throw new Error(`图片文件不存在：${sourcePath}`);
      }
      const fileName = basename(sourcePath);
      const targetImagePath = resolve(mapsDir, fileName);
      if (sourcePath !== targetImagePath) {
        await mkdir(mapsDir, { recursive: true });
        await copyFile(sourcePath, targetImagePath);
      }
      const aspect = flags.aspect ? Number(flags.aspect) : await detectImageAspectRatio(targetImagePath);
      entry = {
        id: mapId,
        title: String(flags.title).trim(),
        description: String(flags.description ?? '').trim(),
        width: Number(flags.width),
        height: Number(flags.height),
        image: `assets/maps/${fileName}`,
        imageAspectRatio: aspect,
      };
      maps.push(entry);
      entryIndex = maps.length - 1;
    } else {
      entry = { ...maps[entryIndex] };
      if (flags.title) entry.title = String(flags.title).trim();
      if (flags.description !== undefined) entry.description = String(flags.description).trim();
      if (flags.width) entry.width = Number(flags.width);
      if (flags.height) entry.height = Number(flags.height);
    }

    const gridText = await readFile(resolve(process.cwd(), gridFile), 'utf8');
    const { matrix, elevations } = parseGridText(gridText, entry.width, entry.height);
    if (elevations.length > 0) {
      entry.elevations = elevations;
    } else {
      delete entry.elevations;
    }
    maps[entryIndex] = entry;
    await writeFile(mapsManifestPath, formatMapsJsonCompact(maps), 'utf8');

    const stats = analyzeTerrainStats(matrix);
    console.log(`已写入 maps.json -> ${entry.id} (${entry.title}, ${entry.width}x${entry.height})`);
    console.log(`  非零高度：${stats.nonZeroCells}/${stats.totalCells} 格 | 分布：${JSON.stringify(stats.distribution)}`);
    console.log(`  地形边界：不可通行陡崖边 ${stats.cliffEdges} | 可攀爬缓阶边 ${stats.stepEdges}`);

    if (!flags['no-rebuild']) {
      await execFileAsync(process.execPath, [sillyTavernBuildScript], { cwd: projectRoot });
      console.log('已自动重建 apps/sillytavern/runtime.bundle.js 与棋盘产物。');
    }
    return;
  }

  throw new Error(`未知子命令：${command}（运行 ai-terrain.mjs help 查看用法）`);
}

main().catch(err => {
  console.error('错误：' + (err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
