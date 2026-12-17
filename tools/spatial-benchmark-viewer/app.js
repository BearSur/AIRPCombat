const CELL_SIZE = 38;
const RULER = 24;

const CATEGORY_LABELS = {
    all: '全部',
    path: '路径',
    positioning: '站位',
    aoe: 'AoE',
    tactical_control: '战术',
    multi_constraint: '复合',
    macro_placement: '选址',
    reading: '读图',
    distribution: '空间分布',
    connectivity: '连通',
    coordination: '协同',
    mobility: '特殊移动',
    diagnostic: '拆分对照',
    scale_control: '规模对照',
    stress_test: '综合压力',
};

const state = {
    catalog: { tasks: [], scenarios: [] },
    runs: [],
    attemptsByTaskKey: {},
    logRoot: '',
    activeTab: 'inspect',
    categoryFilter: 'all',
    runFilter: '',
    selectedTaskKey: '',
    selectedAttemptKey: '', // `${runId}::${taskKey}`
    attemptDetailsCache: new Map(),
    layers: {
        base: true,
        grid: true,
        height: true,
        surfaces: true,
        props: true,
        legal: true,
        optimal: true,
        model: true,
    },
    view: { scale: 1, x: 16, y: 16 },
    hoverCell: null,
    selectedCell: null,
    drag: null,
    runnerInfo: { hasApiKey: false, defaultModel: 'deepseek-chat', assistProfiles: [] },
    liveJob: null,
    livePanelDismissed: false,
    liveTaskStartedAt: null,
    liveEventSource: null,
    readerModal: {
        open: false,
        source: 'attempt', // 'attempt' | 'live'
        tab: 'thinking',   // 'thinking' | 'answer' | 'tools' | 'raw'
        thinkingIndex: 0,
        fontSize: 14,
    },
};

const el = {
    runCountBadge: document.getElementById('runCountBadge'),
    tabInspect: document.getElementById('tabInspect'),
    tabOverview: document.getElementById('tabOverview'),
    inspectView: document.getElementById('inspectView'),
    overviewView: document.getElementById('overviewView'),
    runFilter: document.getElementById('runFilter'),
    btnRefresh: document.getElementById('btnRefresh'),
    catFilters: document.getElementById('catFilters'),
    standaloneCount: document.getElementById('standaloneCount'),
    standaloneList: document.getElementById('standaloneList'),
    scenarioCount: document.getElementById('scenarioCount'),
    scenarioList: document.getElementById('scenarioList'),
    boardBanner: document.getElementById('boardBanner'),
    viewport: document.getElementById('viewport'),
    world: document.getElementById('world'),
    baseImage: document.getElementById('baseImage'),
    overlay: document.getElementById('overlay'),
    layerControls: document.getElementById('layerControls'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnFit: document.getElementById('btnFit'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    cellStatus: document.getElementById('cellStatus'),
    taskMeta: document.getElementById('taskMeta'),
    deltaBox: document.getElementById('deltaBox'),
    questionBox: document.getElementById('questionBox'),
    attemptCountLabel: document.getElementById('attemptCountLabel'),
    attemptList: document.getElementById('attemptList'),
    attemptDetail: document.getElementById('attemptDetail'),
    logRootLabel: document.getElementById('logRootLabel'),
    runsTableWrap: document.getElementById('runsTableWrap'),
    decayTableWrap: document.getElementById('decayTableWrap'),
    runStatusBadge: document.getElementById('runStatusBadge'),
    runScope: document.getElementById('runScope'),
    runAssist: document.getElementById('runAssist'),
    runThinking: document.getElementById('runThinking'),
    runMode: document.getElementById('runMode'),
    btnRunStart: document.getElementById('btnRunStart'),
    btnRunAbort: document.getElementById('btnRunAbort'),
    chkFollowLive: document.getElementById('chkFollowLive'),
    runnerHint: document.getElementById('runnerHint'),
    liveStreamPanel: document.getElementById('liveStreamPanel'),
    liveTaskTitle: document.getElementById('liveTaskTitle'),
    liveElapsed: document.getElementById('liveElapsed'),
    btnExpandLive: document.getElementById('btnExpandLive'),
    btnHideLive: document.getElementById('btnHideLive'),
    liveToolEvents: document.getElementById('liveToolEvents'),
    liveThinkingText: document.getElementById('liveThinkingText'),
    liveReplyWrap: document.getElementById('liveReplyWrap'),
    liveReplyText: document.getElementById('liveReplyText'),
    liveResultsWrap: document.getElementById('liveResultsWrap'),
    liveResultsFeed: document.getElementById('liveResultsFeed'),
    readerModal: document.getElementById('readerModal'),
    readerTitle: document.getElementById('readerTitle'),
    readerStatusBadge: document.getElementById('readerStatusBadge'),
    readerMeta: document.getElementById('readerMeta'),
    readerAttemptNav: document.getElementById('readerAttemptNav'),
    btnReaderPrev: document.getElementById('btnReaderPrev'),
    readerAttemptPos: document.getElementById('readerAttemptPos'),
    btnReaderNext: document.getElementById('btnReaderNext'),
    btnFontDec: document.getElementById('btnFontDec'),
    btnFontInc: document.getElementById('btnFontInc'),
    btnReaderCopy: document.getElementById('btnReaderCopy'),
    btnReaderClose: document.getElementById('btnReaderClose'),
    readerTabs: document.getElementById('readerTabs'),
    readerBody: document.getElementById('readerBody'),
};

const ctx = el.overlay.getContext('2d');

function esc(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}

function pct(value) {
    return `${(value * 100).toFixed(1)}%`;
}

function getTask(taskKey) {
    return state.catalog.tasks.find(t => t.taskKey === taskKey) ?? null;
}

function getAttemptsForTask(taskKey) {
    const all = state.attemptsByTaskKey[taskKey] ?? [];
    if (!state.runFilter) return all;
    return all.filter(a => a.runId === state.runFilter);
}

function getSelectedAttemptIndex() {
    if (!state.selectedAttemptKey) return null;
    const [runId, ...rest] = state.selectedAttemptKey.split('::');
    const taskKey = rest.join('::');
    const list = state.attemptsByTaskKey[taskKey] ?? [];
    return list.find(a => a.runId === runId) ?? null;
}

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

async function loadAllData(reloadCatalog = false) {
    const [catalog, runsData] = await Promise.all([
        fetchJson(`/api/catalog${reloadCatalog ? '?reload=1' : ''}`),
        fetchJson('/api/runs'),
    ]);
    state.catalog = { tasks: catalog.tasks ?? [], scenarios: catalog.scenarios ?? [] };
    state.runs = runsData.runs ?? [];
    state.attemptsByTaskKey = runsData.attemptsByTaskKey ?? {};
    state.logRoot = runsData.logRoot ?? '';

    el.runCountBadge.textContent = `${state.catalog.tasks.length} 题/轮 · ${state.runs.length} 次跑测`;
    el.logRootLabel.textContent = state.logRoot;
    renderRunFilter();

    if (!state.selectedTaskKey || !getTask(state.selectedTaskKey)) {
        state.selectedTaskKey = state.catalog.tasks[0]?.taskKey ?? '';
    }
    syncSelectedAttemptForCurrentTask();
    renderAll();
    if (state.selectedTaskKey) {
        fitBoard();
    }
}

function syncSelectedAttemptForCurrentTask() {
    const attempts = getAttemptsForTask(state.selectedTaskKey);
    if (attempts.length === 0) {
        state.selectedAttemptKey = '';
        return;
    }
    const existing = attempts.find(a => `${a.runId}::${a.taskKey}` === state.selectedAttemptKey);
    const chosen = existing ?? attempts[0];
    state.selectedAttemptKey = `${chosen.runId}::${chosen.taskKey}`;
    void ensureAttemptDetail(chosen.runId, chosen.taskKey);
}

async function ensureAttemptDetail(runId, taskKey) {
    const key = `${runId}::${taskKey}`;
    if (state.attemptDetailsCache.has(key)) {
        renderAttemptDetail();
        if (state.readerModal.open && state.readerModal.source === 'attempt') {
            renderReaderModal();
        }
        return;
    }
    try {
        const res = await fetchJson(`/api/attempt?runId=${encodeURIComponent(runId)}&taskKey=${encodeURIComponent(taskKey)}`);
        if (res.ok && res.detail) {
            state.attemptDetailsCache.set(key, res.detail);
            if (state.selectedAttemptKey === key) {
                renderAttemptDetail();
                drawBoard();
                if (state.readerModal.open && state.readerModal.source === 'attempt') {
                    renderReaderModal();
                }
            }
        }
    } catch {
        // ignore transient load error
    }
}

function renderRunFilter() {
    const prev = state.runFilter;
    const options = ['<option value="">全部跑测</option>'];
    for (const run of state.runs) {
        const label = `${run.model} | ${run.representationId} / ${run.assistId} | ${run.passedCount}/${run.totalTasks} (${run.runId.slice(0, 16)})`;
        options.push(`<option value="${esc(run.runId)}"${run.runId === prev ? ' selected' : ''}>${esc(label)}</option>`);
    }
    el.runFilter.innerHTML = options.join('');
    if (prev && !state.runs.some(r => r.runId === prev)) {
        state.runFilter = '';
    }
}

function renderCatFilters() {
    const keys = Object.keys(CATEGORY_LABELS);
    el.catFilters.innerHTML = keys
        .map(k => `<button class="cat-pill${state.categoryFilter === k ? ' active' : ''}" data-cat="${k}">${CATEGORY_LABELS[k]}</button>`)
        .join('');
}

function renderSidebar() {
    renderCatFilters();
    const standalone = state.catalog.tasks.filter(
        t => t.kind === 'standalone' && (state.categoryFilter === 'all' || t.category === state.categoryFilter),
    );
    el.standaloneCount.textContent = `(${standalone.length})`;
    el.standaloneList.innerHTML = standalone.map(t => {
        const attempts = getAttemptsForTask(t.taskKey);
        const passCount = attempts.filter(a => a.passed).length;
        let statusHtml = `<span class="badge">${t.expectSolvable ? '有解' : '无解'}</span>`;
        if (attempts.length > 0) {
            const cls = passCount === attempts.length ? 'pass' : passCount === 0 ? 'fail' : 'warn';
            statusHtml = `<span class="badge ${cls}">${passCount}/${attempts.length}</span>`;
        }
        return `
          <button class="task-item${t.taskKey === state.selectedTaskKey ? ' active' : ''}" data-task="${esc(t.taskKey)}">
            <div class="task-item-top">
              <span class="task-id">${esc(t.caseId)}</span>
              ${statusHtml}
            </div>
            <div class="task-title" title="${esc(t.title)}">${esc(t.title)}</div>
          </button>
        `;
    }).join('');

    el.scenarioCount.textContent = `(${state.catalog.scenarios.length})`;
    el.scenarioList.innerHTML = state.catalog.scenarios.map(s => {
        const pills = s.turnKeys.map((tk, idx) => {
            const attempts = getAttemptsForTask(tk);
            let cls = '';
            if (attempts.length > 0) {
                const pass = attempts.filter(a => a.passed).length;
                cls = pass === attempts.length ? ' st-pass' : pass === 0 ? ' st-fail' : '';
            }
            return `<button class="turn-pill${tk === state.selectedTaskKey ? ' active' : ''}${cls}" data-task="${esc(tk)}">T${idx + 1}</button>`;
        }).join('');
        return `
          <div class="scenario-card">
            <div class="scenario-title">${esc(s.title)}</div>
            <div class="turn-pills">${pills}</div>
          </div>
        `;
    }).join('');
}

function renderDetailPanel() {
    const task = getTask(state.selectedTaskKey);
    if (!task) {
        el.taskMeta.innerHTML = '<div class="muted">未选择题目</div>';
        return;
    }

    const badges = [
        `<span class="badge info">${esc(task.category)} / ${esc(task.subType)}</span>`,
        `<span class="badge">${esc(task.answerKind)}</span>`,
        `<span class="badge">${esc(task.difficulty)}</span>`,
        `<span class="badge ${task.expectSolvable ? 'pass' : 'warn'}">${task.expectSolvable ? '预期有解' : '预期无解'}</span>`,
        `<span class="badge">${task.board.width}×${task.board.height}${task.board.mapId ? ` (${esc(task.board.mapId)})` : ''}</span>`,
    ];
    if (task.scenarioTitle) {
        badges.unshift(`<span class="badge info">${esc(task.scenarioTitle)} · 第 ${task.turnIndex}/${task.totalTurns} 轮</span>`);
    }

    el.taskMeta.innerHTML = `
      <h2>${esc(task.title)}</h2>
      <div class="badge-row">${badges.join('')}</div>
      ${task.sourceLogRef ? `<div class="muted" style="font-size:11px;word-break:break-all;">来源日志：${esc(task.sourceLogRef)}</div>` : ''}
    `;

    if (task.deltaNarration) {
        el.deltaBox.classList.remove('hidden');
        el.deltaBox.innerHTML = `<strong>本轮脚本推进：</strong>${esc(task.deltaNarration)}`;
    } else {
        el.deltaBox.classList.add('hidden');
    }

    el.questionBox.innerHTML = `
      <h3>题干</h3>
      <p class="question-text">${esc(task.question)}</p>
      <div class="gt-line"><strong>引擎真值：</strong>${esc(task.groundTruth.summaryText)}</div>
    `;

    const attempts = getAttemptsForTask(task.taskKey);
    el.attemptCountLabel.textContent = `${attempts.length} 次`;
    if (attempts.length === 0) {
        el.attemptList.innerHTML = '<div class="muted" style="font-size:12px;">暂无历史跑测记录。运行 <code>benchmark:spatial dry-run</code> 或 <code>run</code> 后点击「刷新记录」。</div>';
    } else {
        el.attemptList.innerHTML = attempts.map(a => {
            const key = `${a.runId}::${a.taskKey}`;
            const active = key === state.selectedAttemptKey;
            const statusBadge = a.passed
                ? '<span class="badge pass">PASS</span>'
                : a.hardValid
                    ? '<span class="badge warn">合法非最优</span>'
                    : '<span class="badge fail">FAIL</span>';
            return `
              <button class="attempt-card${active ? ' active' : ''}" data-attempt="${esc(key)}">
                <div class="attempt-row">
                  <strong>${esc(a.model)}</strong>
                  <span class="attempt-row-right">
                    ${statusBadge}
                    <span class="attempt-expand-btn" role="button" tabindex="0" data-expand-attempt="${esc(key)}" title="居中放大查看思考链与回答">⤢</span>
                  </span>
                </div>
                <div class="attempt-row muted">
                  <span>${esc(a.representationId)} / ${esc(a.assistId)} / think=${esc(a.thinkingLevel)}</span>
                  <span>${a.totalTokens} tok · ${(a.durationMs / 1000).toFixed(2)}s</span>
                </div>
              </button>
            `;
        }).join('');
    }

    renderAttemptDetail();
}

function renderAttemptDetail() {
    const idxItem = getSelectedAttemptIndex();
    if (!idxItem) {
        el.attemptDetail.innerHTML = '<h3>回答详情</h3><div class="muted">选中左侧/上方某次回答后查看判分明细、过程核验与 DeepSeek 思考链。</div>';
        return;
    }
    const key = `${idxItem.runId}::${idxItem.taskKey}`;
    const detail = state.attemptDetailsCache.get(key);
    if (!detail) {
        el.attemptDetail.innerHTML = '<h3>回答详情</h3><div class="muted">加载中…</div>';
        return;
    }

    const reasonsHtml = detail.reasons.length
        ? `<ul style="margin:6px 0;padding-left:18px;color:#fca5a5;">${detail.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`
        : '<div style="color:#86efac;font-size:12px;margin-top:4px;">全部硬约束与最优解判定均通过。</div>';

    const claimsHtml = detail.claimChecks.length > 0
        ? `
          <details open>
            <summary>过程事实核验 (${detail.claimAccuracy === null ? '-' : pct(detail.claimAccuracy)})</summary>
            <table class="mini-table">
              <thead><tr><th>字段</th><th>引擎真值</th><th>模型汇报</th><th>核对</th></tr></thead>
              <tbody>
                ${detail.claimChecks.map(c => `
                  <tr>
                    <td>${esc(c.field)}</td>
                    <td>${esc(JSON.stringify(c.expected))}</td>
                    <td>${esc(JSON.stringify(c.actual))}</td>
                    <td style="color:${c.matched ? '#86efac' : '#fca5a5'}">${c.matched ? '✓' : '✗'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </details>
        `
        : '';

    const toolsHtml = detail.toolCalls.length > 0
        ? `
          <details>
            <summary class="summary-row">
              <span class="summary-label">工具调用 (${detail.toolCalls.length} 次)</span>
              <button type="button" class="btn-inline-expand" data-open-reader="tools" title="居中放大查看工具调用">⤢ 放大</button>
            </summary>
            <pre class="code-block">${esc(JSON.stringify(detail.toolCalls, null, 2))}</pre>
          </details>
        `
        : '';

    const thinkingList = Array.isArray(detail.thinking) ? detail.thinking : [];
    const thinkingHtml = thinkingList.length > 0
        ? thinkingList.map((block, i) => `
            <details open>
              <summary class="summary-row">
                <span class="summary-label">DeepSeek 原生思考链 #${i + 1}（${block.length} 字）</span>
                <button type="button" class="btn-inline-expand" data-open-reader="thinking" data-thinking-index="${i}" title="居中放大查看思考链">⤢ 放大</button>
              </summary>
              <pre class="thinking-block">${esc(block)}</pre>
            </details>
          `).join('')
        : '<div class="muted" style="font-size:11px;margin-top:8px;">本次调用无原生 thinking 块（可能是 mock 或未开启思考模式）。</div>';

    el.attemptDetail.innerHTML = `
      <div class="section-title">
        <span>回答详情</span>
        <div class="detail-header-right">
          ${detail.trace ? '<button type="button" class="btn-sm" data-open-reader="trace" title="查看输入 Prompt 与工具调用追踪时间线">⤢ 调用追踪</button>' : ''}
          <button type="button" class="btn-sm" data-open-reader="auto" title="居中放大查看思考链与回答">⤢ 居中放大</button>
          <span class="badge ${detail.passed ? 'pass' : 'fail'}">${detail.passed ? 'PASS' : 'FAIL'} · valid=${detail.hardValid}</span>
        </div>
      </div>
      <div class="muted" style="font-size:11px;">
        Run: ${esc(idxItem.runId)}<br>
        Token: total=${detail.usage.totalTokens} (in=${detail.usage.inputTokens}, cache=${detail.usage.cacheReadTokens}, out=${detail.usage.outputTokens}, think=${detail.usage.reasoningTokens}) · ${(detail.usage.durationMs / 1000).toFixed(2)}s
      </div>
      ${reasonsHtml}
      <details open>
        <summary class="summary-row">
          <span class="summary-label">模型答案与推理摘要</span>
          <button type="button" class="btn-inline-expand" data-open-reader="answer" title="居中放大查看模型答案与判分">⤢ 放大</button>
        </summary>
        <pre class="code-block">${esc(JSON.stringify(detail.parsedResponse ?? { parseError: detail.parseError }, null, 2))}</pre>
      </details>
      ${claimsHtml}
      ${toolsHtml}
      ${thinkingHtml}
      <details>
        <summary class="summary-row">
          <span class="summary-label">原始回复文本 (rawReply)</span>
          <button type="button" class="btn-inline-expand" data-open-reader="raw" title="居中放大查看原始回复">⤢ 放大</button>
        </summary>
        <pre class="code-block">${esc(detail.rawReply)}</pre>
      </details>
    `;
}

function renderOverview() {
    if (state.runs.length === 0) {
        el.runsTableWrap.innerHTML = '<div class="muted">暂无跑测记录。</div>';
        el.decayTableWrap.innerHTML = '<div class="muted">暂无连续剧本衰减数据。</div>';
        return;
    }

    el.runsTableWrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Run ID</th>
            <th>模式</th>
            <th>模型</th>
            <th>思考</th>
            <th>表征 / 工具</th>
            <th>最优命中率</th>
            <th>合法率</th>
            <th>无解识别</th>
            <th>事实核验</th>
            <th>总 Token</th>
            <th>题均耗时</th>
          </tr>
        </thead>
        <tbody>
          ${state.runs.map(r => `
            <tr data-jump-run="${esc(r.runId)}">
              <td style="font-family:monospace;">${esc(r.runId)}</td>
              <td><span class="badge">${esc(r.mode)}</span></td>
              <td>${esc(r.model)}</td>
              <td>${esc(r.thinkingLevel)}</td>
              <td>${esc(r.representationId)} / ${esc(r.assistId)}</td>
              <td><strong>${r.passedCount}/${r.totalTasks} (${pct(r.passRate)})</strong></td>
              <td>${r.hardValidCount}/${r.totalTasks} (${pct(r.hardValidRate)})</td>
              <td>${r.unsolvablePassed}/${r.unsolvableTotal}（误编 ${r.unsolvableFalsePositive}）</td>
              <td>${r.avgClaimAccuracy === null ? '-' : pct(r.avgClaimAccuracy)}</td>
              <td>${r.totalTokens}</td>
              <td>${(r.avgDurationMs / 1000).toFixed(2)}s</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    const runsWithDecay = state.runs.filter(r => r.continuousDecayByTurn && r.continuousDecayByTurn.length > 0);
    if (runsWithDecay.length === 0) {
        el.decayTableWrap.innerHTML = '<div class="muted">暂无包含连续剧本的跑测记录。</div>';
        return;
    }
    const maxTurns = Math.max(...runsWithDecay.map(r => Math.max(...r.continuousDecayByTurn.map(t => t.turnIndex))));
    const turnCols = Array.from({ length: maxTurns }, (_, i) => i + 1);
    el.decayTableWrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Run</th>
            <th>模型 / 表征 / 工具</th>
            ${turnCols.map(t => `<th>Turn ${t}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${runsWithDecay.map(r => `
            <tr data-jump-run="${esc(r.runId)}">
              <td style="font-family:monospace;">${esc(r.runId.slice(0, 22))}</td>
              <td>${esc(r.model)} · ${esc(r.representationId)} / ${esc(r.assistId)}</td>
              ${turnCols.map(t => {
                  const bucket = r.continuousDecayByTurn.find(b => b.turnIndex === t);
                  if (!bucket) return '<td>-</td>';
                  return `<td>${bucket.passed}/${bucket.total} (${pct(bucket.passRate)}) <span class="muted">${(bucket.avgContextBytes / 1024).toFixed(0)}KB</span></td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
}

// =============================================================================
// 棋盘绘制与交互
// =============================================================================
function getCanvasPixelScale() {
    const dpr = window.devicePixelRatio || 1;
    return Math.min(4, dpr * Math.max(1, state.view.scale));
}

function syncBaseImage(board) {
    const totalW = RULER + board.width * CELL_SIZE;
    const totalH = RULER + board.height * CELL_SIZE;
    const pixelScale = getCanvasPixelScale();
    const pixelW = Math.round(totalW * pixelScale);
    const pixelH = Math.round(totalH * pixelScale);
    if (el.overlay.width !== pixelW || el.overlay.height !== pixelH) {
        el.overlay.width = pixelW;
        el.overlay.height = pixelH;
    }
    el.overlay.style.width = `${totalW}px`;
    el.overlay.style.height = `${totalH}px`;
    el.world.style.width = `${totalW}px`;
    el.world.style.height = `${totalH}px`;

    if (board.mapImage && state.layers.base) {
        const src = `/assets/${board.mapImage}`;
        if (el.baseImage.dataset.src !== src) {
            el.baseImage.dataset.src = src;
            el.baseImage.src = src;
        }
        el.baseImage.style.left = `${RULER}px`;
        el.baseImage.style.top = `${RULER}px`;
        el.baseImage.style.width = `${board.width * CELL_SIZE}px`;
        el.baseImage.style.height = `${board.height * CELL_SIZE}px`;
        el.baseImage.classList.remove('hidden');
    } else {
        el.baseImage.classList.add('hidden');
    }
    return { totalW, totalH, pixelScale };
}

function applyTransform() {
    el.world.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
}

function fitBoard() {
    const task = getTask(state.selectedTaskKey);
    if (!task) return;
    const vw = el.viewport.clientWidth || 640;
    const vh = el.viewport.clientHeight || 480;
    const bw = RULER + task.board.width * CELL_SIZE;
    const bh = RULER + task.board.height * CELL_SIZE;
    const scale = Math.min(1.35, Math.max(0.25, Math.min((vw - 24) / bw, (vh - 24) / bh)));
    state.view.scale = scale;
    state.view.x = Math.round((vw - bw * scale) / 2);
    state.view.y = Math.round((vh - bh * scale) / 2);
    applyTransform();
    drawBoard();
}

function cellCenter(c) {
    return {
        cx: RULER + c.x * CELL_SIZE + CELL_SIZE / 2,
        cy: RULER + c.y * CELL_SIZE + CELL_SIZE / 2,
    };
}

function drawArrow(from, to, color, dashed = false) {
    const a = cellCenter(from);
    const b = cellCenter(to);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(a.cx, a.cy);
    ctx.lineTo(b.cx, b.cy);
    ctx.stroke();
    ctx.setLineDash([]);
    const angle = Math.atan2(b.cy - a.cy, b.cx - a.cx);
    const head = 9;
    ctx.beginPath();
    ctx.moveTo(b.cx, b.cy);
    ctx.lineTo(b.cx - head * Math.cos(angle - Math.PI / 6), b.cy - head * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(b.cx - head * Math.cos(angle + Math.PI / 6), b.cy - head * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

function drawPathOverlay(steps, color, offset = 0) {
    if (!Array.isArray(steps) || steps.length === 0) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3.2;
    for (let i = 1; i < steps.length; i += 1) {
        const prev = cellCenter(steps[i - 1]);
        const cur = cellCenter(steps[i]);
        ctx.beginPath();
        if (steps[i].moveType === 'jump') ctx.setLineDash([7, 5]);
        else ctx.setLineDash([]);
        ctx.moveTo(prev.cx + offset, prev.cy + offset);
        ctx.lineTo(cur.cx + offset, cur.cy + offset);
        ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let i = 0; i < steps.length; i += 1) {
        const { cx, cy } = cellCenter(steps[i]);
        ctx.beginPath();
        ctx.arc(cx + offset, cy + offset, i === steps.length - 1 ? 7 : 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0b0f16';
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(i), cx + offset, cy + offset + 0.5);
        ctx.fillStyle = color;
    }
    ctx.restore();
}

function drawBoard() {
    const task = getTask(state.selectedTaskKey);
    if (!task) return;
    const { board, groundTruth } = task;
    const { totalW: W, totalH: H, pixelScale } = syncBaseImage(board);
    ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // 标尺底板
    ctx.fillStyle = '#121822';
    ctx.fillRect(0, 0, W, RULER);
    ctx.fillRect(0, 0, RULER, H);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let x = 0; x < board.width; x += 1) {
        ctx.fillText(String(x), RULER + x * CELL_SIZE + CELL_SIZE / 2, RULER / 2);
    }
    for (let y = 0; y < board.height; y += 1) {
        ctx.fillText(String(y), RULER / 2, RULER + y * CELL_SIZE + CELL_SIZE / 2);
    }

    // 高度底色与数字
    const hasBaseImg = Boolean(board.mapImage && state.layers.base);
    for (let y = 0; y < board.height; y += 1) {
        for (let x = 0; x < board.width; x += 1) {
            const h = board.heights[y]?.[x] ?? 0;
            const px = RULER + x * CELL_SIZE;
            const py = RULER + y * CELL_SIZE;
            if (!hasBaseImg) {
                const lum = Math.min(38, 12 + Math.max(0, h) * 7);
                ctx.fillStyle = `hsl(216 26% ${lum}%)`;
                ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);
            } else if (state.layers.height && h > 0) {
                ctx.fillStyle = `rgba(250, 204, 21, ${Math.min(0.28, h * 0.09)})`;
                ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);
            }
            if (state.layers.height) {
                ctx.fillStyle = h > 0 ? 'rgba(254, 240, 138, 0.85)' : 'rgba(148, 163, 184, 0.5)';
                ctx.font = '10px ui-monospace, monospace';
                ctx.textAlign = 'right';
                ctx.textBaseline = 'top';
                ctx.fillText(String(h), px + CELL_SIZE - 3, py + 2);
            }
        }
    }

    // 地表层
    if (state.layers.surfaces) {
        for (const s of board.surfaces) {
            for (const c of s.cells) {
                const px = RULER + c.x * CELL_SIZE;
                const py = RULER + c.y * CELL_SIZE;
                if (!s.passable) {
                    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
                    ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);
                    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
                    ctx.beginPath();
                    ctx.moveTo(px + 4, py + CELL_SIZE - 4);
                    ctx.lineTo(px + CELL_SIZE - 4, py + 4);
                    ctx.stroke();
                } else if (s.dangerous) {
                    ctx.fillStyle = 'rgba(239, 68, 68, 0.36)';
                    ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);
                    ctx.fillStyle = '#fecaca';
                    ctx.font = 'bold 10px sans-serif';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'bottom';
                    ctx.fillText('危', px + 3, py + CELL_SIZE - 2);
                } else if (s.extraMoveCost > 0) {
                    ctx.fillStyle = 'rgba(217, 119, 6, 0.28)';
                    ctx.fillRect(px, py, CELL_SIZE, CELL_SIZE);
                    ctx.fillStyle = '#fde68a';
                    ctx.font = '10px sans-serif';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'bottom';
                    ctx.fillText(`+${s.extraMoveCost}`, px + 3, py + CELL_SIZE - 2);
                }
            }
        }
    }

    // 网格线
    if (state.layers.grid) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= board.width; x += 1) {
            ctx.beginPath();
            ctx.moveTo(RULER + x * CELL_SIZE + 0.5, RULER);
            ctx.lineTo(RULER + x * CELL_SIZE + 0.5, H);
            ctx.stroke();
        }
        for (let y = 0; y <= board.height; y += 1) {
            ctx.beginPath();
            ctx.moveTo(RULER, RULER + y * CELL_SIZE + 0.5);
            ctx.lineTo(W, RULER + y * CELL_SIZE + 0.5);
            ctx.stroke();
        }
    }

    // 合法区层
    const visual = groundTruth.visual ?? {};
    if (state.layers.legal && Array.isArray(visual.legalCells)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.fillStyle = 'rgba(56, 189, 248, 0.1)';
        ctx.lineWidth = 1.5;
        for (const c of visual.legalCells) {
            const px = RULER + c.x * CELL_SIZE + 2;
            const py = RULER + c.y * CELL_SIZE + 2;
            ctx.fillRect(px, py, CELL_SIZE - 4, CELL_SIZE - 4);
            ctx.strokeRect(px, py, CELL_SIZE - 4, CELL_SIZE - 4);
        }
        ctx.restore();
    }

    // 最优解层
    if (state.layers.optimal && groundTruth.solvable) {
        if (Array.isArray(visual.optimalCells)) {
            ctx.save();
            ctx.fillStyle = 'rgba(34, 197, 94, 0.28)';
            ctx.strokeStyle = '#22c55e';
            ctx.lineWidth = 2.5;
            for (const c of visual.optimalCells) {
                const px = RULER + c.x * CELL_SIZE + 2;
                const py = RULER + c.y * CELL_SIZE + 2;
                ctx.fillRect(px, py, CELL_SIZE - 4, CELL_SIZE - 4);
                ctx.strokeRect(px, py, CELL_SIZE - 4, CELL_SIZE - 4);
            }
            ctx.restore();
        }
        if (Array.isArray(visual.optimalPath)) {
            drawPathOverlay(visual.optimalPath, '#22c55e', -3);
        }
        if (Array.isArray(visual.optimalPairs) && visual.optimalPairs[0]) {
            const sample = visual.optimalPairs[0];
            drawArrow(sample.moveTo, sample.target, '#22c55e', false);
        }
    }

    // 物件层
    if (state.layers.props) {
        for (const p of board.props) {
            const px = RULER + p.gridPosition.x * CELL_SIZE;
            const py = RULER + p.gridPosition.y * CELL_SIZE;
            const isEvac = p.category === 'evacuation';
            ctx.save();
            ctx.fillStyle = isEvac ? 'rgba(16, 185, 129, 0.32)' : p.blocksMovement ? 'rgba(148, 163, 184, 0.42)' : 'rgba(245, 158, 11, 0.26)';
            ctx.strokeStyle = isEvac ? '#10b981' : p.blocksMovement ? '#cbd5e1' : '#f59e0b';
            ctx.lineWidth = 1.5;
            ctx.fillRect(px + 5, py + 5, CELL_SIZE - 10, CELL_SIZE - 10);
            ctx.strokeRect(px + 5, py + 5, CELL_SIZE - 10, CELL_SIZE - 10);
            ctx.fillStyle = '#f8fafc';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(p.name.slice(0, 2), px + CELL_SIZE / 2, py + CELL_SIZE / 2);
            ctx.restore();
        }
    }

    // 单位层
    for (const u of board.units) {
        const { cx, cy } = cellCenter(u.gridPosition);
        const isActor = u.id === task.actorId;
        const isPlayer = u.teamId === 'player';
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, CELL_SIZE * 0.37, 0, Math.PI * 2);
        ctx.fillStyle = isPlayer ? 'rgba(37, 99, 235, 0.88)' : 'rgba(220, 38, 38, 0.88)';
        ctx.fill();
        ctx.lineWidth = isActor ? 3 : 1.5;
        ctx.strokeStyle = isActor ? '#facc15' : '#f8fafc';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(u.name.slice(0, 2), cx, cy);
        ctx.restore();
    }

    // 模型答案叠层
    const attempt = getSelectedAttemptIndex();
    el.boardBanner.classList.add('hidden');
    if (state.layers.model && attempt) {
        if (!attempt.parseOk) {
            el.boardBanner.textContent = `模型输出 JSON 解析失败（${attempt.model}）`;
            el.boardBanner.classList.remove('hidden');
        } else if (attempt.parsedSolvable === false) {
            el.boardBanner.textContent = `模型判定：无解 (answer: null) — ${attempt.passed ? '正确拒答 (PASS)' : '误判无解 (FAIL)'}`;
            el.boardBanner.classList.remove('hidden');
        } else if (attempt.parsedAnswer) {
            const ans = attempt.parsedAnswer;
            if (task.answerKind === 'point' && typeof ans.x === 'number') {
                if (ans.x < 0 || ans.y < 0 || ans.x >= board.width || ans.y >= board.height) {
                    el.boardBanner.textContent = `模型给出越界坐标 (${ans.x}, ${ans.y})`;
                    el.boardBanner.classList.remove('hidden');
                } else {
                    const { cx, cy } = cellCenter(ans);
                    ctx.save();
                    ctx.strokeStyle = '#fb923c';
                    ctx.lineWidth = 3;
                    ctx.beginPath();
                    ctx.arc(cx, cy, CELL_SIZE * 0.44, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.fillStyle = '#fb923c';
                    ctx.font = 'bold 10px ui-monospace, monospace';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'top';
                    ctx.fillText('AI', RULER + ans.x * CELL_SIZE + 3, RULER + ans.y * CELL_SIZE + 2);
                    ctx.restore();
                }
            } else if (task.answerKind === 'point_set' && Array.isArray(ans)) {
                ctx.save();
                ctx.strokeStyle = '#fb923c';
                ctx.lineWidth = 3;
                ctx.fillStyle = '#fb923c';
                ctx.font = 'bold 11px ui-monospace, monospace';
                ctx.textAlign = 'left';
                ans.forEach((cell, index) => {
                    if (cell.x < 0 || cell.y < 0 || cell.x >= board.width || cell.y >= board.height) {
                        el.boardBanner.textContent = '模型提交的点集中包含越界坐标';
                        el.boardBanner.classList.remove('hidden');
                        return;
                    }
                    const { cx, cy } = cellCenter(cell);
                    ctx.beginPath();
                    ctx.arc(cx, cy, CELL_SIZE * 0.44, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.fillText(String(index + 1), cx - CELL_SIZE / 2 + 1, cy - CELL_SIZE / 2 + 10);
                });
                ctx.restore();
            } else if (task.answerKind === 'point_pair' && ans.moveTo && ans.target) {
                const inBounds = c => c.x >= 0 && c.y >= 0 && c.x < board.width && c.y < board.height;
                if (!inBounds(ans.moveTo) || !inBounds(ans.target)) {
                    el.boardBanner.textContent = `模型给出越界组合 moveTo=(${ans.moveTo.x},${ans.moveTo.y}) target=(${ans.target.x},${ans.target.y})`;
                    el.boardBanner.classList.remove('hidden');
                } else {
                    drawArrow(ans.moveTo, ans.target, '#fb923c', true);
                    const { cx, cy } = cellCenter(ans.moveTo);
                    ctx.save();
                    ctx.strokeStyle = '#fb923c';
                    ctx.lineWidth = 3;
                    ctx.beginPath();
                    ctx.arc(cx, cy, CELL_SIZE * 0.43, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }
            } else if ((task.answerKind === 'path' || task.answerKind === 'action_path') && Array.isArray(ans.steps)) {
                const validSteps = ans.steps.filter(s => s.x >= 0 && s.y >= 0 && s.x < board.width && s.y < board.height);
                if (validSteps.length !== ans.steps.length) {
                    el.boardBanner.textContent = '模型提交的路径包含越界坐标';
                    el.boardBanner.classList.remove('hidden');
                }
                drawPathOverlay(validSteps, '#fb923c', 3);
                if (task.answerKind === 'action_path' && validSteps.length === ans.steps.length
                    && ans.steps[ans.actionIndex] && ans.target && ans.target.x >= 0 && ans.target.y >= 0
                    && ans.target.x < board.width && ans.target.y < board.height) {
                    drawArrow(ans.steps[ans.actionIndex], ans.target, '#fb923c', true);
                }
            }
        }
    }

    // 悬停/选中格高亮
    const activeCell = state.hoverCell ?? state.selectedCell;
    if (activeCell) {
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(RULER + activeCell.x * CELL_SIZE + 1, RULER + activeCell.y * CELL_SIZE + 1, CELL_SIZE - 2, CELL_SIZE - 2);
        ctx.restore();
    }
}

function updateCellStatus(cell) {
    const task = getTask(state.selectedTaskKey);
    if (!task || !cell) {
        el.cellStatus.textContent = '拖动画布平移 · 滚轮缩放 · 悬停或点击格子查看详情';
        return;
    }
    const { board, groundTruth } = task;
    const h = board.heights[cell.y]?.[cell.x] ?? 0;
    const surfaces = board.surfaces.filter(s => s.cells.some(c => c.x === cell.x && c.y === cell.y)).map(s => s.name);
    const props = board.props.filter(p => p.gridPosition.x === cell.x && p.gridPosition.y === cell.y).map(p => p.name);
    const units = board.units.filter(u => u.gridPosition.x === cell.x && u.gridPosition.y === cell.y)
        .map(u => `${u.name}(${u.id}, HP ${u.hp.current}/${u.hp.max}, MOVE ${u.move.current}/${u.move.max})`);
    const isOpt = (groundTruth.visual?.optimalCells ?? []).some(c => c.x === cell.x && c.y === cell.y);
    const isLeg = (groundTruth.visual?.legalCells ?? []).some(c => c.x === cell.x && c.y === cell.y);
    const tags = [isOpt ? '★最优解' : isLeg ? '○合法格' : ''].filter(Boolean);
    const parts = [
        `(${cell.x}, ${cell.y}) 高度=${h}`,
        ...(tags.length ? [tags.join(' ')] : []),
        ...(units.length ? [`单位: ${units.join(', ')}`] : []),
        ...(props.length ? [`物件: ${props.join(', ')}`] : []),
        ...(surfaces.length ? [`地表: ${surfaces.join(', ')}`] : []),
    ];
    el.cellStatus.textContent = parts.join('  |  ');
}

function eventToCell(event) {
    const task = getTask(state.selectedTaskKey);
    if (!task) return null;
    const rect = el.viewport.getBoundingClientRect();
    const wx = (event.clientX - rect.left - state.view.x) / state.view.scale;
    const wy = (event.clientY - rect.top - state.view.y) / state.view.scale;
    const x = Math.floor((wx - RULER) / CELL_SIZE);
    const y = Math.floor((wy - RULER) / CELL_SIZE);
    if (x < 0 || y < 0 || x >= task.board.width || y >= task.board.height) return null;
    return { x, y };
}

function renderAll() {
    el.tabInspect.classList.toggle('active', state.activeTab === 'inspect');
    el.tabOverview.classList.toggle('active', state.activeTab === 'overview');
    el.inspectView.classList.toggle('hidden', state.activeTab !== 'inspect');
    el.overviewView.classList.toggle('hidden', state.activeTab !== 'overview');

    if (state.activeTab === 'inspect') {
        renderSidebar();
        renderDetailPanel();
        drawBoard();
    } else {
        renderOverview();
    }
}

// =============================================================================
// 事件绑定
// =============================================================================
el.tabInspect.addEventListener('click', () => {
    state.activeTab = 'inspect';
    renderAll();
    fitBoard();
});
el.tabOverview.addEventListener('click', () => {
    state.activeTab = 'overview';
    renderAll();
});
el.btnRefresh.addEventListener('click', () => {
    state.attemptDetailsCache.clear();
    void loadAllData(true);
});
el.runFilter.addEventListener('change', () => {
    state.runFilter = el.runFilter.value;
    syncSelectedAttemptForCurrentTask();
    renderAll();
});

el.catFilters.addEventListener('click', event => {
    const btn = event.target.closest('[data-cat]');
    if (!btn) return;
    state.categoryFilter = btn.dataset.cat;
    renderSidebar();
});

function handleTaskSelect(taskKey) {
    if (!taskKey || taskKey === state.selectedTaskKey) return;
    state.selectedTaskKey = taskKey;
    state.hoverCell = null;
    state.selectedCell = null;
    syncSelectedAttemptForCurrentTask();
    renderAll();
    fitBoard();
}

el.standaloneList.addEventListener('click', event => {
    const item = event.target.closest('[data-task]');
    if (item) handleTaskSelect(item.dataset.task);
});
el.scenarioList.addEventListener('click', event => {
    const item = event.target.closest('[data-task]');
    if (item) handleTaskSelect(item.dataset.task);
});

el.attemptList.addEventListener('click', event => {
    const expandBtn = event.target.closest('[data-expand-attempt]');
    const card = event.target.closest('[data-attempt]');
    if (!card) return;
    state.selectedAttemptKey = card.dataset.attempt;
    const [runId, ...rest] = state.selectedAttemptKey.split('::');
    const taskKey = rest.join('::');
    renderDetailPanel();
    drawBoard();
    void ensureAttemptDetail(runId, taskKey);
    if (expandBtn) {
        openAttemptReader('auto');
    }
});

el.attemptList.addEventListener('dblclick', event => {
    const card = event.target.closest('[data-attempt]');
    if (!card) return;
    state.selectedAttemptKey = card.dataset.attempt;
    openAttemptReader('auto');
});

el.attemptDetail.addEventListener('click', event => {
    const btn = event.target.closest('[data-open-reader]');
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    const tab = btn.dataset.openReader || 'auto';
    const thinkingIndex = Number(btn.dataset.thinkingIndex ?? 0) || 0;
    openAttemptReader(tab, thinkingIndex);
});

el.overviewView.addEventListener('click', event => {
    const row = event.target.closest('[data-jump-run]');
    if (!row) return;
    state.runFilter = row.dataset.jumpRun;
    el.runFilter.value = state.runFilter;
    state.activeTab = 'inspect';
    syncSelectedAttemptForCurrentTask();
    renderAll();
    fitBoard();
});

el.layerControls.addEventListener('change', event => {
    const input = event.target.closest('input[type="checkbox"]');
    if (!input) return;
    state.layers[input.value] = input.checked;
    drawBoard();
});

el.btnFit.addEventListener('click', fitBoard);
el.btnZoomIn.addEventListener('click', () => {
    state.view.scale = Math.min(2.5, state.view.scale * 1.2);
    applyTransform();
    drawBoard();
});
el.btnZoomOut.addEventListener('click', () => {
    state.view.scale = Math.max(0.2, state.view.scale / 1.2);
    applyTransform();
    drawBoard();
});

el.viewport.addEventListener('wheel', event => {
    event.preventDefault();
    const rect = el.viewport.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = Math.min(2.5, Math.max(0.2, state.view.scale * factor));
    state.view.x = mx - ((mx - state.view.x) * nextScale) / state.view.scale;
    state.view.y = my - ((my - state.view.y) * nextScale) / state.view.scale;
    const scaleChanged = nextScale !== state.view.scale;
    state.view.scale = nextScale;
    applyTransform();
    if (scaleChanged) drawBoard();
}, { passive: false });

el.viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    state.drag = {
        startX: event.clientX,
        startY: event.clientY,
        originX: state.view.x,
        originY: state.view.y,
        moved: false,
    };
    el.viewport.classList.add('dragging');
    el.viewport.setPointerCapture(event.pointerId);
});

el.viewport.addEventListener('pointermove', event => {
    if (state.drag) {
        const dx = event.clientX - state.drag.startX;
        const dy = event.clientY - state.drag.startY;
        if (Math.hypot(dx, dy) > 4) state.drag.moved = true;
        state.view.x = state.drag.originX + dx;
        state.view.y = state.drag.originY + dy;
        applyTransform();
        return;
    }
    const cell = eventToCell(event);
    const prev = state.hoverCell;
    if (cell?.x !== prev?.x || cell?.y !== prev?.y) {
        state.hoverCell = cell;
        updateCellStatus(cell ?? state.selectedCell);
        drawBoard();
    }
});

el.viewport.addEventListener('pointerup', event => {
    if (!state.drag) return;
    const moved = state.drag.moved;
    state.drag = null;
    el.viewport.classList.remove('dragging');
    if (!moved) {
        state.selectedCell = eventToCell(event);
        updateCellStatus(state.selectedCell);
        drawBoard();
    }
});

el.viewport.addEventListener('pointerleave', () => {
    state.hoverCell = null;
    updateCellStatus(state.selectedCell);
    drawBoard();
});

window.addEventListener('resize', () => {
    if (state.activeTab === 'inspect') fitBoard();
});

// =========================================================================
// 在线跑测控制与实时思考流（SSE）
// =========================================================================

function showRunnerHint(text, isError = false) {
    if (!text) {
        el.runnerHint.classList.add('hidden');
        el.runnerHint.textContent = '';
        el.runnerHint.classList.remove('error');
        return;
    }
    el.runnerHint.textContent = text;
    el.runnerHint.classList.toggle('error', isError);
    el.runnerHint.classList.remove('hidden');
}

function scrollPreToBottomIfNear(preEl) {
    const gap = preEl.scrollHeight - preEl.scrollTop - preEl.clientHeight;
    if (gap < 80) {
        preEl.scrollTop = preEl.scrollHeight;
    }
}

function renderLiveToolEvents() {
    const tools = state.liveJob?.toolEvents ?? [];
    if (tools.length === 0) {
        el.liveToolEvents.classList.add('hidden');
        el.liveToolEvents.innerHTML = '';
        return;
    }
    el.liveToolEvents.classList.remove('hidden');
    el.liveToolEvents.innerHTML = tools.map(t => {
        const badgeCls = t.status === 'running' ? 'info' : t.status === 'error' ? 'fail' : 'pass';
        const badgeText = t.status === 'running' ? '执行中' : t.status === 'error' ? '失败' : '完成';
        const argsStr = JSON.stringify(t.args ?? {});
        return `
          <div class="live-tool-item">
            <span class="live-tool-args" title="${esc(argsStr)}"><strong>${esc(t.toolName)}</strong> ${esc(argsStr)}</span>
            <span class="badge ${badgeCls}">${badgeText}</span>
          </div>
        `;
    }).join('');
}

function renderLiveResultsFeed() {
    const items = state.liveJob?.recentResults ?? [];
    if (items.length === 0) {
        el.liveResultsWrap.classList.add('hidden');
        el.liveResultsFeed.innerHTML = '';
        return;
    }
    el.liveResultsWrap.classList.remove('hidden');
    el.liveResultsFeed.innerHTML = items.map(item => `
      <button class="live-result-item" data-live-jump="${esc(item.taskKey)}">
        <span>${esc(item.caseId)}</span>
        <span class="badge ${item.passed ? 'pass' : 'fail'}">${item.passed ? 'PASS' : 'FAIL'} · ${(item.durationMs / 1000).toFixed(1)}s</span>
      </button>
    `).join('');
}

function renderRunnerUI() {
    const job = state.liveJob;
    const isRunning = job?.status === 'running';

    el.btnRunStart.disabled = isRunning;
    el.btnRunStart.textContent = isRunning ? '运行中…' : '▶ 运行测试';
    el.btnRunAbort.classList.toggle('hidden', !isRunning);
    el.runScope.disabled = isRunning;
    el.runAssist.disabled = isRunning;
    el.runThinking.disabled = isRunning;
    el.runMode.disabled = isRunning;

    if (!job || job.status === 'idle') {
        el.runStatusBadge.className = 'badge';
        el.runStatusBadge.textContent = '空闲';
    } else if (job.status === 'running') {
        el.runStatusBadge.className = 'badge info';
        el.runStatusBadge.textContent = `运行中 ${job.completedTasks}/${job.totalTasks} · 通过 ${job.passedTasks}`;
    } else if (job.status === 'done') {
        el.runStatusBadge.className = 'badge pass';
        el.runStatusBadge.textContent = `已完成 ${job.passedTasks}/${job.completedTasks}`;
    } else if (job.status === 'aborted') {
        el.runStatusBadge.className = 'badge warn';
        el.runStatusBadge.textContent = `已中止 ${job.completedTasks}/${job.totalTasks}`;
    } else {
        el.runStatusBadge.className = 'badge fail';
        el.runStatusBadge.textContent = '运行出错';
    }

    const shouldShowLive = Boolean(job && job.status !== 'idle' && !state.livePanelDismissed);
    el.liveStreamPanel.classList.toggle('hidden', !shouldShowLive);
    if (!shouldShowLive) return;

    if (job.currentTask) {
        el.liveTaskTitle.textContent = `[${job.currentTask.index}/${job.currentTask.totalTasks}] ${job.currentTask.caseId}`;
    } else if (job.status === 'done') {
        el.liveTaskTitle.textContent = `已完成（通过 ${job.passedTasks}/${job.completedTasks}）`;
    } else if (job.status === 'aborted') {
        el.liveTaskTitle.textContent = `已中止（已完成 ${job.completedTasks}/${job.totalTasks}）`;
    } else if (job.status === 'error') {
        el.liveTaskTitle.textContent = '运行出错';
    } else {
        el.liveTaskTitle.textContent = '准备中…';
    }

    const thinking = job.thinkingText ?? '';
    el.liveThinkingText.textContent = thinking || (isRunning ? '等待模型思考输出…' : '（无原生思考链输出）');
    scrollPreToBottomIfNear(el.liveThinkingText);

    const reply = job.replyText ?? '';
    el.liveReplyWrap.classList.toggle('hidden', !reply);
    if (reply) {
        el.liveReplyText.textContent = reply;
        scrollPreToBottomIfNear(el.liveReplyText);
    }

    renderLiveToolEvents();
    renderLiveResultsFeed();
    if (state.readerModal.open && state.readerModal.source === 'live') {
        renderReaderModal();
    }
}

async function refreshRunsAndSelect(runId, taskKey) {
    try {
        const runsData = await fetchJson('/api/runs');
        state.runs = runsData.runs ?? [];
        state.attemptsByTaskKey = runsData.attemptsByTaskKey ?? {};
        state.logRoot = runsData.logRoot ?? state.logRoot;
        el.runCountBadge.textContent = `${state.catalog.tasks.length} 题/轮 · ${state.runs.length} 次跑测`;
        renderRunFilter();

        if (runId && taskKey) {
            const key = `${runId}::${taskKey}`;
            state.attemptDetailsCache.delete(key);
            if (state.selectedTaskKey === taskKey) {
                if (state.runFilter && state.runFilter !== runId) {
                    state.runFilter = '';
                    el.runFilter.value = '';
                }
                state.selectedAttemptKey = key;
                void ensureAttemptDetail(runId, taskKey);
            }
        }
        renderSidebar();
        renderDetailPanel();
        drawBoard();
        if (state.activeTab === 'overview') renderOverview();
    } catch {
        // ignore transient refresh errors while running
    }
}

function handleLiveSseEvent(event) {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'snapshot') {
        state.liveJob = event.job;
        if (event.job?.status === 'running') {
            state.livePanelDismissed = false;
            if (!state.liveTaskStartedAt) state.liveTaskStartedAt = Date.now();
        }
        renderRunnerUI();
        return;
    }
    if (!state.liveJob) {
        state.liveJob = {
            status: 'running',
            runId: event.runId ?? null,
            totalTasks: event.totalTasks ?? 0,
            completedTasks: 0,
            passedTasks: 0,
            currentTask: null,
            thinkingText: '',
            replyText: '',
            toolEvents: [],
            recentResults: [],
        };
    }

    if (event.type === 'run_start') {
        state.livePanelDismissed = false;
        state.liveJob.status = 'running';
        state.liveJob.runId = event.runId;
        state.liveJob.totalTasks = event.totalTasks;
        showRunnerHint('');
        renderRunnerUI();
        return;
    }

    if (event.type === 'task_start') {
        state.livePanelDismissed = false;
        state.liveTaskStartedAt = Date.now();
        state.liveJob.currentTask = {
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
        state.liveJob.thinkingText = '';
        state.liveJob.replyText = '';
        state.liveJob.toolEvents = [];
        if (el.chkFollowLive.checked && getTask(event.taskKey) && state.selectedTaskKey !== event.taskKey) {
            handleTaskSelect(event.taskKey);
        }
        renderRunnerUI();
        return;
    }

    if (event.type === 'thinking_delta') {
        state.liveJob.thinkingText = (state.liveJob.thinkingText ?? '') + event.delta;
        if (!state.livePanelDismissed) {
            el.liveThinkingText.textContent = state.liveJob.thinkingText;
            scrollPreToBottomIfNear(el.liveThinkingText);
        }
        syncLiveReaderDelta('thinking');
        return;
    }

    if (event.type === 'text_delta') {
        state.liveJob.replyText = (state.liveJob.replyText ?? '') + event.delta;
        if (!state.livePanelDismissed) {
            el.liveReplyWrap.classList.remove('hidden');
            el.liveReplyText.textContent = state.liveJob.replyText;
            scrollPreToBottomIfNear(el.liveReplyText);
        }
        syncLiveReaderDelta('reply');
        return;
    }

    if (event.type === 'tool_start') {
        state.liveJob.toolEvents.push({
            toolName: event.toolName,
            args: event.args,
            status: 'running',
        });
        renderLiveToolEvents();
        if (state.readerModal.open && state.readerModal.source === 'live' && state.readerModal.tab === 'trace') {
            renderReaderModal();
        }
        return;
    }

    if (event.type === 'tool_end') {
        const last = [...state.liveJob.toolEvents].reverse().find(t => t.toolName === event.toolName && t.status === 'running');
        if (last) {
            last.status = event.isError ? 'error' : 'done';
            if (event.result !== undefined) last.result = event.result;
            if (typeof event.durationMs === 'number') last.durationMs = event.durationMs;
        }
        renderLiveToolEvents();
        if (state.readerModal.open && state.readerModal.source === 'live' && state.readerModal.tab === 'trace') {
            renderReaderModal();
        }
        return;
    }

    if (event.type === 'task_done') {
        state.liveJob.completedTasks += 1;
        if (event.result?.passed) state.liveJob.passedTasks += 1;
        state.liveJob.recentResults.unshift({
            taskKey: event.taskKey,
            caseId: event.result.caseId,
            title: event.result.title,
            passed: event.result.passed,
            hardValid: event.result.hardValid,
            optimalHit: event.result.optimalHit,
            durationMs: event.result.usage?.durationMs ?? 0,
            totalTokens: event.result.usage?.totalTokens ?? 0,
        });
        renderRunnerUI();
        void refreshRunsAndSelect(event.runId, event.taskKey);
        return;
    }

    if (event.type === 'run_done') {
        state.liveJob.status = event.aborted ? 'aborted' : 'done';
        state.liveJob.currentTask = null;
        state.liveTaskStartedAt = null;
        el.liveElapsed.textContent = '';
        renderRunnerUI();
        void refreshRunsAndSelect(event.runId, state.selectedTaskKey);
        return;
    }

    if (event.type === 'run_error') {
        state.liveJob.status = event.aborted ? 'aborted' : 'error';
        state.liveJob.currentTask = null;
        state.liveTaskStartedAt = null;
        el.liveElapsed.textContent = '';
        showRunnerHint(event.error || '跑测执行失败', !event.aborted);
        renderRunnerUI();
    }
}

async function initRunnerPanel() {
    try {
        const status = await fetchJson('/api/run/status');
        state.runnerInfo = {
            hasApiKey: Boolean(status.hasApiKey),
            defaultModel: status.defaultModel ?? 'deepseek-chat',
            assistProfiles: status.assistProfiles ?? [],
        };
        if (status.assistProfiles?.length) {
            const prev = el.runAssist.value;
            el.runAssist.innerHTML = status.assistProfiles
                .map(p => `<option value="${esc(p.id)}"${p.id === prev ? ' selected' : ''}>${esc(p.id)}</option>`)
                .join('');
        }
        if (!state.runnerInfo.hasApiKey) {
            showRunnerHint('未检测到 DEEPSEEK_API_KEY（可切到「离线模拟」体验，或在 apps/server/.env 中配置密钥后重启查看器）');
        }
        if (status.job) {
            state.liveJob = status.job;
            if (status.job.status === 'running') {
                state.liveTaskStartedAt = Date.now();
            }
        }
        renderRunnerUI();
    } catch {
        // ignore if server doesn't expose run status
    }

    const es = new EventSource('/api/run/stream');
    state.liveEventSource = es;
    es.onmessage = msg => {
        try {
            handleLiveSseEvent(JSON.parse(msg.data));
        } catch {
            // ignore malformed event
        }
    };
}

setInterval(() => {
    if (state.liveJob?.status === 'running' && state.liveTaskStartedAt) {
        const sec = ((Date.now() - state.liveTaskStartedAt) / 1000).toFixed(1);
        el.liveElapsed.textContent = `${sec}s`;
    }
}, 250);

el.btnRunStart.addEventListener('click', async () => {
    const scopeChoice = el.runScope.value;
    const modeRaw = el.runMode.value;
    const isDryRun = modeRaw.startsWith('dry-run:');
    const mode = isDryRun ? 'dry-run' : 'live';
    const mockStrategy = isDryRun ? modeRaw.split(':')[1] : 'optimal';
    const task = getTask(state.selectedTaskKey);

    const payload = {
        mode,
        mockStrategy,
        assistId: el.runAssist.value,
        thinkingLevel: el.runThinking.value,
    };

    if (scopeChoice === 'current') {
        if (!task) {
            showRunnerHint('请先在左侧选择一道题目或连续剧本', true);
            return;
        }
        if (task.kind === 'continuous_turn' && task.scenarioId) {
            payload.scope = 'scenario';
            payload.scenarioId = task.scenarioId;
        } else {
            payload.scope = 'case';
            payload.caseId = task.caseId;
        }
    } else if (scopeChoice === 'category') {
        payload.scope = 'category';
        payload.category = state.categoryFilter;
    } else {
        payload.scope = 'all';
    }

    if (mode === 'live' && (payload.scope === 'all' || (payload.scope === 'category' && payload.category === 'all'))) {
        const count = payload.scope === 'all'
            ? state.catalog.tasks.length
            : state.catalog.tasks.filter(t => t.kind === 'standalone').length;
        if (!window.confirm(`即将调用真模型（${payload.assistId} / thinking=${payload.thinkingLevel}）运行 ${count} 项任务，确定开始吗？`)) {
            return;
        }
    }

    showRunnerHint('');
    state.livePanelDismissed = false;
    try {
        const res = await fetch('/api/run/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
            showRunnerHint(data.error || `启动失败（HTTP ${res.status}）`, true);
            return;
        }
        state.liveJob = data.job;
        state.liveTaskStartedAt = Date.now();
        renderRunnerUI();
    } catch (error) {
        showRunnerHint(error instanceof Error ? error.message : String(error), true);
    }
});

el.btnRunAbort.addEventListener('click', async () => {
    el.btnRunAbort.disabled = true;
    try {
        await fetch('/api/run/abort', { method: 'POST' });
    } finally {
        el.btnRunAbort.disabled = false;
    }
});

el.btnExpandLive.addEventListener('click', () => {
    openLiveReader();
});

el.btnHideLive.addEventListener('click', () => {
    state.livePanelDismissed = true;
    renderRunnerUI();
});

// =========================================================================
// 居中放大阅读弹窗 (Reader Modal)
// =========================================================================

function applyReaderFontSize() {
    el.readerModal.style.setProperty('--reader-font-size', `${state.readerModal.fontSize}px`);
}

function openAttemptReader(tab = 'auto', thinkingIndex = 0) {
    const idxItem = getSelectedAttemptIndex();
    if (!idxItem) return;
    const key = `${idxItem.runId}::${idxItem.taskKey}`;
    const detail = state.attemptDetailsCache.get(key);
    let targetTab = tab;
    if (targetTab === 'auto') {
        const hasThinking = Array.isArray(detail?.thinking) && detail.thinking.length > 0;
        targetTab = hasThinking ? 'thinking' : 'answer';
    }
    state.readerModal.open = true;
    state.readerModal.source = 'attempt';
    state.readerModal.tab = targetTab;
    state.readerModal.thinkingIndex = thinkingIndex;
    el.readerModal.classList.remove('hidden');
    applyReaderFontSize();
    renderReaderModal();
    if (!detail) {
        void ensureAttemptDetail(idxItem.runId, idxItem.taskKey);
    }
}

function openLiveReader() {
    if (!state.liveJob) return;
    state.readerModal.open = true;
    state.readerModal.source = 'live';
    state.readerModal.tab = 'thinking';
    el.readerModal.classList.remove('hidden');
    applyReaderFontSize();
    renderReaderModal();
}

function closeReaderModal() {
    state.readerModal.open = false;
    el.readerModal.classList.add('hidden');
}

function navigateReaderAttempt(delta) {
    if (state.readerModal.source !== 'attempt') return;
    const attempts = getAttemptsForTask(state.selectedTaskKey);
    if (attempts.length <= 1) return;
    const curIdx = attempts.findIndex(a => `${a.runId}::${a.taskKey}` === state.selectedAttemptKey);
    const nextIdx = (curIdx === -1 ? 0 : curIdx + delta);
    if (nextIdx < 0 || nextIdx >= attempts.length) return;
    const next = attempts[nextIdx];
    state.selectedAttemptKey = `${next.runId}::${next.taskKey}`;
    state.readerModal.thinkingIndex = 0;
    renderDetailPanel();
    drawBoard();
    renderReaderModal();
    void ensureAttemptDetail(next.runId, next.taskKey);
}

function syncLiveReaderDelta(kind) {
    if (!state.readerModal.open || state.readerModal.source !== 'live') return;
    const preId = kind === 'thinking' ? 'readerLiveThinking' : 'readerLiveReply';
    const pre = document.getElementById(preId);
    if (!pre) return;
    if (kind === 'thinking') {
        pre.textContent = state.liveJob?.thinkingText ?? '';
    } else {
        pre.textContent = state.liveJob?.replyText ?? '';
    }
    scrollPreToBottomIfNear(el.readerBody);
}

function formatTracePayload(value) {
    if (value === undefined) return '（无）';
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && Array.isArray(value.content)) {
        const textBlocks = value.content
            .filter(item => item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string')
            .map(item => item.text);
        if (textBlocks.length === value.content.length && textBlocks.length > 0) {
            return textBlocks.join('\n');
        }
    }
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

function renderAttemptTraceHtml(trace) {
    if (!trace) {
        return '<div class="reader-empty">本次跑测没有对应的 Agent 调用追踪日志（例如离线 dry-run 模拟，或日志文件已移除）。</div>';
    }

    const systemHtml = trace.systemPrompt
        ? `
          <details class="trace-details">
            <summary>System Prompt（${trace.systemPrompt.length} 字）</summary>
            <pre class="reader-pre trace-code">${esc(trace.systemPrompt)}</pre>
          </details>
        `
        : '';

    const userHtml = trace.userPrompt
        ? `
          <details class="trace-details" open>
            <summary>本轮 User Prompt / 地图状态输入（${trace.userPrompt.length} 字）</summary>
            <pre class="reader-pre trace-code">${esc(trace.userPrompt)}</pre>
          </details>
        `
        : '';

    const fullMessagesHtml = trace.inputMessages.length > 2
        ? `
          <details class="trace-details">
            <summary>完整上下文消息历史（共 ${trace.inputMessages.length} 条，含连续剧本前序轮次）</summary>
            ${trace.inputMessages.map((msg, i) => `
              <div class="trace-msg-card">
                <div class="trace-msg-role">#${i + 1} ${esc(msg.role)}${msg.toolName ? ` · ${esc(msg.toolName)}` : ''}${msg.isError ? ' [ERROR]' : ''}</div>
                <pre class="reader-pre trace-code">${esc(msg.text || JSON.stringify(msg.toolCalls ?? [], null, 2))}</pre>
              </div>
            `).join('')}
          </details>
        `
        : '';

    const stepsHtml = trace.steps.length === 0
        ? '<div class="reader-empty">未记录到模型或工具调用步骤。</div>'
        : trace.steps.map((step, idx) => {
            if (step.kind === 'llm_call') {
                const dur = `${(step.durationMs / 1000).toFixed(2)}s`;
                const thinkingBlock = step.thinking.length > 0
                    ? `
                      <details class="trace-details">
                        <summary>思考链（${step.thinking.reduce((s, b) => s + b.length, 0)} 字）</summary>
                        <pre class="reader-pre thinking trace-code">${esc(step.thinking.join('\n\n---\n\n'))}</pre>
                      </details>
                    `
                    : '';
                const requestedToolsBlock = step.toolCalls.length > 0
                    ? `
                      <div class="trace-io-col">
                        <div class="trace-label">发起工具请求（${step.toolCalls.length}）</div>
                        <pre class="reader-pre trace-code">${esc(JSON.stringify(step.toolCalls, null, 2))}</pre>
                      </div>
                    `
                    : '';
                const textBlock = step.text
                    ? `
                      <details class="trace-details" ${step.toolCalls.length === 0 ? 'open' : ''}>
                        <summary>模型输出文本（${step.text.length} 字）</summary>
                        <pre class="reader-pre trace-code">${esc(step.text)}</pre>
                      </details>
                    `
                    : '';
                const errorBlock = step.error
                    ? `<div class="runner-hint error">调用异常：${esc(step.error)}</div>`
                    : '';
                return `
                  <article class="trace-step${step.failed ? ' trace-step-error' : ''}">
                    <div class="trace-step-header">
                      <span class="trace-step-title">
                        <span class="trace-step-index">#${idx + 1}</span>
                        <span>LLM 调用 · ${esc(step.model)}</span>
                      </span>
                      <span class="trace-step-badges">
                        <span class="badge ${step.failed ? 'fail' : 'info'}">${esc(step.stopReason || (step.failed ? 'error' : 'ok'))}</span>
                        <span class="badge">${dur}</span>
                        <span class="badge">${step.totalTokens} tok</span>
                      </span>
                    </div>
                    <div class="trace-step-meta">callId=${step.callId} · msgs=${step.messageCount} · ctx=${(step.contextBytes / 1024).toFixed(1)}KB · in=${step.inputTokens} (cache=${step.cacheReadTokens}) / out=${step.outputTokens} (think=${step.reasoningTokens})${step.thinkingLevel ? ` · think=${esc(step.thinkingLevel)}` : ''}</div>
                    ${errorBlock}
                    ${thinkingBlock}
                    ${requestedToolsBlock}
                    ${textBlock}
                  </article>
                `;
            }

            const statusCls = step.isError ? 'fail' : step.executed ? 'pass' : 'warn';
            const statusText = step.isError ? '失败' : step.executed ? '完成' : '未执行';
            const durBadge = typeof step.durationMs === 'number'
                ? `<span class="badge">${step.durationMs.toFixed(0)}ms</span>`
                : '';
            return `
              <article class="trace-step trace-step-tool${step.isError ? ' trace-step-error' : ''}">
                <div class="trace-step-header">
                  <span class="trace-step-title">
                    <span class="trace-step-index">#${idx + 1}</span>
                    <span>工具调用 · ${esc(step.toolName)}</span>
                  </span>
                  <span class="trace-step-badges">
                    <span class="badge ${statusCls}">${statusText}</span>
                    ${durBadge}
                  </span>
                </div>
                <div class="trace-io-grid">
                  <div class="trace-io-col">
                    <div class="trace-label">入参 (args)</div>
                    <pre class="reader-pre trace-code">${esc(formatTracePayload(step.args))}</pre>
                  </div>
                  <div class="trace-io-col">
                    <div class="trace-label">返回值 (result)</div>
                    <pre class="reader-pre trace-code">${esc(formatTracePayload(step.result))}</pre>
                  </div>
                </div>
              </article>
            `;
        }).join('');

    return `
      <section class="reader-section">
        <div class="reader-section-title">
          <span>模型输入上下文</span>
          <span class="muted">日志：${esc(trace.logFile)} · taskId=${trace.taskId}</span>
        </div>
        ${systemHtml}
        ${userHtml}
        ${fullMessagesHtml}
      </section>
      <section class="reader-section">
        <div class="reader-section-title">
          <span>Agent 调用时间线</span>
          <span class="muted">共 ${trace.steps.length} 步</span>
        </div>
        <div class="trace-timeline">${stepsHtml}</div>
      </section>
    `;
}

function renderLiveTraceHtml(job) {
    const task = job?.currentTask;
    const tools = job?.toolEvents ?? [];
    const systemHtml = task?.systemPrompt
        ? `
          <details class="trace-details">
            <summary>System Prompt（${task.systemPrompt.length} 字）</summary>
            <pre class="reader-pre trace-code">${esc(task.systemPrompt)}</pre>
          </details>
        `
        : '';
    const userHtml = task?.userPrompt
        ? `
          <details class="trace-details">
            <summary>本轮 User Prompt / 地图状态输入（${task.userPrompt.length} 字）</summary>
            <pre class="reader-pre trace-code">${esc(task.userPrompt)}</pre>
          </details>
        `
        : '';
    const toolsHtml = tools.length === 0
        ? '<div class="muted" style="font-size:12px;">本次尚未触发工具调用。</div>'
        : tools.map((t, idx) => {
            const statusCls = t.status === 'running' ? 'info' : t.status === 'error' ? 'fail' : 'pass';
            const statusText = t.status === 'running' ? '执行中' : t.status === 'error' ? '失败' : '完成';
            const durBadge = typeof t.durationMs === 'number' ? `<span class="badge">${t.durationMs.toFixed(0)}ms</span>` : '';
            return `
              <article class="trace-step trace-step-tool${t.status === 'error' ? ' trace-step-error' : ''}">
                <div class="trace-step-header">
                  <span class="trace-step-title">
                    <span class="trace-step-index">#${idx + 1}</span>
                    <span>工具调用 · ${esc(t.toolName)}</span>
                  </span>
                  <span class="trace-step-badges">
                    <span class="badge ${statusCls}">${statusText}</span>
                    ${durBadge}
                  </span>
                </div>
                <div class="trace-io-grid">
                  <div class="trace-io-col">
                    <div class="trace-label">入参 (args)</div>
                    <pre class="reader-pre trace-code">${esc(formatTracePayload(t.args))}</pre>
                  </div>
                  <div class="trace-io-col">
                    <div class="trace-label">返回值 (result)</div>
                    <pre class="reader-pre trace-code">${esc(t.status === 'running' ? '执行中…' : formatTracePayload(t.result))}</pre>
                  </div>
                </div>
              </article>
            `;
        }).join('');

    return `
      ${(systemHtml || userHtml) ? `
        <section class="reader-section">
          <div class="reader-section-title"><span>当前输入上下文</span></div>
          ${systemHtml}
          ${userHtml}
        </section>
      ` : ''}
      <section class="reader-section">
        <div class="reader-section-title">
          <span>实时工具调用</span>
          <span class="muted">${tools.length} 次</span>
        </div>
        <div class="trace-timeline">${toolsHtml}</div>
      </section>
    `;
}

function getReaderCopyText() {
    if (state.readerModal.source === 'live') {
        const job = state.liveJob;
        if (!job) return '';
        if (state.readerModal.tab === 'reply') return job.replyText ?? '';
        if (state.readerModal.tab === 'trace') {
            return JSON.stringify({
                systemPrompt: job.currentTask?.systemPrompt ?? null,
                userPrompt: job.currentTask?.userPrompt ?? null,
                toolEvents: job.toolEvents ?? [],
            }, null, 2);
        }
        return job.thinkingText ?? '';
    }
    const idxItem = getSelectedAttemptIndex();
    if (!idxItem) return '';
    const detail = state.attemptDetailsCache.get(`${idxItem.runId}::${idxItem.taskKey}`);
    if (!detail) return '';
    const tab = state.readerModal.tab;
    if (tab === 'thinking') {
        const blocks = Array.isArray(detail.thinking) ? detail.thinking : [];
        return blocks.join('\n\n====================\n\n');
    }
    if (tab === 'answer') {
        return JSON.stringify(detail.parsedResponse ?? { parseError: detail.parseError }, null, 2);
    }
    if (tab === 'trace') {
        return JSON.stringify(detail.trace ?? null, null, 2);
    }
    if (tab === 'tools') {
        return JSON.stringify(detail.toolCalls ?? [], null, 2);
    }
    if (tab === 'raw') {
        return detail.rawReply ?? '';
    }
    return '';
}

function renderReaderModal() {
    if (!state.readerModal.open) return;

    if (state.readerModal.source === 'live') {
        const job = state.liveJob;
        const isRunning = job?.status === 'running';
        const title = job?.currentTask
            ? `实时思考 · [${job.currentTask.index}/${job.currentTask.totalTasks}] ${job.currentTask.caseId} ${job.currentTask.title ?? ''}`
            : '实时思考过程';
        el.readerTitle.textContent = title;
        el.readerStatusBadge.className = `badge ${isRunning ? 'info' : job?.status === 'done' ? 'pass' : job?.status === 'error' ? 'fail' : 'warn'}`;
        el.readerStatusBadge.textContent = isRunning ? '运行中' : (job?.status ?? '空闲');
        el.readerMeta.textContent = job?.config
            ? `${job.config.model} · ${job.config.representationId} / ${job.config.assistId} / think=${job.config.thinkingLevel}`
            : '';
        el.readerAttemptNav.classList.add('hidden');

        const tabs = [
            { id: 'thinking', label: `思考链 (${(job?.thinkingText ?? '').length} 字)` },
            { id: 'reply', label: `实时输出 (${(job?.replyText ?? '').length} 字)` },
            { id: 'trace', label: `输入与工具 (${(job?.toolEvents ?? []).length})` },
        ];
        if (!tabs.some(t => t.id === state.readerModal.tab)) {
            state.readerModal.tab = 'thinking';
        }
        el.readerTabs.innerHTML = tabs
            .map(t => `<button type="button" class="reader-tab${state.readerModal.tab === t.id ? ' active' : ''}" data-reader-tab="${t.id}">${esc(t.label)}</button>`)
            .join('');

        if (state.readerModal.tab === 'thinking') {
            const text = job?.thinkingText || (isRunning ? '等待模型思考输出…' : '（无原生思考链输出）');
            el.readerBody.innerHTML = `<pre id="readerLiveThinking" class="reader-pre thinking">${esc(text)}</pre>`;
            scrollPreToBottomIfNear(el.readerBody);
        } else if (state.readerModal.tab === 'reply') {
            const text = job?.replyText || (isRunning ? '等待模型正式输出…' : '（暂无输出）');
            el.readerBody.innerHTML = `<pre id="readerLiveReply" class="reader-pre">${esc(text)}</pre>`;
            scrollPreToBottomIfNear(el.readerBody);
        } else {
            el.readerBody.innerHTML = renderLiveTraceHtml(job);
        }
        return;
    }

    const task = getTask(state.selectedTaskKey);
    const idxItem = getSelectedAttemptIndex();
    const attempts = getAttemptsForTask(state.selectedTaskKey);
    const curPos = idxItem ? attempts.findIndex(a => `${a.runId}::${a.taskKey}` === state.selectedAttemptKey) : -1;

    if (attempts.length > 1 && curPos !== -1) {
        el.readerAttemptNav.classList.remove('hidden');
        el.readerAttemptPos.textContent = `${curPos + 1} / ${attempts.length}`;
        el.btnReaderPrev.disabled = curPos <= 0;
        el.btnReaderNext.disabled = curPos >= attempts.length - 1;
    } else {
        el.readerAttemptNav.classList.add('hidden');
    }

    if (!idxItem) {
        el.readerTitle.textContent = '回答详情';
        el.readerStatusBadge.className = 'badge';
        el.readerStatusBadge.textContent = '';
        el.readerMeta.textContent = '';
        el.readerTabs.innerHTML = '';
        el.readerBody.innerHTML = '<div class="reader-empty">当前未选中历史回答。</div>';
        return;
    }

    const key = `${idxItem.runId}::${idxItem.taskKey}`;
    const detail = state.attemptDetailsCache.get(key);
    el.readerTitle.textContent = task ? `${task.caseId} · ${task.title}` : idxItem.taskKey;
    el.readerStatusBadge.className = `badge ${idxItem.passed ? 'pass' : idxItem.hardValid ? 'warn' : 'fail'}`;
    el.readerStatusBadge.textContent = idxItem.passed ? 'PASS' : idxItem.hardValid ? '合法非最优' : 'FAIL';

    if (!detail) {
        el.readerMeta.textContent = `${idxItem.model} · Run: ${idxItem.runId}`;
        el.readerTabs.innerHTML = '';
        el.readerBody.innerHTML = '<div class="reader-empty">正在加载详情…</div>';
        return;
    }

    el.readerMeta.textContent = `${idxItem.model} · ${idxItem.representationId} / ${idxItem.assistId} / think=${idxItem.thinkingLevel} · Run: ${idxItem.runId} · total=${detail.usage.totalTokens} tok (in=${detail.usage.inputTokens}, cache=${detail.usage.cacheReadTokens}, out=${detail.usage.outputTokens}, think=${detail.usage.reasoningTokens}) · ${(detail.usage.durationMs / 1000).toFixed(2)}s`;

    const thinkingList = Array.isArray(detail.thinking) ? detail.thinking : [];
    const totalThinkingChars = thinkingList.reduce((sum, s) => sum + s.length, 0);
    const traceStepsCount = detail.trace?.steps?.length ?? 0;
    const tabs = [
        { id: 'thinking', label: `思考链 (${thinkingList.length > 0 ? `${totalThinkingChars} 字` : '无'})` },
        { id: 'answer', label: '回答与判分' },
        { id: 'trace', label: `调用追踪 (${detail.trace ? `${traceStepsCount} 步` : '无'})` },
        ...(detail.toolCalls.length > 0 ? [{ id: 'tools', label: `工具调用 (${detail.toolCalls.length})` }] : []),
        { id: 'raw', label: `原始回复 (${(detail.rawReply ?? '').length} 字)` },
    ];
    if (!tabs.some(t => t.id === state.readerModal.tab)) {
        state.readerModal.tab = thinkingList.length > 0 ? 'thinking' : 'answer';
    }
    el.readerTabs.innerHTML = tabs
        .map(t => `<button type="button" class="reader-tab${state.readerModal.tab === t.id ? ' active' : ''}" data-reader-tab="${t.id}">${esc(t.label)}</button>`)
        .join('');

    if (state.readerModal.tab === 'thinking') {
        if (thinkingList.length === 0) {
            el.readerBody.innerHTML = '<div class="reader-empty">本次调用无原生 thinking 思考链（可能是 mock 跑测或未开启思考模式）。可切换到「回答与判分」或「原始回复」查看。</div>';
        } else {
            el.readerBody.innerHTML = thinkingList.map((block, i) => `
              <section class="reader-section" data-reader-thinking-block="${i}">
                <div class="reader-section-title">
                  <span>DeepSeek 原生思考链 #${i + 1}</span>
                  <span class="muted">${block.length} 字</span>
                </div>
                <pre class="reader-pre thinking">${esc(block)}</pre>
              </section>
            `).join('');
            const targetIdx = state.readerModal.thinkingIndex;
            if (targetIdx > 0) {
                const targetEl = el.readerBody.querySelector(`[data-reader-thinking-block="${targetIdx}"]`);
                if (targetEl) targetEl.scrollIntoView({ block: 'start' });
            } else {
                el.readerBody.scrollTop = 0;
            }
        }
        return;
    }

    if (state.readerModal.tab === 'answer') {
        const gtHtml = task?.groundTruth?.summaryText
            ? `<div class="reader-gt-box"><strong>引擎真值：</strong>${esc(task.groundTruth.summaryText)}</div>`
            : '';
        const reasonsHtml = detail.reasons.length > 0
            ? `<section class="reader-section"><div class="reader-section-title"><span>判分未通过原因</span></div><ul class="reader-reasons">${detail.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></section>`
            : '<div class="reader-gt-box">全部硬约束与最优解判定均通过。</div>';
        const claimsHtml = detail.claimChecks.length > 0
            ? `
              <section class="reader-section">
                <div class="reader-section-title">
                  <span>过程事实核验</span>
                  <span class="muted">${detail.claimAccuracy === null ? '-' : pct(detail.claimAccuracy)}</span>
                </div>
                <table class="reader-table">
                  <thead><tr><th>字段</th><th>引擎真值</th><th>模型汇报</th><th>核对</th></tr></thead>
                  <tbody>
                    ${detail.claimChecks.map(c => `
                      <tr>
                        <td>${esc(c.field)}</td>
                        <td>${esc(JSON.stringify(c.expected))}</td>
                        <td>${esc(JSON.stringify(c.actual))}</td>
                        <td style="color:${c.matched ? '#86efac' : '#fca5a5'}">${c.matched ? '✓' : '✗'}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </section>
            `
            : '';
        el.readerBody.innerHTML = `
          ${gtHtml}
          ${reasonsHtml}
          <section class="reader-section">
            <div class="reader-section-title"><span>模型答案与推理摘要 (parsedResponse)</span></div>
            <pre class="reader-pre">${esc(JSON.stringify(detail.parsedResponse ?? { parseError: detail.parseError }, null, 2))}</pre>
          </section>
          ${claimsHtml}
        `;
        el.readerBody.scrollTop = 0;
        return;
    }

    if (state.readerModal.tab === 'trace') {
        el.readerBody.innerHTML = renderAttemptTraceHtml(detail.trace ?? null);
        el.readerBody.scrollTop = 0;
        return;
    }

    if (state.readerModal.tab === 'tools') {
        el.readerBody.innerHTML = `
          <section class="reader-section">
            <div class="reader-section-title"><span>工具调用明细（${detail.toolCalls.length} 次）</span></div>
            <pre class="reader-pre">${esc(JSON.stringify(detail.toolCalls, null, 2))}</pre>
          </section>
        `;
        el.readerBody.scrollTop = 0;
        return;
    }

    el.readerBody.innerHTML = `
      <section class="reader-section">
        <div class="reader-section-title"><span>原始回复文本 (rawReply)</span></div>
        <pre class="reader-pre">${esc(detail.rawReply ?? '')}</pre>
      </section>
    `;
    el.readerBody.scrollTop = 0;
}

el.readerTabs.addEventListener('click', event => {
    const tabBtn = event.target.closest('[data-reader-tab]');
    if (!tabBtn) return;
    state.readerModal.tab = tabBtn.dataset.readerTab;
    state.readerModal.thinkingIndex = 0;
    renderReaderModal();
});

el.btnReaderClose.addEventListener('click', closeReaderModal);
el.readerModal.addEventListener('click', event => {
    if (event.target === el.readerModal) {
        closeReaderModal();
    }
});

el.btnReaderPrev.addEventListener('click', () => navigateReaderAttempt(-1));
el.btnReaderNext.addEventListener('click', () => navigateReaderAttempt(1));

el.btnFontDec.addEventListener('click', () => {
    state.readerModal.fontSize = Math.max(11, state.readerModal.fontSize - 1);
    applyReaderFontSize();
});
el.btnFontInc.addEventListener('click', () => {
    state.readerModal.fontSize = Math.min(22, state.readerModal.fontSize + 1);
    applyReaderFontSize();
});

el.btnReaderCopy.addEventListener('click', async () => {
    const text = getReaderCopyText();
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
        el.btnReaderCopy.textContent = '已复制 ✓';
        setTimeout(() => {
            el.btnReaderCopy.textContent = '复制';
        }, 1200);
    } catch {
        // ignore clipboard permission errors
    }
});

window.addEventListener('keydown', event => {
    if (!state.readerModal.open) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        closeReaderModal();
    }
});

el.liveResultsFeed.addEventListener('click', event => {
    const btn = event.target.closest('[data-live-jump]');
    if (!btn) return;
    const taskKey = btn.dataset.liveJump;
    if (!taskKey) return;
    handleTaskSelect(taskKey);
    if (state.liveJob?.runId) {
        state.selectedAttemptKey = `${state.liveJob.runId}::${taskKey}`;
        renderDetailPanel();
        drawBoard();
        void ensureAttemptDetail(state.liveJob.runId, taskKey);
    }
});

void loadAllData(false).then(() => initRunnerPanel());
