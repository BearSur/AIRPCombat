import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const assetsDir = new URL('../../apps/battle-ui/assets/', import.meta.url);
const viewerDataModuleUrl = new URL('../../apps/server/dist/spatialBenchmark/viewerData.js', import.meta.url);

if (!existsSync(fileURLToPath(viewerDataModuleUrl))) {
    console.error('未找到编译产物 apps/server/dist/spatialBenchmark/viewerData.js，请先在仓库根目录执行 npm run build');
    process.exit(1);
}

const { buildViewerCatalog, listViewerRuns, loadViewerAttemptDetail } = await import(viewerDataModuleUrl.href);

const customLogRoot = process.env.SPATIAL_BENCHMARK_LOG_ROOT || undefined;

const MIME_TYPES = {
    html: 'text/html; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8',
    json: 'application/json; charset=utf-8',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    avif: 'image/avif',
};

let cachedCatalog = null;
function getCatalog() {
    if (!cachedCatalog) {
        cachedCatalog = buildViewerCatalog();
    }
    return cachedCatalog;
}

function sendJson(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
}

createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        if (req.method !== 'GET') {
            res.writeHead(405, { Allow: 'GET' }).end();
            return;
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const { pathname, searchParams } = url;

        if (pathname === '/api/health') {
            sendJson(res, 200, { ok: true, app: 'spatial-benchmark-viewer' });
            return;
        }
        if (pathname === '/api/catalog') {
            if (searchParams.get('reload') === '1') cachedCatalog = null;
            sendJson(res, 200, { ok: true, ...getCatalog() });
            return;
        }
        if (pathname === '/api/runs') {
            sendJson(res, 200, { ok: true, ...listViewerRuns(customLogRoot) });
            return;
        }
        if (pathname === '/api/attempt') {
            const runId = searchParams.get('runId') ?? '';
            const taskKey = searchParams.get('taskKey') ?? '';
            const detail = loadViewerAttemptDetail(runId, taskKey, customLogRoot);
            if (!detail) {
                sendJson(res, 404, { ok: false, error: '找不到对应的跑测记录' });
                return;
            }
            sendJson(res, 200, { ok: true, detail });
            return;
        }

        let fileUrl;
        if (['/', '/index.html', '/app.js', '/style.css'].includes(pathname)) {
            fileUrl = new URL(pathname === '/' ? 'index.html' : pathname.slice(1), import.meta.url);
        } else if (/^\/assets\/(maps|props)\/[^/\\]+$/.test(pathname)) {
            const relative = decodeURIComponent(pathname.slice('/assets/'.length));
            if (/^(maps|props)\/[^/\\]+\.(png|jpe?g|webp|avif)$/i.test(relative)) {
                fileUrl = new URL(relative, assetsDir);
            }
        }

        if (!fileUrl) {
            res.writeHead(404).end('Not Found');
            return;
        }

        const data = await readFile(fileUrl);
        const ext = extname(fileUrl.pathname).slice(1).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        res.end(data);
    } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT' ? 404 : 500;
        res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(error instanceof Error ? error.message : String(error));
    }
}).listen(Number(process.env.PORT ?? 4178), '127.0.0.1', function () {
    const addr = this.address();
    const port = typeof addr === 'object' && addr ? addr.port : 4178;
    console.log(`空间基准查看器已启动：http://127.0.0.1:${port}`);
});
