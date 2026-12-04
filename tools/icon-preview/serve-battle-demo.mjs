import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const host = '127.0.0.1';
const port = Number(process.argv[2] ?? 4187);
const root = new URL('../../', import.meta.url);
const entry = '/tools/icon-preview/battle-demo.html';
const routes = [
  /^\/tools\/icon-preview\/battle-demo\.(html|js)$/,
  /^\/tools\/icon-preview\/ink-impact\/(?:[a-z-]+\/)?[a-z-]+\.svg$/,
  /^\/apps\/battle-ui\/(?:style\.css|data\.js)$/,
  /^\/apps\/battle-ui\/src\/(?:[A-Za-z-]+\/)*[A-Za-z-]+\.js$/,
  /^\/apps\/battle-ui\/assets\/(?:maps\/(?:map_forestPath|forest-camp)|portraits\/garion-[0-9]+)\.png$/,
];
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
};

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, `http://${host}`);
  if (request.method === 'GET' && pathname === '/') {
    response.writeHead(302, { Location: entry }).end();
    return;
  }
  if (request.method !== 'GET' || !routes.some(pattern => pattern.test(pathname))) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(pathname.slice(1), root));
    response.writeHead(200, {
      'Content-Type': types[extname(pathname)],
      'Cache-Control': 'no-store',
    }).end(body);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, host, () => {
  console.log(`图标实战预览已启动：http://${host}:${port}/`);
});
