import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    PROMPTS_DIR,
    loadAllPromptSources,
    runTypecheck,
    savePromptSources,
} from './tsPromptStore.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4178);

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
};

function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', chunk => {
            total += chunk.length;
            if (total > 10 * 1024 * 1024) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8');
                resolve(raw ? JSON.parse(raw) : {});
            } catch (err) {
                reject(new Error(`Invalid JSON body: ${err.message}`));
            }
        });
        req.on('error', reject);
    });
}

function serveStatic(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const target = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
    if (!target.startsWith(PUBLIC_DIR + path.sep) && target !== PUBLIC_DIR) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
    });
    fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
    try {
        const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
        const pathname = url.pathname;

        if (req.method === 'GET' && pathname === '/api/health') {
            sendJson(res, 200, { ok: true, service: 'airpcombat-prompt-editor', port: PORT });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/prompts') {
            const payload = loadAllPromptSources();
            sendJson(res, 200, { ok: true, ...payload });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/source-file') {
            const relFile = url.searchParams.get('file') || '';
            const absPath = path.resolve(PROMPTS_DIR, relFile);
            if (!absPath.startsWith(PROMPTS_DIR + path.sep) || !absPath.endsWith('.ts')) {
                sendJson(res, 400, { ok: false, error: '非法文件路径' });
                return;
            }
            if (!fs.existsSync(absPath)) {
                sendJson(res, 404, { ok: false, error: '文件不存在' });
                return;
            }
            const content = fs.readFileSync(absPath, 'utf8');
            sendJson(res, 200, { ok: true, file: relFile, content });
            return;
        }

        if (req.method === 'POST' && pathname === '/api/prompts/save') {
            const body = await readJsonBody(req);
            const result = await savePromptSources(body.updates);
            const refreshed = loadAllPromptSources();
            sendJson(res, 200, { ok: true, ...result, ...refreshed });
            return;
        }

        if (req.method === 'POST' && pathname === '/api/typecheck') {
            const result = await runTypecheck();
            sendJson(res, 200, result);
            return;
        }

        if (req.method === 'GET') {
            serveStatic(pathname, res);
            return;
        }

        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    } catch (err) {
        console.error('[prompt-editor]', err);
        sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    }
});

server.listen(PORT, HOST, () => {
    console.log(`AIRPCombat Prompt Editor listening at http://${HOST}:${PORT}`);
    console.log(`Prompts root: ${PROMPTS_DIR}`);
});
