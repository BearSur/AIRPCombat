import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const assets = new URL('../../apps/battle-ui/assets/', import.meta.url);
const types = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/health' || pathname === '/api/maps') {
      const data = pathname === '/api/health' ? { ok: true, mode: 'read-only' }
        : { ok: true, maps: JSON.parse(await readFile(new URL('maps/maps.json', assets), 'utf8')) };
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
      return;
    }
    let file;
    if (['/', '/index.html', '/app.js', '/cell.mjs', '/style.css'].includes(pathname)) {
      file = new URL(pathname === '/' ? 'index.html' : pathname.slice(1), import.meta.url);
    } else if (pathname === '/evacuation-sign.js') {
      file = new URL('../../apps/battle-ui/src/board/evacuationSign.js', import.meta.url);
    } else if (/^\/assets\/(maps|props)\/[^/]+$/.test(pathname)) {
      const relative = decodeURIComponent(pathname.slice('/assets/'.length));
      if (/^(maps|props)\/[^/\\]+\.(png|jpe?g|webp|avif)$/i.test(relative) || relative === 'props/props.json') {
        file = new URL(pathname.slice('/assets/'.length), assets);
      }
    }
    if (!file) return res.writeHead(404).end();
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file.pathname).slice(1).toLowerCase()] }).end(data);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(String(error.message));
  }
}).listen(Number(process.env.PORT ?? 4177), '127.0.0.1', function () {
  console.log(`地图浏览器 http://127.0.0.1:${this.address().port}`);
});
