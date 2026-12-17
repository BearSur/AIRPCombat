import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assetsDir = new URL('../../apps/battle-ui/assets/', import.meta.url);
const distDir = new URL('../../apps/server/dist/spatialBenchmark/', import.meta.url);
const viewerDataModuleUrl = new URL('viewerData.js', distDir);
const runnerModuleUrl = new URL('runner.js', distDir);
const casesModuleUrl = new URL('cases/index.js', distDir);
const assistModuleUrl = new URL('assistProfiles.js', distDir);
const reprModuleUrl = new URL('representations.js', distDir);

if (!existsSync(fileURLToPath(viewerDataModuleUrl))) {
    console.error('未找到编译产物 apps/server/dist/spatialBenchmark/viewerData.js，请先在仓库根目录执行 npm run build');
    process.exit(1);
}

const { buildViewerCatalog, listViewerRuns, loadViewerAttemptDetail } = await import(viewerDataModuleUrl.href);
const { runSpatialBenchmark } = await import(runnerModuleUrl.href);
const { standaloneCases, continuousScenarios } = await import(casesModuleUrl.href);
const { listAssistProfiles } = await import(assistModuleUrl.href);
const { listMapRepresentations } = await import(reprModuleUrl.href);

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

const VALID_THINKING_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high']);
const VALID_MOCK_STRATEGIES = new Set(['optimal', 'null', 'invalid']);

function sendJson(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 64 * 1024) {
            throw new Error('请求体过大');
        }
        chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text) return {};
    return JSON.parse(text);
}

function selectRunTargets(body) {
    const scope = typeof body.scope === 'string' ? body.scope : 'case';
    if (scope === 'case') {
        const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
        const matched = standaloneCases.filter(c => c.id === caseId);
        if (matched.length === 0) {
            throw new Error(`找不到单题 ID：${caseId || '(空)'}`);
        }
        return { selectedCases: matched, selectedScenarios: [] };
    }
    if (scope === 'scenario') {
        const scenarioId = typeof body.scenarioId === 'string' ? body.scenarioId.trim() : '';
        const matched = continuousScenarios.filter(s => s.id === scenarioId);
        if (matched.length === 0) {
            throw new Error(`找不到连续剧本 ID：${scenarioId || '(空)'}`);
        }
        return { selectedCases: [], selectedScenarios: matched };
    }
    if (scope === 'category') {
        const category = typeof body.category === 'string' ? body.category.trim() : 'all';
        if (category === 'all') {
            return { selectedCases: [...standaloneCases], selectedScenarios: [] };
        }
        const matched = standaloneCases.filter(c => c.category === category);
        if (matched.length === 0) {
            throw new Error(`找不到分类题目：${category}`);
        }
        return { selectedCases: matched, selectedScenarios: [] };
    }
    if (scope === 'all') {
        return { selectedCases: [...standaloneCases], selectedScenarios: [...continuousScenarios] };
    }
    throw new Error(`未知跑测范围：${scope}`);
}

export function createViewerServer(options = {}) {
    const customLogRoot = options.logRoot ?? (process.env.SPATIAL_BENCHMARK_LOG_ROOT || undefined);
    let cachedCatalog = null;
    function getCatalog() {
        if (!cachedCatalog) {
            cachedCatalog = buildViewerCatalog();
        }
        return cachedCatalog;
    }

    const sseClients = new Set();
    let activeController = null;
    let jobState = {
        status: 'idle', // 'idle' | 'running' | 'done' | 'aborted' | 'error'
        runId: null,
        runDir: null,
        startedAt: null,
        finishedAt: null,
        config: null,
        totalTasks: 0,
        completedTasks: 0,
        passedTasks: 0,
        currentTask: null,
        thinkingText: '',
        replyText: '',
        toolEvents: [],
        recentResults: [],
        summary: null,
        error: null,
    };

    function broadcast(event) {
        const payload = `data: ${JSON.stringify(event)}\n\n`;
        for (const res of sseClients) {
            try {
                res.write(payload);
            } catch {
                sseClients.delete(res);
            }
        }
    }

    function snapshotJob() {
        return {
            status: jobState.status,
            runId: jobState.runId,
            runDir: jobState.runDir,
            startedAt: jobState.startedAt,
            finishedAt: jobState.finishedAt,
            config: jobState.config,
            totalTasks: jobState.totalTasks,
            completedTasks: jobState.completedTasks,
            passedTasks: jobState.passedTasks,
            currentTask: jobState.currentTask,
            thinkingText: jobState.thinkingText,
            replyText: jobState.replyText,
            toolEvents: jobState.toolEvents,
            recentResults: jobState.recentResults,
            summary: jobState.summary,
            error: jobState.error,
        };
    }

    function handleStreamEvent(event) {
        if (event.type === 'run_start') {
            jobState.runId = event.runId;
            jobState.runDir = event.runDir;
            jobState.totalTasks = event.totalTasks;
        } else if (event.type === 'task_start') {
            jobState.currentTask = {
                taskKey: event.taskKey,
                caseId: event.caseId,
                scenarioId: event.scenarioId ?? null,
                turnIndex: event.turnIndex ?? null,
                title: event.title,
                index: event.index,
                totalTasks: event.totalTasks,
                systemPrompt: event.systemPrompt ?? null,
                userPrompt: event.userPrompt ?? null,
            };
            jobState.thinkingText = '';
            jobState.replyText = '';
            jobState.toolEvents = [];
        } else if (event.type === 'thinking_delta') {
            jobState.thinkingText += event.delta;
        } else if (event.type === 'text_delta') {
            jobState.replyText += event.delta;
        } else if (event.type === 'tool_start') {
            jobState.toolEvents.push({
                toolName: event.toolName,
                args: event.args,
                status: 'running',
            });
        } else if (event.type === 'tool_end') {
            const last = [...jobState.toolEvents].reverse().find(t => t.toolName === event.toolName && t.status === 'running');
            if (last) {
                last.status = event.isError ? 'error' : 'done';
                if (event.result !== undefined) last.result = event.result;
                if (typeof event.durationMs === 'number') last.durationMs = event.durationMs;
            }
        } else if (event.type === 'task_done') {
            jobState.completedTasks += 1;
            if (event.result.passed) jobState.passedTasks += 1;
            jobState.recentResults.unshift({
                taskKey: event.taskKey,
                caseId: event.result.caseId,
                title: event.result.title,
                passed: event.result.passed,
                hardValid: event.result.hardValid,
                optimalHit: event.result.optimalHit,
                durationMs: event.result.usage?.durationMs ?? 0,
                totalTokens: event.result.usage?.totalTokens ?? 0,
            });
            if (jobState.recentResults.length > 50) {
                jobState.recentResults.length = 50;
            }
        } else if (event.type === 'run_done') {
            jobState.status = event.aborted ? 'aborted' : 'done';
            jobState.finishedAt = new Date().toISOString();
            jobState.summary = event.summary;
            jobState.currentTask = null;
        }
        broadcast(event);
    }

    const server = createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const url = new URL(req.url ?? '/', 'http://127.0.0.1');
            const { pathname, searchParams } = url;

            if (req.method === 'POST' && pathname === '/api/run/start') {
                if (jobState.status === 'running') {
                    sendJson(res, 409, { ok: false, error: '已有跑测正在运行，请先等待完成或点击停止' });
                    return;
                }
                const body = await readJsonBody(req);
                const mode = body.mode === 'dry-run' ? 'dry-run' : 'live';
                if (mode === 'live' && !process.env.DEEPSEEK_API_KEY) {
                    sendJson(res, 400, { ok: false, error: '未检测到 DEEPSEEK_API_KEY（请检查 apps/server/.env，或先切到 dry-run 体验）' });
                    return;
                }

                const { selectedCases, selectedScenarios } = selectRunTargets(body);
                const totalTasks = selectedCases.length + selectedScenarios.reduce((s, sc) => s + sc.turns.length, 0);
                if (totalTasks === 0) {
                    sendJson(res, 400, { ok: false, error: '没有可执行的题目' });
                    return;
                }

                const assistId = typeof body.assistId === 'string' ? body.assistId : 'none';
                const representationId = typeof body.representationId === 'string' ? body.representationId : 'compact_world_state';
                const thinkingLevel = typeof body.thinkingLevel === 'string' && VALID_THINKING_LEVELS.has(body.thinkingLevel)
                    ? body.thinkingLevel
                    : 'high';
                const mockStrategy = typeof body.mockStrategy === 'string' && VALID_MOCK_STRATEGIES.has(body.mockStrategy)
                    ? body.mockStrategy
                    : 'optimal';
                const model = typeof body.model === 'string' && body.model.trim()
                    ? body.model.trim()
                    : undefined;
                const timeoutMs = typeof body.timeoutMs === 'number' && body.timeoutMs >= 5000
                    ? body.timeoutMs
                    : undefined;

                const controller = new AbortController();
                activeController = controller;
                const config = {
                    scope: body.scope ?? 'case',
                    mode,
                    mockStrategy,
                    assistId,
                    representationId,
                    thinkingLevel,
                    model: model ?? (mode === 'dry-run' ? `mock:${mockStrategy}` : (process.env.AGENT_MODEL || 'deepseek-chat')),
                };
                jobState = {
                    status: 'running',
                    runId: null,
                    runDir: null,
                    startedAt: new Date().toISOString(),
                    finishedAt: null,
                    config,
                    totalTasks,
                    completedTasks: 0,
                    passedTasks: 0,
                    currentTask: null,
                    thinkingText: '',
                    replyText: '',
                    toolEvents: [],
                    recentResults: [],
                    summary: null,
                    error: null,
                };
                broadcast({ type: 'snapshot', job: snapshotJob() });

                void runSpatialBenchmark({
                    mode,
                    mockStrategy,
                    model,
                    thinkingLevel,
                    representationId,
                    assistId,
                    standaloneCases: selectedCases,
                    continuousScenarios: selectedScenarios,
                    logRoot: customLogRoot,
                    timeoutMs,
                    signal: controller.signal,
                    onStreamEvent: handleStreamEvent,
                }).catch(error => {
                    const message = error instanceof Error ? error.message : String(error);
                    jobState.status = controller.signal.aborted ? 'aborted' : 'error';
                    jobState.finishedAt = new Date().toISOString();
                    jobState.error = message;
                    jobState.currentTask = null;
                    broadcast({ type: 'run_error', error: message, aborted: controller.signal.aborted });
                }).finally(() => {
                    if (activeController === controller) {
                        activeController = null;
                    }
                });

                sendJson(res, 202, { ok: true, job: snapshotJob() });
                return;
            }

            if (req.method === 'POST' && pathname === '/api/run/abort') {
                if (jobState.status !== 'running' || !activeController) {
                    sendJson(res, 200, { ok: true, aborted: false, status: jobState.status });
                    return;
                }
                activeController.abort();
                sendJson(res, 200, { ok: true, aborted: true });
                return;
            }

            if (req.method !== 'GET') {
                res.writeHead(405, { Allow: 'GET, POST' }).end();
                return;
            }

            if (pathname === '/api/health') {
                sendJson(res, 200, { ok: true, app: 'spatial-benchmark-viewer' });
                return;
            }
            if (pathname === '/api/run/status') {
                sendJson(res, 200, {
                    ok: true,
                    hasApiKey: Boolean(process.env.DEEPSEEK_API_KEY),
                    defaultModel: process.env.AGENT_MODEL || 'deepseek-chat',
                    assistProfiles: listAssistProfiles().map(p => ({ id: p.id, description: p.description })),
                    representations: listMapRepresentations().map(r => ({ id: r.id, description: r.description })),
                    job: snapshotJob(),
                });
                return;
            }
            if (pathname === '/api/run/stream') {
                res.writeHead(200, {
                    'Content-Type': 'text/event-stream; charset=utf-8',
                    'Cache-Control': 'no-cache, no-store',
                    Connection: 'keep-alive',
                });
                sseClients.add(res);
                res.write(`data: ${JSON.stringify({ type: 'snapshot', job: snapshotJob() })}\n\n`);
                const keepAlive = setInterval(() => {
                    try {
                        res.write(': ping\n\n');
                    } catch {
                        clearInterval(keepAlive);
                        sseClients.delete(res);
                    }
                }, 15_000);
                req.on('close', () => {
                    clearInterval(keepAlive);
                    sseClients.delete(res);
                });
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
            const message = error instanceof Error ? error.message : String(error);
            const code = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT' ? 404 : 500;
            if (req.url?.startsWith('/api/')) {
                sendJson(res, code === 404 ? 404 : 400, { ok: false, error: message });
                return;
            }
            res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(message);
        }
    });

    server.on('close', () => {
        activeController?.abort();
        for (const res of sseClients) {
            try { res.end(); } catch { /* ignore */ }
        }
        sseClients.clear();
    });

    return server;
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isMain) {
    const server = createViewerServer();
    server.listen(Number(process.env.PORT ?? 4178), '127.0.0.1', function () {
        const addr = this.address();
        const port = typeof addr === 'object' && addr ? addr.port : 4178;
        console.log(`空间基准查看器已启动：http://127.0.0.1:${port}`);
    });
}
