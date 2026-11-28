import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const toolDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(toolDir, '../..');
const battleUiDir = resolve(projectRoot, 'apps/battle-ui');
const mapsDir = resolve(battleUiDir, 'assets/maps');
const mapsManifestPath = resolve(mapsDir, 'maps.json');
const sillyTavernBuildScript = resolve(projectRoot, 'apps/sillytavern/build.mjs');
const port = Number(process.env.PORT) || 4177;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.avif': 'image/avif',
};

function safeFileName(value, fallback) {
  const clean = basename(String(value || '').trim()).replace(/[\\/:*?"<>|]+/g, '_');
  if (!clean || clean === '.' || clean === '..') return fallback;
  return clean;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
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
  if (!(await fileExists(mapsManifestPath))) return [];
  const raw = await readFile(mapsManifestPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('maps.json 必须是数组格式');
  return parsed;
}

function formatMapsJson(entries) {
  const formattedEntries = entries.map(entry => {
    const lines = [
      '  {',
      `    "id": ${JSON.stringify(entry.id)},`,
      `    "title": ${JSON.stringify(entry.title)},`,
      `    "description": ${JSON.stringify(entry.description)},`,
      `    "width": ${entry.width},`,
      `    "height": ${entry.height},`,
      `    "image": ${JSON.stringify(entry.image)},`,
      `    "imageAspectRatio": ${entry.imageAspectRatio}${entry.elevations?.length ? ',' : ''}`,
    ];
    if (entry.elevations?.length) {
      lines.push('    "elevations": [');
      entry.elevations.forEach((cell, index) => {
        const comma = index < entry.elevations.length - 1 ? ',' : '';
        lines.push(`      { "x": ${cell.x}, "y": ${cell.y}, "height": ${cell.height} }${comma}`);
      });
      lines.push('    ]');
    }
    lines.push('  }');
    return lines.join('\n');
  });
  return `[\n${formattedEntries.join(',\n')}\n]\n`;
}

function sanitizeMapEntry(raw) {
  const id = String(raw?.id || '').trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error('地图 ID 只能包含英文字母、数字、下划线或连字符');
  }
  const title = String(raw?.title || '').trim();
  if (!title) throw new Error('请填写地图标题 (title)');
  const description = String(raw?.description ?? '').trim();
  const width = Math.round(Number(raw?.width));
  const height = Math.round(Number(raw?.height));
  if (!Number.isInteger(width) || width < 1 || width > 200) throw new Error('地图列数 (width) 必须在 1~200 之间');
  if (!Number.isInteger(height) || height < 1 || height > 200) throw new Error('地图行数 (height) 必须在 1~200 之间');

  const imageAspectRatio = Number(raw?.imageAspectRatio);
  if (!Number.isFinite(imageAspectRatio) || imageAspectRatio <= 0) {
    throw new Error('宽高比 (imageAspectRatio) 无效');
  }

  const image = String(raw?.image || '').trim();
  if (!image) throw new Error('缺少图片路径');

  const elevations = [];
  for (const item of Array.isArray(raw?.elevations) ? raw.elevations : []) {
    const x = Math.round(Number(item?.x));
    const y = Math.round(Number(item?.y));
    const h = Number(item?.height);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
      continue;
    }
    if (!Number.isFinite(h) || h === 0) continue;
    elevations.push({ x, y, height: Math.round(h * 100) / 100 });
  }

  const clean = { id, title, description, width, height, image, imageAspectRatio };
  if (elevations.length) clean.elevations = elevations;
  return clean;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        mode: 'project',
        mapsDir: 'apps/battle-ui/assets/maps/',
        mapsManifest: 'apps/battle-ui/assets/maps/maps.json',
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/maps') {
      const maps = await readMapsManifest();
      sendJson(res, 200, { ok: true, maps });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/save-to-project') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

      const imageFileName = safeFileName(body.imageFileName, '');
      if (!imageFileName || !/\.(png|webp|jpe?g|avif)$/i.test(imageFileName)) {
        sendJson(res, 400, { error: '图片文件名必须以 .png / .webp / .jpg / .avif 结尾' });
        return;
      }

      const imageRelPath = `assets/maps/${imageFileName}`;
      const entry = sanitizeMapEntry({ ...body.entry, image: imageRelPath });

      await mkdir(mapsDir, { recursive: true });
      const targetImagePath = resolve(mapsDir, imageFileName);
      if (!targetImagePath.startsWith(mapsDir)) {
        sendJson(res, 400, { error: '非法的图片文件名' });
        return;
      }

      let imageAction = 'kept';
      if (typeof body.imageBase64 === 'string' && body.imageBase64.length > 0) {
        await writeFile(targetImagePath, Buffer.from(body.imageBase64, 'base64'));
        imageAction = 'written';
      } else if (!(await fileExists(targetImagePath))) {
        const previousRel = typeof body.previousImage === 'string' ? body.previousImage.trim() : '';
        const previousPath = previousRel ? resolve(battleUiDir, previousRel) : '';
        if (previousPath && previousPath.startsWith(battleUiDir) && (await fileExists(previousPath))) {
          await copyFile(previousPath, targetImagePath);
          imageAction = 'copied';
        } else {
          sendJson(res, 400, { error: `项目里还没有图片 ${imageRelPath}，请先导入图片再保存到项目` });
          return;
        }
      }

      const maps = await readMapsManifest();
      const originalId = typeof body.originalId === 'string' && body.originalId.trim() ? body.originalId.trim() : null;
      const existingByNewId = maps.findIndex(item => item.id === entry.id);
      const existingByOriginalId = originalId ? maps.findIndex(item => item.id === originalId) : -1;

      if (existingByOriginalId >= 0 && existingByNewId >= 0 && existingByOriginalId !== existingByNewId) {
        sendJson(res, 409, { error: `地图 ID「${entry.id}」已被另一张地图占用，请换一个 ID` });
        return;
      }

      if (existingByOriginalId >= 0) {
        maps[existingByOriginalId] = entry;
      } else if (existingByNewId >= 0) {
        maps[existingByNewId] = entry;
      } else {
        maps.push(entry);
      }

      await writeFile(mapsManifestPath, formatMapsJson(maps), 'utf8');

      let rebuilt = false;
      let rebuildError = '';
      if (body.rebuildSillyTavern !== false) {
        try {
          await execFileAsync(process.execPath, [sillyTavernBuildScript], { cwd: projectRoot });
          rebuilt = true;
        } catch (err) {
          rebuildError = err instanceof Error ? err.message : String(err);
        }
      }

      sendJson(res, 200, {
        ok: true,
        entry,
        imagePath: `apps/battle-ui/${imageRelPath}`,
        manifestPath: 'apps/battle-ui/assets/maps/maps.json',
        imageAction,
        rebuilt,
        rebuildError,
        maps,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/project-assets/')) {
      const rel = decodeURIComponent(url.pathname.slice('/project-assets/'.length));
      const fullPath = resolve(battleUiDir, rel);
      if (!fullPath.startsWith(battleUiDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await readFile(fullPath);
      const mime = MIME_TYPES[extname(fullPath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(data);
      return;
    }

    if (req.method === 'GET') {
      const reqFile = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const fullPath = resolve(toolDir, reqFile);
      if (!fullPath.startsWith(toolDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await readFile(fullPath);
      const mime = MIME_TYPES[extname(fullPath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(data);
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`AIRPCombat 地形刷工具已启动：http://127.0.0.1:${port}`);
  console.log(`项目地图目录：${mapsDir}`);
  console.log(`地图配置文件：${mapsManifestPath}`);
});
