const state = {
    sources: [],
    originals: new Map(), // sourceId -> deep clone of groups
    dynamicExpressions: {},
    activeRole: 'battle',
    selection: null, // { type: 'entry'|'group', sourceId, groupIndex, entryIndex? }
    collapsedGroups: new Set(),
    filterText: '',
    editorMode: 'edit',
    monoFont: false,
    previewRole: 'battle',
    previewStepPhase: 'acting',
    previewExpandDynamic: true,
    breakdownSort: 'order',
    searchSelectedKeys: new Set(),
};

const ROLE_SOURCE_ORDER = {
    battle: [
        'battle_agent_groups',
        'combat_rules_groups',
        'encounter_groups',
        'terrain_props_groups',
        'dynamic_entities_battle',
    ],
    setup: [
        'setup_groups',
        'dynamic_entities_setup',
    ],
    forge: [
        'forge_header',
        'forge_fallback',
    ],
    step: [
        'battle_step_groups',
    ],
};

const TS_PLACEHOLDER_RE = /\{\{TS:([^}]+)\}\}/g;

// ============================================================================
// Utilities
// ============================================================================

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function estimateTokens(text) {
    if (!text) return 0;
    let cjk = 0;
    let ascii = 0;
    let other = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
            (code >= 0x4e00 && code <= 0x9fff) ||
            (code >= 0x3400 && code <= 0x4dbf) ||
            (code >= 0x3000 && code <= 0x303f) ||
            (code >= 0xff00 && code <= 0xffef)
        ) {
            cjk++;
        } else if (code < 128) {
            ascii++;
        } else {
            other++;
        }
    }
    return Math.ceil(cjk * 0.68 + ascii * 0.27 + other * 0.5);
}

function expandDynamicText(text) {
    return String(text ?? '').replace(TS_PLACEHOLDER_RE, (full, expr) => {
        const key = expr.trim();
        return Object.prototype.hasOwnProperty.call(state.dynamicExpressions, key)
            ? state.dynamicExpressions[key]
            : full;
    });
}

function getSource(sourceId) {
    return state.sources.find(s => s.id === sourceId) || null;
}

function isSourceDirty(sourceId) {
    const src = getSource(sourceId);
    const orig = state.originals.get(sourceId);
    if (!src || !orig) return false;
    return JSON.stringify(stripMetaForCompare(src.groups)) !== JSON.stringify(stripMetaForCompare(orig));
}

function stripMetaForCompare(groups) {
    return (groups || []).map(g => ({
        id: g.id,
        name: g.name,
        enabled: Boolean(g.enabled),
        content: (g.content || []).map(e => ({
            id: e.id,
            name: e.name,
            enabled: Boolean(e.enabled),
            content: e.content ?? '',
        })),
    }));
}

function isGroupDirty(sourceId, groupIndex) {
    const src = getSource(sourceId);
    const orig = state.originals.get(sourceId);
    if (!src || !orig) return false;
    const g = src.groups[groupIndex];
    const og = orig[groupIndex];
    if (!g || !og) return true;
    return JSON.stringify(stripMetaForCompare([g])) !== JSON.stringify(stripMetaForCompare([og]));
}

function isEntryDirty(sourceId, groupIndex, entryIndex) {
    const src = getSource(sourceId);
    const orig = state.originals.get(sourceId);
    if (!src || !orig) return false;
    const g = src.groups[groupIndex];
    const og = orig[groupIndex];
    if (!g || !og || g.id !== og.id) return true;
    const e = g.content[entryIndex];
    const oe = og.content[entryIndex];
    if (!e || !oe) return true;
    return (
        e.id !== oe.id ||
        e.name !== oe.name ||
        Boolean(e.enabled) !== Boolean(oe.enabled) ||
        (e.content ?? '') !== (oe.content ?? '')
    );
}

function getDirtySources() {
    return state.sources.filter(s => isSourceDirty(s.id));
}

function showToast(message, type = 'info', duration = 3200) {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(() => el.remove(), 260);
    }, duration);
}

// ============================================================================
// Prompt Assembly (mirrors buildAgentPrompt.ts / forgeAgentPrompt.ts / battleStepPrompt.ts)
// ============================================================================

function getAssembledGroupsForRole(role, stepPhase = 'acting') {
    const collectFromSource = (sourceId) => {
        const src = getSource(sourceId);
        if (!src) return [];
        return src.groups.map((g, groupIndex) => ({
            ...g,
            _sourceId: sourceId,
            _groupIndex: groupIndex,
            content: (g.content || []).map((e, entryIndex) => ({
                ...e,
                _sourceId: sourceId,
                _groupIndex: groupIndex,
                _entryIndex: entryIndex,
            })),
        }));
    };

    if (role === 'battle') {
        return ROLE_SOURCE_ORDER.battle.flatMap(collectFromSource);
    }
    if (role === 'setup') {
        return ROLE_SOURCE_ORDER.setup.flatMap(collectFromSource);
    }
    if (role === 'forge') {
        const header = collectFromSource('forge_header');
        const setupGroups = collectFromSource('setup_groups')
            .filter(g => g.id === 'character_setup' || g.id === 'destiny_adapter')
            .map(g => ({
                ...g,
                _reused: true,
                content: g.content.filter(e => e.id !== 'destiny_mvu_mapping'),
            }))
            .filter(g => g.content.length > 0);
        return [...header, ...setupGroups];
    }
    if (role === 'step') {
        return collectFromSource('battle_step_groups').map(g => ({
            ...g,
            content: g.content.filter(e => e.id === 'step_rules' || e.id === stepPhase),
        }));
    }
    // all
    return state.sources.filter(s => s.kind !== 'strings').flatMap(s => collectFromSource(s.id));
}

function assembleGroups(groups, expandDynamic = true) {
    const blocks = [];
    const breakdown = [];
    let enabledGroupCount = 0;
    let enabledEntryCount = 0;

    for (const group of groups) {
        if (!group.enabled) {
            breakdown.push({
                sourceId: group._sourceId,
                groupIndex: group._groupIndex,
                groupId: group.id,
                groupName: group.name,
                reused: Boolean(group._reused),
                enabled: false,
                chars: 0,
                tokens: 0,
                entries: [],
            });
            continue;
        }

        const entryTexts = [];
        const entryBreakdown = [];

        for (const entry of group.content || []) {
            const raw = expandDynamic ? expandDynamicText(entry.content) : (entry.content ?? '');
            const trimmed = raw.trim();
            if (!entry.enabled || !trimmed) {
                entryBreakdown.push({
                    sourceId: entry._sourceId,
                    groupIndex: entry._groupIndex,
                    entryIndex: entry._entryIndex,
                    entryId: entry.id,
                    entryName: entry.name,
                    enabled: Boolean(entry.enabled),
                    chars: 0,
                    tokens: 0,
                });
                continue;
            }
            enabledEntryCount++;
            entryTexts.push(trimmed);
            entryBreakdown.push({
                sourceId: entry._sourceId,
                groupIndex: entry._groupIndex,
                entryIndex: entry._entryIndex,
                entryId: entry.id,
                entryName: entry.name,
                enabled: true,
                chars: trimmed.length,
                tokens: estimateTokens(trimmed),
            });
        }

        const joined = entryTexts.join('\n\n');
        if (!joined) {
            breakdown.push({
                sourceId: group._sourceId,
                groupIndex: group._groupIndex,
                groupId: group.id,
                groupName: group.name,
                reused: Boolean(group._reused),
                enabled: true,
                chars: 0,
                tokens: 0,
                entries: entryBreakdown,
            });
            continue;
        }

        enabledGroupCount++;
        const block = `<${group.id}>\n${joined}\n</${group.id}>`;
        blocks.push(block);
        breakdown.push({
            sourceId: group._sourceId,
            groupIndex: group._groupIndex,
            groupId: group.id,
            groupName: group.name,
            reused: Boolean(group._reused),
            enabled: true,
            chars: block.length,
            tokens: estimateTokens(block),
            entries: entryBreakdown,
        });
    }

    const text = blocks.join('\n\n');
    return {
        text,
        chars: text.length,
        tokens: estimateTokens(text),
        enabledGroupCount,
        enabledEntryCount,
        breakdown,
    };
}

// ============================================================================
// Lightweight Safe Markdown Renderer (for Split / Preview pane)
// ============================================================================

function renderMarkdown(md) {
    const escaped = escapeHtml(md ?? '');
    const lines = escaped.split('\n');
    let html = '';
    let inCodeBlock = false;
    let inList = null; // 'ul' | 'ol'

    const closeList = () => {
        if (inList) {
            html += `</${inList}>`;
            inList = null;
        }
    };

    const formatInline = (line) => {
        return line
            .replace(/\{\{TS:([^}]+)\}\}/g, '<span class="ts-expr-chip">⚡ $1</span>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    };

    for (const rawLine of lines) {
        const line = rawLine;
        if (line.trim().startsWith('```')) {
            closeList();
            if (!inCodeBlock) {
                inCodeBlock = true;
                html += '<pre><code>';
            } else {
                inCodeBlock = false;
                html += '</code></pre>';
            }
            continue;
        }
        if (inCodeBlock) {
            html += line + '\n';
            continue;
        }

        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        if (heading) {
            closeList();
            const level = heading[1].length;
            html += `<h${level}>${formatInline(heading[2])}</h${level}>`;
            continue;
        }

        const ul = line.match(/^\s*[-*]\s+(.*)$/);
        if (ul) {
            if (inList !== 'ul') {
                closeList();
                inList = 'ul';
                html += '<ul>';
            }
            html += `<li>${formatInline(ul[1])}</li>`;
            continue;
        }

        const ol = line.match(/^\s*\d+\.\s+(.*)$/);
        if (ol) {
            if (inList !== 'ol') {
                closeList();
                inList = 'ol';
                html += '<ol>';
            }
            html += `<li>${formatInline(ol[1])}</li>`;
            continue;
        }

        if (!line.trim()) {
            closeList();
            continue;
        }

        closeList();
        html += `<p>${formatInline(line)}</p>`;
    }

    closeList();
    if (inCodeBlock) html += '</code></pre>';
    return html || '<p class="muted">（空内容）</p>';
}

// ============================================================================
// Data Loading & Saving
// ============================================================================

async function loadPromptsFromServer(preserveSelection = false) {
    const res = await fetch('/api/prompts');
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '读取提示词失败');

    state.sources = data.sources;
    state.dynamicExpressions = data.dynamicExpressions || {};
    state.originals = new Map(data.sources.map(s => [s.id, deepClone(s.groups)]));

    if (!preserveSelection || !isSelectionValid(state.selection)) {
        selectFirstVisibleItem();
    }

    renderAll();
}

function isSelectionValid(sel) {
    if (!sel) return false;
    const src = getSource(sel.sourceId);
    if (!src) return false;
    const group = src.groups[sel.groupIndex];
    if (!group) return false;
    if (sel.type === 'entry') {
        return Boolean(group.content[sel.entryIndex]);
    }
    return true;
}

function getVisibleSourcesForActiveRole() {
    if (state.activeRole === 'all') return state.sources;
    const order = ROLE_SOURCE_ORDER[state.activeRole] || [];
    return order.map(id => getSource(id)).filter(Boolean);
}

function selectFirstVisibleItem() {
    const visible = getVisibleSourcesForActiveRole();
    for (const src of visible) {
        if (src.groups.length > 0) {
            if (src.groups[0].content.length > 0) {
                state.selection = { type: 'entry', sourceId: src.id, groupIndex: 0, entryIndex: 0 };
            } else {
                state.selection = { type: 'group', sourceId: src.id, groupIndex: 0 };
            }
            return;
        }
    }
    state.selection = null;
}

async function saveAllDirty() {
    const dirty = getDirtySources();
    if (dirty.length === 0) return;

    const btn = document.getElementById('btnSaveAll');
    btn.disabled = true;

    try {
        const res = await fetch('/api/prompts/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                updates: dirty.map(s => ({ id: s.id, groups: s.groups })),
            }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || '保存失败');

        state.sources = data.sources;
        state.dynamicExpressions = data.dynamicExpressions || {};
        state.originals = new Map(data.sources.map(s => [s.id, deepClone(s.groups)]));
        renderAll();
        showToast(`已安全保存 ${data.savedFiles.length} 个文件：${data.savedFiles.join('、')}`, 'success', 4000);
    } catch (err) {
        showToast(`保存失败：${err.message}`, 'error', 6000);
        updateTopbarMetricsAndDirty();
    }
}

// ============================================================================
// Rendering: Topbar & Sidebar
// ============================================================================

function updateTopbarMetricsAndDirty() {
    const roleForMetrics = state.activeRole === 'all' ? 'all' : state.activeRole;
    const assembled = assembleGroups(
        getAssembledGroupsForRole(roleForMetrics, state.previewStepPhase),
        true,
    );
    document.getElementById('roleChars').textContent = assembled.chars.toLocaleString();
    document.getElementById('roleTokens').textContent = assembled.tokens.toLocaleString();

    const dirtyCount = getDirtySources().length;
    const saveBtn = document.getElementById('btnSaveAll');
    const badge = document.getElementById('dirtyCountBadge');
    saveBtn.disabled = dirtyCount === 0;
    if (dirtyCount > 0) {
        badge.textContent = String(dirtyCount);
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }

    // Update active tab styling
    document.querySelectorAll('#roleTabs .role-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.role === state.activeRole);
    });
}

function renderSidebar() {
    const tree = document.getElementById('sidebarTree');
    tree.innerHTML = '';

    const visibleSources = getVisibleSourcesForActiveRole();
    const filter = state.filterText.trim().toLowerCase();

    for (const src of visibleSources) {
        const section = document.createElement('div');
        section.className = 'source-section';

        const srcDirty = isSourceDirty(src.id);
        const header = document.createElement('div');
        header.className = 'source-header';
        header.innerHTML = `
            <div class="source-header-left">
                <div class="source-title-row">
                    ${srcDirty ? '<span class="dirty-dot" title="有未保存修改"></span>' : ''}
                    <span>${escapeHtml(src.label)}</span>
                    ${src.plugin ? `<span class="tag tag-plugin">${escapeHtml(src.plugin.replace('builtin.', ''))}</span>` : ''}
                </div>
                <div class="source-file" title="${escapeHtml(src.file)}">${escapeHtml(src.file)}</div>
            </div>
        `;

        if (src.kind === 'groups') {
            const addGroupBtn = document.createElement('button');
            addGroupBtn.className = 'icon-btn';
            addGroupBtn.title = `在 ${src.label} 中新增分组`;
            addGroupBtn.textContent = '+';
            addGroupBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                addGroupToSource(src.id);
            });
            header.appendChild(addGroupBtn);
        }
        section.appendChild(header);

        src.groups.forEach((group, groupIndex) => {
            const groupKey = `${src.id}::${groupIndex}`;
            const groupMatches = !filter ||
                group.name.toLowerCase().includes(filter) ||
                group.id.toLowerCase().includes(filter);

            const matchingEntries = (group.content || [])
                .map((entry, entryIndex) => ({ entry, entryIndex }))
                .filter(({ entry }) => {
                    if (!filter || groupMatches) return true;
                    return (
                        entry.name.toLowerCase().includes(filter) ||
                        entry.id.toLowerCase().includes(filter) ||
                        (entry.content || '').toLowerCase().includes(filter)
                    );
                });

            if (filter && !groupMatches && matchingEntries.length === 0) {
                return;
            }

            const isCollapsed = !filter && state.collapsedGroups.has(groupKey);
            const groupDirty = isGroupDirty(src.id, groupIndex);

            const groupNode = document.createElement('div');
            groupNode.className = `group-node${group.enabled ? '' : ' disabled-node'}`;

            const groupRow = document.createElement('div');
            const isGroupSelected =
                state.selection?.type === 'group' &&
                state.selection.sourceId === src.id &&
                state.selection.groupIndex === groupIndex;
            groupRow.className = `group-row${isGroupSelected ? ' selected' : ''}`;

            const groupTokens = (group.content || []).reduce((sum, e) => {
                if (!group.enabled || !e.enabled) return sum;
                return sum + estimateTokens(expandDynamicText(e.content).trim());
            }, 0);

            const chevron = document.createElement('button');
            chevron.className = `group-chevron${isCollapsed ? ' collapsed' : ''}`;
            chevron.textContent = '▾';
            chevron.addEventListener('click', (e) => {
                e.stopPropagation();
                if (state.collapsedGroups.has(groupKey)) state.collapsedGroups.delete(groupKey);
                else state.collapsedGroups.add(groupKey);
                renderSidebar();
            });

            const nameSpan = document.createElement('span');
            nameSpan.className = 'group-name';
            nameSpan.textContent = group.name || group.id;
            nameSpan.title = `${group.name} (${group.id})`;

            const metaSpan = document.createElement('span');
            metaSpan.className = 'node-meta';
            metaSpan.textContent = `~${groupTokens}t`;

            groupRow.appendChild(chevron);
            if (groupDirty) {
                const dot = document.createElement('span');
                dot.className = 'dirty-dot';
                groupRow.appendChild(dot);
            }
            groupRow.appendChild(nameSpan);
            groupRow.appendChild(metaSpan);

            const actions = document.createElement('div');
            actions.className = 'group-actions';

            if (src.kind !== 'strings') {
                const addEntryBtn = document.createElement('button');
                addEntryBtn.className = 'icon-btn';
                addEntryBtn.title = '在此分组新增条目';
                addEntryBtn.textContent = '+';
                addEntryBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    addEntryToGroup(src.id, groupIndex);
                });
                actions.appendChild(addEntryBtn);

                const toggleLabel = document.createElement('label');
                toggleLabel.className = 'mini-toggle';
                toggleLabel.title = group.enabled ? '点击禁用整组' : '点击启用整组';
                toggleLabel.addEventListener('click', (e) => e.stopPropagation());
                const toggleInput = document.createElement('input');
                toggleInput.type = 'checkbox';
                toggleInput.checked = Boolean(group.enabled);
                toggleInput.addEventListener('change', () => {
                    group.enabled = toggleInput.checked;
                    renderAll();
                });
                const toggleSlider = document.createElement('span');
                toggleLabel.append(toggleInput, toggleSlider);
                actions.appendChild(toggleLabel);
            }

            groupRow.appendChild(actions);
            groupRow.addEventListener('click', () => {
                state.selection = { type: 'group', sourceId: src.id, groupIndex };
                renderAll();
            });

            groupNode.appendChild(groupRow);

            // Entry list
            if (!isCollapsed) {
                const entryList = document.createElement('div');
                entryList.className = 'entry-list';

                for (const { entry, entryIndex } of matchingEntries) {
                    const entryRow = document.createElement('div');
                    const isSelected =
                        state.selection?.type === 'entry' &&
                        state.selection.sourceId === src.id &&
                        state.selection.groupIndex === groupIndex &&
                        state.selection.entryIndex === entryIndex;
                    const entryDirty = isEntryDirty(src.id, groupIndex, entryIndex);
                    const hasDyn = (entry.dynamicExpressions?.length > 0) || TS_PLACEHOLDER_RE.test(entry.content || '');
                    TS_PLACEHOLDER_RE.lastIndex = 0;

                    entryRow.className = `entry-row${isSelected ? ' selected' : ''}${entry.enabled ? '' : ' disabled-entry'}`;
                    if (src.kind !== 'strings') {
                        entryRow.draggable = true;
                        entryRow.addEventListener('dragstart', (e) => {
                            e.dataTransfer.setData('text/plain', JSON.stringify({
                                sourceId: src.id,
                                groupIndex,
                                entryIndex,
                            }));
                            e.dataTransfer.effectAllowed = 'move';
                        });
                        entryRow.addEventListener('dragover', (e) => {
                            e.preventDefault();
                            entryRow.classList.add('drag-over');
                        });
                        entryRow.addEventListener('dragleave', () => {
                            entryRow.classList.remove('drag-over');
                        });
                        entryRow.addEventListener('drop', (e) => {
                            e.preventDefault();
                            entryRow.classList.remove('drag-over');
                            try {
                                const drag = JSON.parse(e.dataTransfer.getData('text/plain'));
                                if (drag.sourceId === src.id && drag.groupIndex === groupIndex && drag.entryIndex !== entryIndex) {
                                    reorderEntry(src.id, groupIndex, drag.entryIndex, entryIndex);
                                }
                            } catch { /* ignore */ }
                        });
                    }

                    const eTokens = estimateTokens(expandDynamicText(entry.content).trim());
                    entryRow.innerHTML = `
                        ${src.kind !== 'strings' ? '<span class="drag-handle" title="拖拽排序">⋮⋮</span>' : ''}
                        ${entryDirty ? '<span class="dirty-dot" title="已修改"></span>' : ''}
                        <span class="entry-name" title="${escapeHtml(entry.name)} (${escapeHtml(entry.id)})">${escapeHtml(entry.name || entry.id)}</span>
                        ${hasDyn ? '<span class="tag tag-dynamic" title="含动态代码插值">⚡</span>' : ''}
                        <span class="node-meta">${eTokens}t</span>
                    `;

                    if (src.kind !== 'strings') {
                        const toggleLabel = document.createElement('label');
                        toggleLabel.className = 'mini-toggle';
                        toggleLabel.title = entry.enabled ? '点击禁用此条' : '点击启用此条';
                        toggleLabel.addEventListener('click', (e) => e.stopPropagation());
                        const toggleInput = document.createElement('input');
                        toggleInput.type = 'checkbox';
                        toggleInput.checked = Boolean(entry.enabled);
                        toggleInput.addEventListener('change', () => {
                            entry.enabled = toggleInput.checked;
                            renderAll();
                        });
                        const toggleSlider = document.createElement('span');
                        toggleLabel.append(toggleInput, toggleSlider);
                        entryRow.appendChild(toggleLabel);
                    }

                    entryRow.addEventListener('click', () => {
                        state.selection = { type: 'entry', sourceId: src.id, groupIndex, entryIndex };
                        renderAll();
                    });

                    entryList.appendChild(entryRow);
                }

                groupNode.appendChild(entryList);
            }

            section.appendChild(groupNode);
        });

        tree.appendChild(section);

        // In Forge role, right after forge_header show reused Setup groups card
        if (state.activeRole === 'forge' && src.id === 'forge_header') {
            const reusedCard = document.createElement('div');
            reusedCard.className = 'reused-notice-card';
            reusedCard.innerHTML = `
                <div><span class="tag tag-reused">自动复用</span> Forge 运行时还会拼入 Setup 的 <strong>角色与技能还原</strong> 与 <strong>命定之诗适配</strong>（自动排除 <code>destiny_mvu_mapping</code>）。</div>
                <div class="reused-links">
                    <button class="reused-link-btn" data-jump-group="character_setup">前往编辑：角色与技能还原 →</button>
                    <button class="reused-link-btn" data-jump-group="destiny_adapter">前往编辑：命定之诗适配 →</button>
                </div>
            `;
            reusedCard.querySelectorAll('.reused-link-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const targetGroupId = btn.dataset.jumpGroup;
                    const setupSrc = getSource('setup_groups');
                    const gIdx = setupSrc?.groups.findIndex(g => g.id === targetGroupId) ?? -1;
                    if (gIdx >= 0) {
                        state.activeRole = 'setup';
                        state.selection = { type: 'group', sourceId: 'setup_groups', groupIndex: gIdx };
                        renderAll();
                    }
                });
            });
            tree.appendChild(reusedCard);
        }
    }
}

// ============================================================================
// Rendering: Main Editor Panel (Entry / Group)
// ============================================================================

function renderEditor() {
    const emptyState = document.getElementById('emptyState');
    const entryView = document.getElementById('entryEditorView');
    const groupView = document.getElementById('groupEditorView');

    if (!isSelectionValid(state.selection)) {
        emptyState.classList.remove('hidden');
        entryView.classList.add('hidden');
        groupView.classList.add('hidden');
        return;
    }

    emptyState.classList.add('hidden');
    const { type, sourceId, groupIndex, entryIndex } = state.selection;
    const src = getSource(sourceId);
    const group = src.groups[groupIndex];

    if (type === 'entry') {
        groupView.classList.add('hidden');
        entryView.classList.remove('hidden');
        renderEntryEditor(src, group, groupIndex, group.content[entryIndex], entryIndex);
    } else {
        entryView.classList.add('hidden');
        groupView.classList.remove('hidden');
        renderGroupEditor(src, group, groupIndex);
    }
}

function renderEntryEditor(src, group, groupIndex, entry, entryIndex) {
    const isStringsKind = src.kind === 'strings';

    // Breadcrumb
    document.getElementById('entryBreadcrumb').innerHTML = `
        <code>${escapeHtml(src.file)}</code>
        <span>›</span>
        <span>${escapeHtml(group.name)}</span>
        <span>›</span>
        <strong>${escapeHtml(entry.name || entry.id)}</strong>
    `;

    document.getElementById('btnRevertEntry').disabled = !isEntryDirty(src.id, groupIndex, entryIndex);

    const nameInput = document.getElementById('entryNameInput');
    const idInput = document.getElementById('entryIdInput');
    const enabledInput = document.getElementById('entryEnabledInput');
    const enabledLabel = document.getElementById('entryEnabledLabel');
    const contentInput = document.getElementById('entryContentInput');

    if (nameInput.value !== entry.name) nameInput.value = entry.name;
    if (idInput.value !== entry.id) idInput.value = entry.id;
    nameInput.disabled = isStringsKind;
    idInput.disabled = isStringsKind;

    enabledInput.checked = Boolean(entry.enabled);
    enabledLabel.textContent = entry.enabled ? '已启用' : '已禁用';
    document.getElementById('entryEnabledWrapper').classList.toggle('hidden', isStringsKind);
    document.getElementById('entryOrderActions').classList.toggle('hidden', isStringsKind);

    document.getElementById('btnEntryMoveUp').disabled = entryIndex === 0;
    document.getElementById('btnEntryMoveDown').disabled = entryIndex >= group.content.length - 1;

    if (contentInput.value !== (entry.content ?? '')) {
        contentInput.value = entry.content ?? '';
    }
    contentInput.classList.toggle('font-mono', state.monoFont);
    document.getElementById('btnToggleFont').textContent = state.monoFont ? '无衬线字体' : '等宽字体';

    // Editor mode
    const contentBody = document.getElementById('contentBody');
    contentBody.className = `content-body mode-${state.editorMode}`;
    document.querySelectorAll('#editorModeSeg .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === state.editorMode);
    });

    updateDynamicBanner(src, groupIndex, entryIndex, entry);
    updateEntryStatsAndPreview(entry);
}

function updateDynamicBanner(src, groupIndex, entryIndex, entry) {
    const banner = document.getElementById('dynamicBanner');
    const origEntry = state.originals.get(src.id)?.[groupIndex]?.content?.[entryIndex];
    const origExprs = origEntry?.dynamicExpressions || [];
    const currentExprs = [];
    let m;
    TS_PLACEHOLDER_RE.lastIndex = 0;
    while ((m = TS_PLACEHOLDER_RE.exec(entry.content || '')) !== null) {
        currentExprs.push(m[1].trim());
    }
    const allExprs = Array.from(new Set([...origExprs, ...currentExprs]));

    if (allExprs.length === 0) {
        banner.classList.add('hidden');
        return;
    }

    banner.classList.remove('hidden');
    const missing = origExprs.filter(expr => !currentExprs.includes(expr));
    banner.classList.toggle('warning', missing.length > 0);

    const titleEl = document.getElementById('dynamicBannerTitle');
    const actionsEl = document.getElementById('dynamicBannerActions');
    actionsEl.innerHTML = '';

    if (missing.length > 0) {
        titleEl.innerHTML = `<strong>⚠ 检测到原有动态代码插值被移除：</strong> ${missing.map(e => `<code>{{TS:${escapeHtml(e)}}}</code>`).join(' ')}（如非有意删除，请插回以免丢失运行时图标清单）`;
    } else {
        titleEl.innerHTML = `<strong>⚡ 动态代码插值已受保护：</strong> ${allExprs.map(e => `<code>{{TS:${escapeHtml(e)}}}</code>`).join(' ')}（保存时自动还原为原生 TS 模板插值）`;
    }

    for (const expr of allExprs) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-xs btn-ghost';
        btn.textContent = missing.includes(expr) ? `插回 {{TS:${expr}}}` : `插入占位符`;
        btn.addEventListener('click', () => insertTextAtCursor(`{{TS:${expr}}}`));
        actionsEl.appendChild(btn);
    }

    const previewLines = allExprs.map(expr => {
        const val = state.dynamicExpressions[expr];
        return `// ${expr}\n${val !== undefined ? val.trim() : '（无静态预览）'}`;
    });
    document.getElementById('dynamicPreviewCode').textContent = previewLines.join('\n\n');
}

function updateEntryStatsAndPreview(entry) {
    const raw = entry.content ?? '';
    const expanded = expandDynamicText(raw);
    const chars = expanded.trim().length;
    const lines = raw ? raw.split('\n').length : 0;
    const tokens = estimateTokens(expanded.trim());

    const roleForMetrics = state.activeRole === 'all' ? 'all' : state.activeRole;
    const total = assembleGroups(getAssembledGroupsForRole(roleForMetrics, state.previewStepPhase), true);
    const pct = total.tokens > 0 && entry.enabled ? ((tokens / total.tokens) * 100).toFixed(1) : '0.0';

    document.getElementById('entryStats').innerHTML = `
        <span><strong>${chars.toLocaleString()}</strong> 字</span>
        <span>·</span>
        <span>${lines} 行</span>
        <span>·</span>
        <span>约 <strong>${tokens.toLocaleString()}</strong> tokens</span>
        <span>·</span>
        <span>占当前视角 ${pct}%</span>
    `;

    if (state.editorMode !== 'edit') {
        document.getElementById('entryMarkdownPreview').innerHTML = renderMarkdown(raw);
    }
}

function renderGroupEditor(src, group, groupIndex) {
    const isStringsKind = src.kind === 'strings';
    const isSingleGroup = src.kind === 'single-group';

    document.getElementById('groupBreadcrumb').innerHTML = `
        <code>${escapeHtml(src.file)}</code>
        <span>›</span>
        <strong>${escapeHtml(group.name || group.id)}</strong>
    `;

    document.getElementById('btnRevertGroup').disabled = !isGroupDirty(src.id, groupIndex);

    const nameInput = document.getElementById('groupNameInput');
    const idInput = document.getElementById('groupIdInput');
    const enabledInput = document.getElementById('groupEnabledInput');
    const enabledLabel = document.getElementById('groupEnabledLabel');

    if (nameInput.value !== group.name) nameInput.value = group.name;
    if (idInput.value !== group.id) idInput.value = group.id;
    nameInput.disabled = isStringsKind;
    idInput.disabled = isStringsKind;

    enabledInput.checked = Boolean(group.enabled);
    enabledLabel.textContent = group.enabled ? '已启用' : '已禁用';
    document.getElementById('groupEnabledWrapper').classList.toggle('hidden', isStringsKind);
    document.getElementById('groupOrderActions').classList.toggle('hidden', isStringsKind || isSingleGroup);
    document.getElementById('btnGroupAddEntry').classList.toggle('hidden', isStringsKind);

    document.getElementById('btnGroupMoveUp').disabled = groupIndex === 0;
    document.getElementById('btnGroupMoveDown').disabled = groupIndex >= src.groups.length - 1;
    document.getElementById('btnGroupDelete').disabled = src.groups.length <= 1;

    const totalChars = group.content.reduce((s, e) => s + (e.enabled ? expandDynamicText(e.content).trim().length : 0), 0);
    const totalTokens = group.content.reduce((s, e) => s + (e.enabled ? estimateTokens(expandDynamicText(e.content).trim()) : 0), 0);
    const enabledEntries = group.content.filter(e => e.enabled).length;
    document.getElementById('groupOverviewStats').textContent =
        `共 ${group.content.length} 个条目（已启用 ${enabledEntries} 个）· ${totalChars.toLocaleString()} 字 · 约 ${totalTokens.toLocaleString()} tokens`;

    const cards = document.getElementById('groupEntryCards');
    cards.innerHTML = '';

    group.content.forEach((entry, entryIndex) => {
        const card = document.createElement('div');
        card.className = `group-entry-card${entry.enabled ? '' : ' disabled-card'}`;
        const eChars = expandDynamicText(entry.content).trim().length;
        const eTokens = estimateTokens(expandDynamicText(entry.content).trim());
        const dirty = isEntryDirty(src.id, groupIndex, entryIndex);

        card.innerHTML = `
            <div class="card-main">
                <div class="card-title-row">
                    ${dirty ? '<span class="dirty-dot"></span>' : ''}
                    <span class="card-title">${escapeHtml(entry.name || entry.id)}</span>
                    <span class="card-id">${escapeHtml(entry.id)}</span>
                    <span class="node-meta">${eChars} 字 · ~${eTokens}t</span>
                </div>
                <div class="card-excerpt">${escapeHtml((entry.content || '').trim() || '（空内容）')}</div>
            </div>
            <div class="card-side"></div>
        `;

        const side = card.querySelector('.card-side');
        if (!isStringsKind) {
            const up = document.createElement('button');
            up.className = 'btn btn-xs btn-ghost';
            up.textContent = '↑';
            up.disabled = entryIndex === 0;
            up.addEventListener('click', (e) => {
                e.stopPropagation();
                reorderEntry(src.id, groupIndex, entryIndex, entryIndex - 1);
            });

            const down = document.createElement('button');
            down.className = 'btn btn-xs btn-ghost';
            down.textContent = '↓';
            down.disabled = entryIndex >= group.content.length - 1;
            down.addEventListener('click', (e) => {
                e.stopPropagation();
                reorderEntry(src.id, groupIndex, entryIndex, entryIndex + 1);
            });

            const toggleLabel = document.createElement('label');
            toggleLabel.className = 'mini-toggle';
            toggleLabel.addEventListener('click', (e) => e.stopPropagation());
            const toggleInput = document.createElement('input');
            toggleInput.type = 'checkbox';
            toggleInput.checked = Boolean(entry.enabled);
            toggleInput.addEventListener('change', () => {
                entry.enabled = toggleInput.checked;
                renderAll();
            });
            toggleLabel.append(toggleInput, document.createElement('span'));
            side.append(up, down, toggleLabel);
        }

        card.addEventListener('click', () => {
            state.selection = { type: 'entry', sourceId: src.id, groupIndex, entryIndex };
            renderAll();
        });
        cards.appendChild(card);
    });
}

function renderAll() {
    updateTopbarMetricsAndDirty();
    renderSidebar();
    renderEditor();
}

// ============================================================================
// Mutations (Add, Delete, Duplicate, Reorder, Revert)
// ============================================================================

function uniqueId(base, existingIds) {
    let candidate = base;
    let n = 2;
    while (existingIds.has(candidate)) {
        candidate = `${base}_${n++}`;
    }
    return candidate;
}

function addGroupToSource(sourceId) {
    const src = getSource(sourceId);
    if (!src || src.kind !== 'groups') return;
    const ids = new Set(src.groups.map(g => g.id));
    const newId = uniqueId('new_group', ids);
    src.groups.push({
        id: newId,
        name: '新建分组',
        enabled: true,
        content: [
            {
                id: 'new_entry',
                name: '新建条目',
                enabled: true,
                content: '',
                dynamicExpressions: [],
            },
        ],
    });
    const groupIndex = src.groups.length - 1;
    state.selection = { type: 'group', sourceId, groupIndex };
    renderAll();
    document.getElementById('groupNameInput').focus();
    document.getElementById('groupNameInput').select();
}

function addEntryToGroup(sourceId, groupIndex) {
    const src = getSource(sourceId);
    if (!src || src.kind === 'strings') return;
    const group = src.groups[groupIndex];
    const ids = new Set(group.content.map(e => e.id));
    const newId = uniqueId('new_entry', ids);
    group.content.push({
        id: newId,
        name: '新建条目',
        enabled: true,
        content: '',
        dynamicExpressions: [],
    });
    state.collapsedGroups.delete(`${sourceId}::${groupIndex}`);
    state.selection = { type: 'entry', sourceId, groupIndex, entryIndex: group.content.length - 1 };
    renderAll();
    document.getElementById('entryNameInput').focus();
    document.getElementById('entryNameInput').select();
}

function reorderEntry(sourceId, groupIndex, fromIndex, toIndex) {
    const src = getSource(sourceId);
    if (!src) return;
    const entries = src.groups[groupIndex]?.content;
    if (!entries || toIndex < 0 || toIndex >= entries.length) return;
    const [moved] = entries.splice(fromIndex, 1);
    entries.splice(toIndex, 0, moved);

    if (
        state.selection?.type === 'entry' &&
        state.selection.sourceId === sourceId &&
        state.selection.groupIndex === groupIndex
    ) {
        if (state.selection.entryIndex === fromIndex) {
            state.selection.entryIndex = toIndex;
        }
    }
    renderAll();
}

function reorderGroup(sourceId, fromIndex, toIndex) {
    const src = getSource(sourceId);
    if (!src || toIndex < 0 || toIndex >= src.groups.length) return;
    const [moved] = src.groups.splice(fromIndex, 1);
    src.groups.splice(toIndex, 0, moved);
    if (state.selection?.sourceId === sourceId && state.selection.groupIndex === fromIndex) {
        state.selection.groupIndex = toIndex;
    }
    renderAll();
}

function insertTextAtCursor(text) {
    const ta = document.getElementById('entryContentInput');
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + text.length;
    ta.focus();
    ta.dispatchEvent(new Event('input'));
}

// ============================================================================
// Global Search & Replace
// ============================================================================

function buildSearchRegex(query, caseSensitive, useRegex) {
    if (!query) return null;
    const flags = caseSensitive ? 'g' : 'gi';
    if (useRegex) {
        return new RegExp(query, flags);
    }
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(escaped, flags);
}

function computeSearchHits() {
    const query = document.getElementById('globalSearchQuery').value;
    const caseSensitive = document.getElementById('searchCaseSensitive').checked;
    const useRegex = document.getElementById('searchRegex').checked;
    const currentRoleOnly = document.getElementById('searchCurrentRoleOnly').checked;

    if (!query) return { hits: [], error: null, regex: null };

    let regex;
    try {
        regex = buildSearchRegex(query, caseSensitive, useRegex);
    } catch (err) {
        return { hits: [], error: `正则表达式无效：${err.message}`, regex: null };
    }

    const targets = currentRoleOnly ? getVisibleSourcesForActiveRole() : state.sources;
    const hits = [];

    for (const src of targets) {
        src.groups.forEach((group, groupIndex) => {
            group.content.forEach((entry, entryIndex) => {
                const text = entry.content ?? '';
                regex.lastIndex = 0;
                const matches = [];
                let m;
                while ((m = regex.exec(text)) !== null) {
                    matches.push({ index: m.index, text: m[0] });
                    if (m[0].length === 0) regex.lastIndex++;
                    if (matches.length > 200) break;
                }
                if (matches.length > 0) {
                    hits.push({
                        key: `${src.id}::${groupIndex}::${entryIndex}`,
                        sourceId: src.id,
                        sourceLabel: src.label,
                        file: src.file,
                        groupIndex,
                        groupName: group.name,
                        entryIndex,
                        entryName: entry.name,
                        entryId: entry.id,
                        text,
                        matches,
                    });
                }
            });
        });
    }

    return { hits, error: null, regex };
}

function renderSearchResults(resetSelection = false) {
    const { hits, error, regex } = computeSearchHits();
    const summaryEl = document.getElementById('searchSummary');
    const listEl = document.getElementById('searchResults');
    const replaceInput = document.getElementById('globalReplaceText');
    const replaceVal = replaceInput.value;
    const showReplacePreview = replaceInput.value.length > 0 || document.activeElement === replaceInput;

    listEl.innerHTML = '';

    if (error) {
        summaryEl.textContent = error;
        document.getElementById('btnReplaceSelected').disabled = true;
        return;
    }

    if (!regex) {
        summaryEl.textContent = '输入关键词开始跨全部提示词文件检索';
        document.getElementById('btnReplaceSelected').disabled = true;
        return;
    }

    if (resetSelection) {
        state.searchSelectedKeys = new Set(hits.map(h => h.key));
    } else {
        // Keep only still-valid keys
        const valid = new Set(hits.map(h => h.key));
        state.searchSelectedKeys = new Set([...state.searchSelectedKeys].filter(k => valid.has(k)));
    }

    const totalMatches = hits.reduce((sum, h) => sum + h.matches.length, 0);
    summaryEl.textContent = hits.length > 0
        ? `共找到 ${totalMatches} 处匹配，分布在 ${hits.length} 个条目中（已选中 ${state.searchSelectedKeys.size} 个条目）`
        : '未找到任何匹配项';

    document.getElementById('btnReplaceSelected').disabled = state.searchSelectedKeys.size === 0;

    for (const hit of hits) {
        const card = document.createElement('div');
        card.className = 'search-hit-card';

        const checked = state.searchSelectedKeys.has(hit.key);

        // Build up to 4 snippet lines
        const lines = hit.text.split('\n');
        const snippetLines = [];
        for (let ln = 0; ln < lines.length; ln++) {
            regex.lastIndex = 0;
            if (regex.test(lines[ln])) {
                snippetLines.push({ lineNum: ln + 1, line: lines[ln] });
                if (snippetLines.length >= 4) break;
            }
        }

        const renderHighlightedLine = (line) => {
            regex.lastIndex = 0;
            let out = '';
            let last = 0;
            let m;
            while ((m = regex.exec(line)) !== null) {
                out += escapeHtml(line.slice(last, m.index));
                if (showReplacePreview && replaceVal !== '') {
                    const replacedPiece = m[0].replace(
                        buildSearchRegex(
                            document.getElementById('globalSearchQuery').value,
                            document.getElementById('searchCaseSensitive').checked,
                            document.getElementById('searchRegex').checked,
                        ),
                        replaceVal,
                    );
                    out += `<span class="hl-del">${escapeHtml(m[0])}</span><span class="hl-ins">${escapeHtml(replacedPiece)}</span>`;
                } else {
                    out += `<span class="hl-match">${escapeHtml(m[0])}</span>`;
                }
                last = m.index + m[0].length;
                if (m[0].length === 0) regex.lastIndex++;
            }
            out += escapeHtml(line.slice(last));
            return out;
        };

        card.innerHTML = `
            <div class="search-hit-head">
                <label class="search-hit-title">
                    <input type="checkbox" class="hit-check" ${checked ? 'checked' : ''} />
                    <span>${escapeHtml(hit.groupName)} › ${escapeHtml(hit.entryName)}</span>
                    <span class="node-meta">${escapeHtml(hit.file)} · ${hit.matches.length} 处</span>
                </label>
                <div class="breadcrumb-actions">
                    <button class="btn btn-xs btn-ghost btn-hit-jump">跳转编辑</button>
                    <button class="btn btn-xs btn-ghost btn-hit-replace">替换此条</button>
                </div>
            </div>
            <div class="search-hit-snippets">
                ${snippetLines.map(s => `<div class="search-snippet">L${s.lineNum}: ${renderHighlightedLine(s.line)}</div>`).join('')}
            </div>
        `;

        card.querySelector('.hit-check').addEventListener('change', (e) => {
            if (e.target.checked) state.searchSelectedKeys.add(hit.key);
            else state.searchSelectedKeys.delete(hit.key);
            document.getElementById('btnReplaceSelected').disabled = state.searchSelectedKeys.size === 0;
            summaryEl.textContent = `共找到 ${totalMatches} 处匹配，分布在 ${hits.length} 个条目中（已选中 ${state.searchSelectedKeys.size} 个条目）`;
        });

        card.querySelector('.btn-hit-jump').addEventListener('click', () => {
            closeModal('searchModal');
            jumpToEntry(hit.sourceId, hit.groupIndex, hit.entryIndex, hit.matches[0]);
        });

        card.querySelector('.btn-hit-replace').addEventListener('click', () => {
            applyReplaceToHits([hit]);
        });

        listEl.appendChild(card);
    }
}

function applyReplaceToHits(hitsToReplace) {
    const query = document.getElementById('globalSearchQuery').value;
    const replaceVal = document.getElementById('globalReplaceText').value;
    const caseSensitive = document.getElementById('searchCaseSensitive').checked;
    const useRegex = document.getElementById('searchRegex').checked;
    const regex = buildSearchRegex(query, caseSensitive, useRegex);
    if (!regex) return;

    let replacedEntries = 0;
    let totalReplacements = 0;
    for (const hit of hitsToReplace) {
        const src = getSource(hit.sourceId);
        const entry = src?.groups[hit.groupIndex]?.content[hit.entryIndex];
        if (!entry) continue;
        const before = entry.content ?? '';
        const after = before.replace(regex, replaceVal);
        if (after !== before) {
            entry.content = after;
            replacedEntries++;
            totalReplacements += hit.matches.length;
        }
    }

    renderAll();
    renderSearchResults(false);
    showToast(`已替换 ${replacedEntries} 个条目共 ${totalReplacements} 处（未保存，按 ⌘S 写入磁盘）`, 'success');
}

function jumpToEntry(sourceId, groupIndex, entryIndex, matchInfo = null) {
    const src = getSource(sourceId);
    if (!src) return;
    // Switch role if current role doesn't include this source
    const visibleIds = new Set(getVisibleSourcesForActiveRole().map(s => s.id));
    if (!visibleIds.has(sourceId)) {
        state.activeRole = src.roles?.[0] || 'all';
    }
    state.collapsedGroups.delete(`${sourceId}::${groupIndex}`);
    state.selection = { type: 'entry', sourceId, groupIndex, entryIndex };
    renderAll();

    if (matchInfo) {
        const ta = document.getElementById('entryContentInput');
        requestAnimationFrame(() => {
            ta.focus();
            ta.setSelectionRange(matchInfo.index, matchInfo.index + matchInfo.text.length);
            // Approximate scroll position
            const beforeLines = ta.value.slice(0, matchInfo.index).split('\n').length;
            ta.scrollTop = Math.max(0, (beforeLines - 4) * 23);
        });
    }
}

// ============================================================================
// Assembly Preview & Token Breakdown Modal
// ============================================================================

function renderPreviewModal() {
    const role = state.previewRole;
    const expandDynamic = state.previewExpandDynamic;
    const stepPhase = state.previewStepPhase;

    document.querySelectorAll('#previewRoleSeg .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.previewRole === role);
    });
    document.getElementById('previewStepPhase').classList.toggle('hidden', role !== 'step');
    document.getElementById('previewExpandDynamic').checked = expandDynamic;

    document.querySelectorAll('#breakdownSortSeg .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.sort === state.breakdownSort);
    });

    const groups = getAssembledGroupsForRole(role, stepPhase);
    const assembled = assembleGroups(groups, expandDynamic);

    document.getElementById('previewKpis').innerHTML = `
        <div class="kpi-card">
            <div class="kpi-label">总字符数</div>
            <div class="kpi-value">${assembled.chars.toLocaleString()}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">估算 Token 数（中英混合）</div>
            <div class="kpi-value">~${assembled.tokens.toLocaleString()}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">生效分组</div>
            <div class="kpi-value">${assembled.enabledGroupCount} / ${groups.length}</div>
        </div>
        <div class="kpi-card">
            <div class="kpi-label">生效条目</div>
            <div class="kpi-value">${assembled.enabledEntryCount}</div>
        </div>
    `;

    const breakdownList = document.getElementById('previewBreakdownList');
    breakdownList.innerHTML = '';

    let displayGroups = [...assembled.breakdown];
    if (state.breakdownSort === 'size') {
        displayGroups.sort((a, b) => b.tokens - a.tokens);
    }

    for (const g of displayGroups) {
        const pct = assembled.tokens > 0 ? (g.tokens / assembled.tokens) * 100 : 0;
        const gEl = document.createElement('div');
        gEl.className = 'breakdown-group';
        gEl.innerHTML = `
            <div class="breakdown-group-head">
                <span>${escapeHtml(g.groupName)} ${g.reused ? '<span class="tag tag-reused">复用</span>' : ''}${!g.enabled ? '<span class="node-meta">（已禁用）</span>' : ''}</span>
                <span class="node-meta">${g.tokens.toLocaleString()}t (${pct.toFixed(1)}%)</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, pct).toFixed(1)}%"></div></div>
        `;

        let entries = [...g.entries];
        if (state.breakdownSort === 'size') {
            entries.sort((a, b) => b.tokens - a.tokens);
        }

        for (const e of entries) {
            const ePct = assembled.tokens > 0 ? (e.tokens / assembled.tokens) * 100 : 0;
            const row = document.createElement('div');
            row.className = 'breakdown-entry-row';
            row.title = '点击跳转到此条目编辑';
            row.innerHTML = `
                <span class="breakdown-entry-name">${e.enabled ? '' : '⊘ '}${escapeHtml(e.entryName)}</span>
                <span class="node-meta">${e.chars}字 · ${e.tokens}t (${ePct.toFixed(1)}%)</span>
            `;
            row.addEventListener('click', () => {
                closeModal('previewModal');
                jumpToEntry(e.sourceId, e.groupIndex, e.entryIndex);
            });
            gEl.appendChild(row);
        }

        breakdownList.appendChild(gEl);
    }

    document.getElementById('assembledOutput').textContent = assembled.text || '（无已启用的提示词内容）';
}

// ============================================================================
// Modals & Raw Source Viewer
// ============================================================================

function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
}

async function openRawTsModal(sourceId) {
    const src = getSource(sourceId);
    if (!src) return;
    try {
        const res = await fetch(`/api/source-file?file=${encodeURIComponent(src.file)}`);
        const data = await res.json();
        if (!data.ok) throw new Error(data.error);
        document.getElementById('codeModalTitle').textContent = `磁盘当前源码：apps/server/src/Agent/prompts/${src.file}`;
        document.getElementById('codeModalContent').textContent = data.content;
        openModal('codeModal');
    } catch (err) {
        showToast(`读取源码失败：${err.message}`, 'error');
    }
}

async function runServerTypecheck() {
    const btn = document.getElementById('btnTypecheck');
    const origLabel = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>⏳ 校验中...</span>';
    try {
        const res = await fetch('/api/typecheck', { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
            showToast(`TS 类型校验通过 (${(data.durationMs / 1000).toFixed(1)}s)`, 'success', 4000);
        } else {
            document.getElementById('codeModalTitle').textContent = `TS 类型校验失败 (${(data.durationMs / 1000).toFixed(1)}s)`;
            document.getElementById('codeModalContent').textContent = data.output;
            openModal('codeModal');
            showToast('TypeScript 校验存在错误，请查看详情', 'error', 5000);
        }
    } catch (err) {
        showToast(`执行校验失败：${err.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = origLabel;
    }
}

// ============================================================================
// Event Wiring
// ============================================================================

function bindEvents() {
    // Role Tabs
    document.getElementById('roleTabs').addEventListener('click', (e) => {
        const btn = e.target.closest('.role-tab');
        if (!btn) return;
        state.activeRole = btn.dataset.role;
        const visibleIds = new Set(getVisibleSourcesForActiveRole().map(s => s.id));
        if (!state.selection || !visibleIds.has(state.selection.sourceId)) {
            selectFirstVisibleItem();
        }
        renderAll();
    });

    // Sidebar filter & expand/collapse
    document.getElementById('sidebarFilter').addEventListener('input', (e) => {
        state.filterText = e.target.value;
        renderSidebar();
    });
    document.getElementById('btnExpandAll').addEventListener('click', () => {
        state.collapsedGroups.clear();
        renderSidebar();
    });
    document.getElementById('btnCollapseAll').addEventListener('click', () => {
        for (const src of getVisibleSourcesForActiveRole()) {
            src.groups.forEach((_, gi) => state.collapsedGroups.add(`${src.id}::${gi}`));
        }
        renderSidebar();
    });

    // Topbar actions
    document.getElementById('btnSaveAll').addEventListener('click', saveAllDirty);
    document.getElementById('btnTypecheck').addEventListener('click', runServerTypecheck);
    document.getElementById('btnReload').addEventListener('click', async () => {
        if (getDirtySources().length > 0 && !confirm('当前有未保存的修改，重新加载将放弃这些草稿，确认继续？')) {
            return;
        }
        try {
            await loadPromptsFromServer(true);
            showToast('已从磁盘重新加载最新提示词', 'info');
        } catch (err) {
            showToast(`加载失败：${err.message}`, 'error');
        }
    });

    document.getElementById('btnSearch').addEventListener('click', () => {
        openModal('searchModal');
        const input = document.getElementById('globalSearchQuery');
        input.focus();
        input.select();
        renderSearchResults(true);
    });

    document.getElementById('btnPreview').addEventListener('click', () => {
        state.previewRole = state.activeRole === 'all' ? 'battle' : state.activeRole;
        openModal('previewModal');
        renderPreviewModal();
    });

    // Entry editor fields
    const getSelectedEntry = () => {
        if (state.selection?.type !== 'entry') return null;
        const src = getSource(state.selection.sourceId);
        const group = src?.groups[state.selection.groupIndex];
        const entry = group?.content[state.selection.entryIndex];
        return entry ? { src, group, entry, ...state.selection } : null;
    };

    document.getElementById('entryNameInput').addEventListener('input', (e) => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        ctx.entry.name = e.target.value;
        updateTopbarMetricsAndDirty();
        renderSidebar();
        document.getElementById('btnRevertEntry').disabled = !isEntryDirty(ctx.sourceId, ctx.groupIndex, ctx.entryIndex);
    });

    document.getElementById('entryIdInput').addEventListener('input', (e) => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        ctx.entry.id = e.target.value;
        updateTopbarMetricsAndDirty();
        renderSidebar();
        document.getElementById('btnRevertEntry').disabled = !isEntryDirty(ctx.sourceId, ctx.groupIndex, ctx.entryIndex);
    });

    document.getElementById('entryEnabledInput').addEventListener('change', (e) => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        ctx.entry.enabled = e.target.checked;
        renderAll();
    });

    const contentTextarea = document.getElementById('entryContentInput');
    contentTextarea.addEventListener('input', (e) => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        ctx.entry.content = e.target.value;
        updateTopbarMetricsAndDirty();
        updateDynamicBanner(ctx.src, ctx.groupIndex, ctx.entryIndex, ctx.entry);
        updateEntryStatsAndPreview(ctx.entry);
        renderSidebar();
        document.getElementById('btnRevertEntry').disabled = !isEntryDirty(ctx.sourceId, ctx.groupIndex, ctx.entryIndex);
    });

    // Tab indentation in textarea
    contentTextarea.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            e.preventDefault();
            insertTextAtCursor('  ');
        }
    });

    document.getElementById('editorModeSeg').addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.editorMode = btn.dataset.mode;
        renderEditor();
    });

    document.getElementById('btnToggleFont').addEventListener('click', () => {
        state.monoFont = !state.monoFont;
        renderEditor();
    });

    document.getElementById('btnViewRawTs').addEventListener('click', () => {
        if (state.selection) openRawTsModal(state.selection.sourceId);
    });

    document.getElementById('btnRevertEntry').addEventListener('click', () => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        const origEntry = state.originals.get(ctx.sourceId)?.[ctx.groupIndex]?.content?.[ctx.entryIndex];
        if (!origEntry) {
            showToast('此条目是新增的，无法还原到磁盘旧版本', 'info');
            return;
        }
        ctx.group.content[ctx.entryIndex] = deepClone(origEntry);
        renderAll();
        showToast('已还原此条目到上次保存状态', 'info');
    });

    document.getElementById('btnEntryMoveUp').addEventListener('click', () => {
        const ctx = getSelectedEntry();
        if (ctx) reorderEntry(ctx.sourceId, ctx.groupIndex, ctx.entryIndex, ctx.entryIndex - 1);
    });

    document.getElementById('btnEntryMoveDown').addEventListener('click', () => {
        const ctx = getSelectedEntry();
        if (ctx) reorderEntry(ctx.sourceId, ctx.groupIndex, ctx.entryIndex, ctx.entryIndex + 1);
    });

    document.getElementById('btnEntryDuplicate').addEventListener('click', () => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        const ids = new Set(ctx.group.content.map(e => e.id));
        const copy = deepClone(ctx.entry);
        copy.id = uniqueId(`${ctx.entry.id}_copy`, ids);
        copy.name = `${ctx.entry.name}（副本）`;
        ctx.group.content.splice(ctx.entryIndex + 1, 0, copy);
        state.selection = { type: 'entry', sourceId: ctx.sourceId, groupIndex: ctx.groupIndex, entryIndex: ctx.entryIndex + 1 };
        renderAll();
    });

    document.getElementById('btnEntryDelete').addEventListener('click', () => {
        const ctx = getSelectedEntry();
        if (!ctx) return;
        if (!confirm(`确认删除条目「${ctx.entry.name} (${ctx.entry.id})」？`)) return;
        ctx.group.content.splice(ctx.entryIndex, 1);
        if (ctx.group.content.length > 0) {
            state.selection = {
                type: 'entry',
                sourceId: ctx.sourceId,
                groupIndex: ctx.groupIndex,
                entryIndex: Math.min(ctx.entryIndex, ctx.group.content.length - 1),
            };
        } else {
            state.selection = { type: 'group', sourceId: ctx.sourceId, groupIndex: ctx.groupIndex };
        }
        renderAll();
    });

    // Group editor fields
    const getSelectedGroup = () => {
        if (state.selection?.type !== 'group') return null;
        const src = getSource(state.selection.sourceId);
        const group = src?.groups[state.selection.groupIndex];
        return group ? { src, group, ...state.selection } : null;
    };

    document.getElementById('groupNameInput').addEventListener('input', (e) => {
        const ctx = getSelectedGroup();
        if (!ctx) return;
        ctx.group.name = e.target.value;
        updateTopbarMetricsAndDirty();
        renderSidebar();
        document.getElementById('btnRevertGroup').disabled = !isGroupDirty(ctx.sourceId, ctx.groupIndex);
    });

    document.getElementById('groupIdInput').addEventListener('input', (e) => {
        const ctx = getSelectedGroup();
        if (!ctx) return;
        ctx.group.id = e.target.value;
        updateTopbarMetricsAndDirty();
        renderSidebar();
        document.getElementById('btnRevertGroup').disabled = !isGroupDirty(ctx.sourceId, ctx.groupIndex);
    });

    document.getElementById('groupEnabledInput').addEventListener('change', (e) => {
        const ctx = getSelectedGroup();
        if (!ctx) return;
        ctx.group.enabled = e.target.checked;
        renderAll();
    });

    document.getElementById('btnGroupViewRawTs').addEventListener('click', () => {
        if (state.selection) openRawTsModal(state.selection.sourceId);
    });

    document.getElementById('btnRevertGroup').addEventListener('click', () => {
        const ctx = getSelectedGroup();
        if (!ctx) return;
        const origGroup = state.originals.get(ctx.sourceId)?.[ctx.groupIndex];
        if (!origGroup) {
            showToast('此分组是新增的，无法还原到磁盘旧版本', 'info');
            return;
        }
        ctx.src.groups[ctx.groupIndex] = deepClone(origGroup);
        renderAll();
        showToast('已还原此分组到上次保存状态', 'info');
    });

    document.getElementById('btnGroupMoveUp').addEventListener('click', () => {
        const ctx = getSelectedGroup();
        if (ctx) reorderGroup(ctx.sourceId, ctx.groupIndex, ctx.groupIndex - 1);
    });

    document.getElementById('btnGroupMoveDown').addEventListener('click', () => {
        const ctx = getSelectedGroup();
        if (ctx) reorderGroup(ctx.sourceId, ctx.groupIndex, ctx.groupIndex + 1);
    });

    document.getElementById('btnGroupAddEntry').addEventListener('click', () => {
        const ctx = getSelectedGroup();
        if (ctx) addEntryToGroup(ctx.sourceId, ctx.groupIndex);
    });

    document.getElementById('btnGroupDelete').addEventListener('click', () => {
        const ctx = getSelectedGroup();
        if (!ctx || ctx.src.groups.length <= 1) return;
        if (!confirm(`确认删除整个分组「${ctx.group.name}」及其全部 ${ctx.group.content.length} 个条目？`)) return;
        ctx.src.groups.splice(ctx.groupIndex, 1);
        state.selection = {
            type: 'group',
            sourceId: ctx.sourceId,
            groupIndex: Math.min(ctx.groupIndex, ctx.src.groups.length - 1),
        };
        renderAll();
    });

    // Search Modal events
    ['globalSearchQuery', 'searchCaseSensitive', 'searchRegex', 'searchCurrentRoleOnly'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => renderSearchResults(true));
        document.getElementById(id).addEventListener('change', () => renderSearchResults(true));
    });
    document.getElementById('globalReplaceText').addEventListener('input', () => renderSearchResults(false));
    document.getElementById('btnSearchSelectAll').addEventListener('click', () => {
        const { hits } = computeSearchHits();
        if (state.searchSelectedKeys.size === hits.length) {
            state.searchSelectedKeys.clear();
        } else {
            state.searchSelectedKeys = new Set(hits.map(h => h.key));
        }
        renderSearchResults(false);
    });
    document.getElementById('btnReplaceSelected').addEventListener('click', () => {
        const { hits } = computeSearchHits();
        const selected = hits.filter(h => state.searchSelectedKeys.has(h.key));
        if (selected.length === 0) return;
        applyReplaceToHits(selected);
    });

    // Preview Modal events
    document.getElementById('previewRoleSeg').addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.previewRole = btn.dataset.previewRole;
        renderPreviewModal();
    });
    document.getElementById('previewStepPhase').addEventListener('change', (e) => {
        state.previewStepPhase = e.target.value;
        renderPreviewModal();
    });
    document.getElementById('previewExpandDynamic').addEventListener('change', (e) => {
        state.previewExpandDynamic = e.target.checked;
        renderPreviewModal();
    });
    document.getElementById('breakdownSortSeg').addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.breakdownSort = btn.dataset.sort;
        renderPreviewModal();
    });
    document.getElementById('btnCopyAssembled').addEventListener('click', async () => {
        const text = document.getElementById('assembledOutput').textContent;
        try {
            await navigator.clipboard.writeText(text);
            showToast('已复制完整组装后的 Prompt 到剪贴板', 'success');
        } catch {
            showToast('复制失败，请手动选中复制', 'error');
        }
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) backdrop.classList.add('hidden');
        });
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveAllDirty();
        } else if ((mod && e.key.toLowerCase() === 'k') || (mod && e.shiftKey && e.key.toLowerCase() === 'f')) {
            e.preventDefault();
            openModal('searchModal');
            const input = document.getElementById('globalSearchQuery');
            input.focus();
            input.select();
            renderSearchResults(true);
        } else if (e.key === 'Escape') {
            document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => m.classList.add('hidden'));
        }
    });

    window.addEventListener('beforeunload', (e) => {
        if (getDirtySources().length > 0) {
            e.preventDefault();
            e.returnValue = '';
        }
    });
}

// ============================================================================
// Bootstrap
// ============================================================================

bindEvents();
loadPromptsFromServer(false).catch(err => {
    showToast(`初始化失败：${err.message}`, 'error', 8000);
});
