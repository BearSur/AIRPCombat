const context = () => SillyTavern.getContext();
const asset = name => new URL(name, import.meta.url);
const battleTag = /<battle_setup>\s*([\s\S]*?)\s*<\/battle_setup>/i;
const recordHeader = '【AIRPCombat 战斗已结算】';
const SETTINGS_KEY = 'airpcombat';
const initialContext = context();
const eventSource = initialContext.eventSource;
const eventTypes = initialContext.eventTypes ?? initialContext.event_types ?? {};
const chatElement = document.querySelector('#chat');

// 兼容 SillyTavern 1.16+ 与反代子路径部署：避免顶层静态导入 /script.js 导致模块加载失败。
let hostScriptPromise;
let hostGenerating = false;
function loadHostScript() {
    if (hostScriptPromise) return hostScriptPromise;
    const candidates = [
        new URL('../../../../../../script.js', import.meta.url).href,
        '/script.js',
    ];
    hostScriptPromise = (async () => {
        for (const url of candidates) {
            try {
                return await import(url);
            } catch {
                // 尝试下一个候选路径。
            }
        }
        return null;
    })();
    return hostScriptPromise;
}

if (eventSource?.on) {
    if (eventTypes.GENERATION_STARTED) eventSource.on(eventTypes.GENERATION_STARTED, () => { hostGenerating = true; });
    if (eventTypes.GENERATION_ENDED) eventSource.on(eventTypes.GENERATION_ENDED, () => { hostGenerating = false; });
    if (eventTypes.GENERATION_STOPPED) eventSource.on(eventTypes.GENERATION_STOPPED, () => { hostGenerating = false; });
    if (eventTypes.CHAT_CHANGED) eventSource.on(eventTypes.CHAT_CHANGED, () => { hostGenerating = false; });
}

async function isHostGenerating() {
    const hostScript = await loadHostScript();
    if (typeof hostScript?.isGenerating === 'function') {
        try {
            return Boolean(hostScript.isGenerating());
        } catch {
            // 降级到事件与 DOM 状态检测。
        }
    } else if (typeof hostScript?.isGenerating === 'boolean') {
        return hostScript.isGenerating;
    }
    if (hostScript?.is_send_press) return true;
    if (hostGenerating) return true;
    const stopButton = document.querySelector('#mes_stop');
    return Boolean(stopButton && getComputedStyle(stopButton).display !== 'none');
}

async function submitHostTextarea() {
    const hostScript = await loadHostScript();
    if (typeof hostScript?.sendTextareaMessage === 'function') {
        await hostScript.sendTextareaMessage();
        return;
    }
    const sendBtn = document.querySelector('#send_but');
    if (!sendBtn) throw new Error('找不到酒馆发送按钮 #send_but');
    await new Promise(resolve => {
        const done = () => {
            clearTimeout(timer);
            if (eventSource?.removeListener) {
                if (eventTypes.GENERATION_ENDED) eventSource.removeListener(eventTypes.GENERATION_ENDED, done);
                if (eventTypes.GENERATION_STOPPED) eventSource.removeListener(eventTypes.GENERATION_STOPPED, done);
            }
            resolve();
        };
        const timer = setTimeout(done, 1_200_000);
        if (eventSource?.on) {
            if (eventTypes.GENERATION_ENDED) eventSource.on(eventTypes.GENERATION_ENDED, done);
            if (eventTypes.GENERATION_STOPPED) eventSource.on(eventTypes.GENERATION_STOPPED, done);
        }
        sendBtn.click();
    });
}

const PROVIDERS = [
    { id: 'openai-compat', label: 'OpenAI 兼容（通用 / 中转站）', defaultUrl: 'https://api.openai.com/v1', placeholderModel: 'gpt-4.1 / deepseek-chat / ...' },
    { id: 'deepseek', label: 'DeepSeek 官方', defaultUrl: 'https://api.deepseek.com', placeholderModel: 'deepseek-flash' },
    { id: 'anthropic', label: 'Anthropic (Claude)', defaultUrl: 'https://api.anthropic.com', placeholderModel: 'claude-sonnet-4-5' },
    { id: 'google', label: 'Google Gemini', defaultUrl: 'https://generativelanguage.googleapis.com/v1beta', placeholderModel: 'gemini-2.5-flash' },
    { id: 'openrouter', label: 'OpenRouter', defaultUrl: 'https://openrouter.ai/api/v1', placeholderModel: 'deepseek/deepseek-chat' },
    { id: 'openai', label: 'OpenAI (Responses API)', defaultUrl: 'https://api.openai.com/v1', placeholderModel: 'gpt-5-mini' },
];
const THINKING_LEVELS = [
    { id: 'high', label: '高（默认）' },
    { id: 'medium', label: '中' },
    { id: 'low', label: '低' },
    { id: 'off', label: '关闭' },
];

let loadRuntime;
let battle;
let job;
let owner;
let selectedPresetId;
let settingsTab = 'api';
let showApiKey = false;
let modelPickerOpen = false;
let modelSearchQuery = '';
const fetchedModelsByPreset = new Map();

let promptTemplates = null;
let promptTemplatesLoading = false;
let modRuntimeApi = null;
let modRuntimeLoading = false;
let promptAgentTab = 'battle';
let advancedPromptSectionOpen = false;
const expandedPromptEntries = new Set();
const collapsedPromptGroups = new Set();

function providerMeta(providerId) {
    return PROVIDERS.find(item => item.id === providerId) ?? PROVIDERS[0];
}

function makePresetId() {
    return 'preset_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

function makePromptPresetId() {
    return 'prompt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

function makeCustomPromptEntryId() {
    return 'custom_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

function sanitizePromptPatch(raw) {
    if (!raw || typeof raw !== 'object') {
        return { groupOverrides: {}, entryOverrides: {}, customEntries: [] };
    }
    const groupOverrides = {};
    if (raw.groupOverrides && typeof raw.groupOverrides === 'object') {
        for (const [groupId, value] of Object.entries(raw.groupOverrides)) {
            if (groupId && value && typeof value === 'object' && typeof value.enabled === 'boolean') {
                groupOverrides[groupId] = { enabled: value.enabled };
            }
        }
    }
    const entryOverrides = {};
    if (raw.entryOverrides && typeof raw.entryOverrides === 'object') {
        for (const [entryKey, value] of Object.entries(raw.entryOverrides)) {
            if (!entryKey || !value || typeof value !== 'object') continue;
            const cleaned = {};
            if (typeof value.enabled === 'boolean') cleaned.enabled = value.enabled;
            if (typeof value.content === 'string') cleaned.content = value.content;
            if (cleaned.enabled !== undefined || cleaned.content !== undefined) {
                entryOverrides[entryKey] = cleaned;
            }
        }
    }
    const customEntries = [];
    const seenIds = new Set();
    if (Array.isArray(raw.customEntries)) {
        for (const entry of raw.customEntries) {
            if (!entry || typeof entry !== 'object') continue;
            const rawId = typeof entry.id === 'string' && entry.id.trim()
                ? entry.id.trim()
                : makeCustomPromptEntryId();
            let id = rawId;
            while (seenIds.has(id)) id = `${rawId}_${seenIds.size + 1}`;
            seenIds.add(id);
            customEntries.push({
                id,
                groupId: typeof entry.groupId === 'string' ? entry.groupId.trim() : '',
                name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : '自定义条目',
                enabled: typeof entry.enabled === 'boolean' ? entry.enabled : true,
                content: typeof entry.content === 'string' ? entry.content : '',
            });
        }
    }
    return { groupOverrides, entryOverrides, customEntries };
}

function createDefaultPromptPreset(overrides = {}) {
    return {
        id: overrides.id ?? makePromptPresetId(),
        name: overrides.name ?? '官方默认（通用战棋）',
        author: overrides.author ?? 'AIRPCombat',
        description: overrides.description ?? '内置通用战棋开局、裁判、独立决策与玩家助手提示词，未改动条目随插件升级自动同步。',
        setup: sanitizePromptPatch(overrides.setup),
        battle: sanitizePromptPatch(overrides.battle),
        decision_ai: sanitizePromptPatch(overrides.decision_ai),
        assistant: sanitizePromptPatch(overrides.assistant),
    };
}

function createDestinyPromptPreset() {
    return createDefaultPromptPreset({
        id: 'builtin_destiny',
        name: '命定之诗',
        author: 'AIRPCombat',
        description: '同步开启开局/锻造的「命定之诗适配」与裁判的「命定之诗战斗兼容层」，适配 MVU 参战资料、生命层级与 7 档命中评级。',
        setup: { groupOverrides: { destiny_adapter: { enabled: true } } },
        battle: { groupOverrides: { destiny_combat_compat: { enabled: true } } },
    });
}

function createDefaultPreset(overrides = {}) {
    const provider = overrides.provider ?? 'deepseek';
    const meta = providerMeta(provider);
    return {
        id: overrides.id ?? makePresetId(),
        name: overrides.name ?? 'DeepSeek 默认',
        provider,
        baseUrl: overrides.baseUrl ?? meta.defaultUrl,
        apiKey: overrides.apiKey ?? '',
        model: overrides.model ?? (provider === 'deepseek' ? 'deepseek-flash' : ''),
        thinkingLevel: overrides.thinkingLevel ?? 'high',
    };
}

function ensureSettings() {
    const ctx = context();
    if (!ctx.extensionSettings || typeof ctx.extensionSettings !== 'object') {
        ctx.extensionSettings = {};
    }
    let stored = ctx.extensionSettings[SETTINGS_KEY];
    if (!stored || typeof stored !== 'object' || !Array.isArray(stored.presets) || stored.presets.length === 0) {
        const initial = createDefaultPreset();
        const initialPrompt = createDefaultPromptPreset();
        const destinyPrompt = createDestinyPromptPreset();
        stored = {
            version: 2,
            presets: [initial],
            sharedPreset: false,
            setupPresetId: initial.id,
            battlePresetId: initial.id,
            decisionAiMode: 'auto',
            migratedDecisionAiDefault: true,
            decisionAiPresetId: '',
            assistantPresetId: '',
            promptPresets: [initialPrompt, destinyPrompt],
            activePromptPresetId: initialPrompt.id,
            seededBuiltinPresets: ['builtin_destiny'],
        };
        ctx.extensionSettings[SETTINGS_KEY] = stored;
    }
    stored.presets = stored.presets.map((raw, index) => ({
        id: typeof raw?.id === 'string' && raw.id ? raw.id : makePresetId(),
        name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name : `预设 ${index + 1}`,
        provider: PROVIDERS.some(p => p.id === raw?.provider) ? raw.provider : 'openai-compat',
        baseUrl: typeof raw?.baseUrl === 'string' ? raw.baseUrl : providerMeta(raw?.provider).defaultUrl,
        apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey : '',
        model: typeof raw?.model === 'string' ? raw.model : '',
        thinkingLevel: THINKING_LEVELS.some(t => t.id === raw?.thinkingLevel) ? raw.thinkingLevel : 'high',
    }));
    const validIds = new Set(stored.presets.map(p => p.id));
    const fallbackId = stored.presets[0].id;
    if (!validIds.has(stored.setupPresetId)) stored.setupPresetId = fallbackId;
    if (stored.sharedPreset === true || !validIds.has(stored.battlePresetId)) {
        stored.battlePresetId = stored.setupPresetId;
    }
    stored.sharedPreset = false;
    if (!['off', 'auto', 'all_npcs'].includes(stored.decisionAiMode)) {
        stored.decisionAiMode = 'auto';
    }
    if (!stored.migratedDecisionAiDefault) {
        if (stored.decisionAiMode === 'off') stored.decisionAiMode = 'auto';
        stored.migratedDecisionAiDefault = true;
    }
    if (typeof stored.decisionAiPresetId !== 'string' || (stored.decisionAiPresetId && !validIds.has(stored.decisionAiPresetId))) {
        stored.decisionAiPresetId = '';
    }
    if (typeof stored.assistantPresetId !== 'string' || (stored.assistantPresetId && !validIds.has(stored.assistantPresetId))) {
        stored.assistantPresetId = '';
    }
    if (!validIds.has(selectedPresetId)) selectedPresetId = stored.setupPresetId;

    if (!Array.isArray(stored.promptPresets) || stored.promptPresets.length === 0) {
        const initialPrompt = createDefaultPromptPreset();
        const destinyPrompt = createDestinyPromptPreset();
        stored.promptPresets = [initialPrompt, destinyPrompt];
        stored.activePromptPresetId = initialPrompt.id;
        stored.seededBuiltinPresets = ['builtin_destiny'];
    } else {
        stored.promptPresets = stored.promptPresets.map((raw, index) => createDefaultPromptPreset({
            id: typeof raw?.id === 'string' && raw.id ? raw.id : makePromptPresetId(),
            name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name : `提示词预设 ${index + 1}`,
            author: typeof raw?.author === 'string' ? raw.author : '',
            description: typeof raw?.description === 'string' ? raw.description : '',
            setup: raw?.setup,
            battle: raw?.battle,
            decision_ai: raw?.decision_ai,
            assistant: raw?.assistant,
        }));
        const seeded = Array.isArray(stored.seededBuiltinPresets) ? stored.seededBuiltinPresets : [];
        if (!seeded.includes('builtin_destiny') && !stored.promptPresets.some(p => p.id === 'builtin_destiny')) {
            stored.promptPresets.push(createDestinyPromptPreset());
        }
        stored.seededBuiltinPresets = [...new Set([...seeded, 'builtin_destiny'])];
    }
    const validPromptIds = new Set(stored.promptPresets.map(p => p.id));
    if (!validPromptIds.has(stored.activePromptPresetId)) {
        stored.activePromptPresetId = stored.promptPresets[0].id;
    }
    stored.enabledPluginIds = ['builtin.terrain-props', 'builtin.dynamic-entities'];
    stored.mods = [];
    return stored;
}

function getPluginRuntimeConfig() {
    ensureSettings();
    return {
        enabledPluginIds: ['builtin.terrain-props', 'builtin.dynamic-entities'],
        mods: [],
    };
}

function getActivePromptPreset() {
    const settings = ensureSettings();
    return settings.promptPresets.find(p => p.id === settings.activePromptPresetId) ?? settings.promptPresets[0];
}

function saveSettings() {
    const ctx = context();
    ctx.saveSettingsDebounced?.();
}

function getPresetById(id) {
    return ensureSettings().presets.find(p => p.id === id);
}

function getAgentPresets() {
    const settings = ensureSettings();
    const setupPreset = getPresetById(settings.setupPresetId) ?? settings.presets[0];
    const battlePreset = getPresetById(settings.battlePresetId) ?? setupPreset;
    const decisionAiPreset = settings.decisionAiPresetId
        ? (getPresetById(settings.decisionAiPresetId) ?? battlePreset)
        : battlePreset;
    const assistantPreset = settings.assistantPresetId
        ? (getPresetById(settings.assistantPresetId) ?? battlePreset)
        : battlePreset;
    return {
        setupPreset,
        battlePreset,
        decisionAiPreset,
        assistantPreset,
        assistantPresetId: settings.assistantPresetId || '',
        decisionAiMode: settings.decisionAiMode,
        shared: setupPreset.id === battlePreset.id,
    };
}

function presetReady(preset) {
    return Boolean(preset && preset.baseUrl.trim() && preset.model.trim() && preset.apiKey.trim());
}

function activePresetsLabel() {
    const { setupPreset, battlePreset, shared } = getAgentPresets();
    if (!presetReady(setupPreset) || !presetReady(battlePreset)) return '未配置 API';
    if (shared || setupPreset.id === battlePreset.id) return setupPreset.name;
    return `开局:${setupPreset.name} / 战斗:${battlePreset.name}`;
}

async function getRuntime() {
    loadRuntime ??= import('./runtime.bundle.js').catch(error => {
        loadRuntime = undefined;
        throw error;
    });
    return loadRuntime;
}

function chatKey() {
    const { getCurrentChatId, characterId, groupId, characters } = context();
    const chatId = getCurrentChatId();
    return chatId ? JSON.stringify([groupId, characters?.[characterId]?.avatar, chatId]) : undefined;
}

function readBattleSetup(message) {
    if (!message || message.is_user || message.is_system || typeof message.mes !== 'string') return undefined;
    return message.mes.match(battleTag)?.[1].trim();
}

function readBattleRecord(message) {
    if (!message || message.is_system || typeof message.mes !== 'string') return undefined;
    const trimmed = message.mes.trim();
    return trimmed.startsWith(recordHeader) ? trimmed : undefined;
}

function summarizeBattleSetup(setupText) {
    const lines = setupText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const pick = prefix => {
        const found = lines.find(line => line.startsWith(prefix));
        return found ? found.slice(prefix.length).replace(/^[：:]\s*/, '').trim() : '';
    };
    const title = pick('战斗标题') || pick('标题');
    const cause = pick('交战起因与目标') || pick('交战起因');
    const scene = pick('场景环境') || pick('场景与地形') || pick('场景');
    const parts = [title, cause || scene].filter(Boolean);
    if (parts.length > 0) return parts.join(' · ').slice(0, 72);
    return (lines[0] ?? '已就绪').slice(0, 72);
}

function summarizeBattleRecord(recordText) {
    const lines = recordText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const firstLine = lines[0] ?? '';
    const title = firstLine.startsWith(recordHeader)
        ? firstLine.slice(recordHeader.length).trim()
        : '';
    const pick = prefix => {
        const found = lines.find(line => line.startsWith(prefix));
        return found ? found.slice(prefix.length).replace(/^[：:]\s*/, '').trim() : '';
    };
    const result = pick('战斗结果');
    const participants = pick('参战方');
    return {
        title: title || '战棋战斗记录',
        summary: (result || participants || '点击展开查看完整战报').slice(0, 80),
    };
}

/* ==================== 1. 酒馆原生风格设置弹窗（挂载于魔法棒菜单） ==================== */
const settingsDialog = document.createElement('dialog');
settingsDialog.className = 'airp-st-dialog';
settingsDialog.setAttribute('aria-label', 'AIRPCombat 设置');
settingsDialog.innerHTML = `
    <div class="airp-st-shell">
        <header class="airp-st-header">
            <div class="airp-st-title">
                <i class="fa-solid fa-dice-d20"></i>
                <strong>AIRPCombat</strong>
            </div>
            <div class="airp-st-header-actions">
                <button type="button" class="menu_button" data-st-open-board hidden>
                    <i class="fa-solid fa-chess-board"></i> 返回战斗
                </button>
                <button type="button" class="menu_button" data-st-close aria-label="关闭设置">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>
        </header>

        <nav class="airp-st-tabs" role="tablist">
            <button type="button" class="menu_button" role="tab" data-st-tab="api">
                <i class="fa-solid fa-plug"></i> API 预设
            </button>
            <button type="button" class="menu_button" role="tab" data-st-tab="tools">
                <i class="fa-solid fa-screwdriver-wrench"></i> 战局与工具
            </button>
            <button type="button" class="menu_button" role="tab" data-st-tab="prompts">
                <i class="fa-solid fa-file-lines"></i> 提示词
            </button>
            <button type="button" class="menu_button" role="tab" data-st-tab="mods" hidden>
                <i class="fa-solid fa-puzzle-piece"></i> 插件与 MOD
            </button>
        </nav>

        <div class="airp-st-notice" data-st-notice hidden></div>

        <section class="airp-st-pane" data-st-pane="api">
            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>Agent 预设分配</span>
                </div>
                <div class="airp-st-assign-grid">
                    <label class="airp-st-field">
                        <span>开局组装 AI（Setup Agent）</span>
                        <select class="text_pole" data-st-setup-preset></select>
                    </label>
                    <label class="airp-st-field">
                        <span>战斗裁判 AI（Battle Agent）</span>
                        <select class="text_pole" data-st-battle-preset></select>
                    </label>
                    <label class="airp-st-field">
                        <span>独立决策 AI 模式（NPC 玩家）</span>
                        <select class="text_pole" data-st-decision-mode>
                            <option value="off">关闭（全部由裁判托管）</option>
                            <option value="auto">按开局编组启用（推荐）</option>
                            <option value="all_npcs">全部非玩家启用</option>
                        </select>
                    </label>
                    <label class="airp-st-field">
                        <span>独立决策 AI 模型预设</span>
                        <select class="text_pole" data-st-decision-preset></select>
                    </label>
                    <label class="airp-st-field">
                        <span>玩家 AI 助手（小熊）模型预设</span>
                        <select class="text_pole" data-st-assistant-preset></select>
                    </label>
                </div>
            </div>

            <div class="airp-st-preset-layout">
                <aside class="airp-st-preset-sidebar">
                    <div class="airp-st-sidebar-head">
                        <span>预设列表</span>
                        <button type="button" class="menu_button" data-st-add-preset title="新建 API 预设">
                            <i class="fa-solid fa-plus"></i> 新建
                        </button>
                    </div>
                    <div class="airp-st-preset-list" data-st-preset-list></div>
                </aside>

                <div class="airp-st-preset-editor" data-st-editor>
                    <div class="airp-st-form-grid">
                        <label class="airp-st-field">
                            <span>预设名称</span>
                            <input type="text" class="text_pole" data-ed-name placeholder="例如：DeepSeek 战斗">
                        </label>
                        <label class="airp-st-field">
                            <span>调用方（协议）</span>
                            <select class="text_pole" data-ed-provider></select>
                        </label>
                        <label class="airp-st-field airp-st-span2">
                            <span>API 地址（Base URL）</span>
                            <input type="url" class="text_pole" data-ed-url placeholder="https://api.deepseek.com">
                        </label>
                        <label class="airp-st-field airp-st-span2">
                            <span>API 密钥（API Key）</span>
                            <div class="airp-st-input-row">
                                <input type="password" class="text_pole" data-ed-key autocomplete="off" placeholder="sk-...">
                                <button type="button" class="menu_button" data-ed-toggle-key title="显示/隐藏密钥">
                                    <i class="fa-solid fa-eye"></i>
                                </button>
                            </div>
                        </label>
                        <div class="airp-st-field airp-st-span2">
                            <span>模型名称（Model ID）</span>
                            <div class="airp-st-input-row">
                                <input type="text" class="text_pole" data-ed-model placeholder="输入模型 ID 或点击右侧获取">
                                <button type="button" class="menu_button" data-ed-fetch-models>
                                    <i class="fa-solid fa-rotate"></i> 获取模型列表
                                </button>
                            </div>
                            <div class="airp-st-model-picker" data-ed-model-picker hidden>
                                <input type="text" class="text_pole" data-ed-model-search placeholder="搜索过滤模型名…">
                                <div class="airp-st-model-list" data-ed-model-list></div>
                            </div>
                        </div>
                        <label class="airp-st-field">
                            <span>思考强度（Thinking）</span>
                            <select class="text_pole" data-ed-thinking></select>
                        </label>
                    </div>

                    <div class="airp-st-editor-actions">
                        <button type="button" class="menu_button" data-ed-test>
                            <i class="fa-solid fa-bolt"></i> 测试连接
                        </button>
                        <button type="button" class="menu_button" data-ed-duplicate>
                            <i class="fa-solid fa-copy"></i> 复制预设
                        </button>
                        <button type="button" class="menu_button airp-st-danger" data-ed-delete>
                            <i class="fa-solid fa-trash"></i> 删除
                        </button>
                        <span class="airp-st-test-status" data-ed-status></span>
                    </div>
                </div>
            </div>
        </section>

        <section class="airp-st-pane" data-st-pane="tools" hidden>
            <div class="airp-st-box" data-st-active-battle hidden>
                <div class="airp-st-box-head">
                    <span>当前聊天进行中的战局</span>
                </div>
                <div class="airp-st-btn-row">
                    <button type="button" class="menu_button" data-st-resume-board>
                        <i class="fa-solid fa-chess-board"></i> 返回战斗
                    </button>
                    <button type="button" class="menu_button" data-st-download-log>
                        <i class="fa-solid fa-download"></i> 下载战斗日志
                    </button>
                    <button type="button" class="menu_button airp-st-danger" data-st-reset-battle>
                        <i class="fa-solid fa-trash-can"></i> 丢弃本地战斗
                    </button>
                </div>
            </div>

            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>手动开战（无 &lt;battle_setup&gt; 时的兜底入口）</span>
                </div>
                <textarea class="text_pole airp-st-manual-text" data-st-manual-input rows="6" placeholder="直接粘贴 <battle_setup> 内容或手动描述参战双方、场景与起因…"></textarea>
                <div class="airp-st-btn-row">
                    <button type="button" class="menu_button" data-st-manual-start>
                        <i class="fa-solid fa-play"></i> 立即开战
                    </button>
                </div>
            </div>
        </section>

        <section class="airp-st-pane" data-st-pane="prompts" hidden>
            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>提示词预设（开局 AI + 战斗 AI）</span>
                    <span class="airp-pr-summary-badge" data-pr-summary>与官方默认一致</span>
                </div>
                <div class="airp-pr-bar">
                    <select class="text_pole" data-pr-select aria-label="选择当前生效的提示词预设"></select>
                    <button type="button" class="menu_button" data-pr-add title="新建空白默认预设">
                        <i class="fa-solid fa-plus"></i> 新建
                    </button>
                    <button type="button" class="menu_button" data-pr-duplicate title="复制当前预设">
                        <i class="fa-solid fa-copy"></i> 复制
                    </button>
                    <button type="button" class="menu_button" data-pr-import title="导入社区分享的提示词预设 JSON">
                        <i class="fa-solid fa-file-import"></i> 导入
                    </button>
                    <button type="button" class="menu_button" data-pr-export title="导出当前预设为 JSON 分享">
                        <i class="fa-solid fa-file-export"></i> 导出
                    </button>
                    <button type="button" class="menu_button" data-pr-reset title="清空当前预设的所有修改与自定义条目">
                        <i class="fa-solid fa-rotate-left"></i> 恢复默认
                    </button>
                    <button type="button" class="menu_button airp-st-danger" data-pr-delete title="删除当前预设">
                        <i class="fa-solid fa-trash"></i> 删除
                    </button>
                    <input type="file" accept=".json,application/json" data-pr-import-file hidden>
                </div>
                <div class="airp-pr-meta-grid">
                    <label class="airp-st-field">
                        <span>预设名称</span>
                        <input type="text" class="text_pole" data-pr-name placeholder="例如：严格 5e 暴击与战术增强包">
                    </label>
                    <label class="airp-st-field">
                        <span>作者</span>
                        <input type="text" class="text_pole" data-pr-author placeholder="可选，导出分享时附带">
                    </label>
                    <label class="airp-st-field airp-st-span2">
                        <span>预设简介</span>
                        <input type="text" class="text_pole" data-pr-desc placeholder="简要说明规则改动、文风特点或适用模型…">
                    </label>
                </div>
                <p class="airp-st-help">
                    仅保存改动过的条目与新增自定义条目，未改条目随插件版本自动更新。开战触发（<code>&lt;battle_setup&gt;</code>）与战后叙事提示词位于酒馆「世界书」中，可直接编辑。
                </p>
            </div>

            <div class="airp-st-box">
                <div class="airp-pr-toolbar">
                    <div class="airp-pr-subtabs" role="tablist">
                        <button type="button" class="menu_button" role="tab" data-pr-agent="battle">
                            <i class="fa-solid fa-shield-halved"></i> 战斗裁判 AI <small data-pr-count-battle></small>
                        </button>
                        <button type="button" class="menu_button" role="tab" data-pr-agent="setup">
                            <i class="fa-solid fa-wand-magic-sparkles"></i> 开局组装 AI <small data-pr-count-setup></small>
                        </button>
                        <button type="button" class="menu_button" role="tab" data-pr-agent="decision_ai">
                            <i class="fa-solid fa-chess-knight"></i> 独立决策 AI <small data-pr-count-decision></small>
                        </button>
                        <button type="button" class="menu_button" role="tab" data-pr-agent="assistant">
                            <i class="fa-solid fa-paw"></i> 玩家助手 AI <small data-pr-count-assistant></small>
                        </button>
                    </div>
                    <button type="button" class="menu_button" data-pr-preview>
                        <i class="fa-solid fa-eye"></i> 预览最终全文
                    </button>
                </div>
                <div class="airp-pr-groups" data-pr-groups></div>
            </div>
        </section>

        <section class="airp-st-pane" data-st-pane="mods" hidden>
            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>内置功能插件</span>
                    <span class="airp-pr-summary-badge" data-mod-summary>加载中…</span>
                </div>
                <div class="airp-mod-list" data-mod-plugins></div>
                <p class="airp-st-help">
                    关闭不需要的插件可避免向 AI 暴露多余工具和规则提示词；开局后本局启用的插件与 MOD 清单会锁定。
                </p>
            </div>

            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>L2 数据 MOD 包（按从上到下顺序覆盖合并）</span>
                </div>
                <div class="airp-pr-bar">
                    <button type="button" class="menu_button" data-mod-import-btn>
                        <i class="fa-solid fa-file-import"></i> 导入 JSON 文件
                    </button>
                    <button type="button" class="menu_button" data-mod-paste-btn>
                        <i class="fa-solid fa-clipboard"></i> 粘贴 JSON 导入
                    </button>
                    <input type="file" accept=".json,application/json" data-mod-import-file hidden>
                </div>
                <div class="airp-mod-paste-box" data-mod-paste-box hidden>
                    <textarea class="text_pole" data-mod-paste-input placeholder='{"manifest":{"id":"mod.example","name":"示例拓展包","version":"1.0.0"},"contributes":{}}'></textarea>
                    <div class="airp-pr-bar">
                        <button type="button" class="menu_button" data-mod-paste-submit>
                            <i class="fa-solid fa-check"></i> 校验并导入
                        </button>
                        <button type="button" class="menu_button" data-mod-paste-cancel>取消</button>
                    </div>
                </div>
                <div class="airp-st-notice" data-mod-notice hidden></div>
                <div class="airp-mod-list" data-mod-list></div>
            </div>
        </section>
    </div>
`;
document.body.append(settingsDialog);

const promptPreviewDialog = document.createElement('dialog');
promptPreviewDialog.className = 'airp-st-dialog airp-pr-preview-dialog';
promptPreviewDialog.setAttribute('aria-label', '最终提示词预览');
promptPreviewDialog.innerHTML = `
    <div class="airp-st-shell">
        <header class="airp-st-header">
            <div class="airp-st-title">
                <i class="fa-solid fa-file-code"></i>
                <strong data-pr-preview-title>最终系统提示词预览</strong>
                <span class="airp-pr-summary-badge" data-pr-preview-chars></span>
            </div>
            <div class="airp-st-header-actions">
                <button type="button" class="menu_button" data-pr-preview-copy>
                    <i class="fa-solid fa-copy"></i> 复制全文
                </button>
                <button type="button" class="menu_button" data-pr-preview-close aria-label="关闭预览">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>
        </header>
        <div class="airp-pr-preview-body">
            <pre class="airp-pr-preview-code" data-pr-preview-code></pre>
        </div>
    </div>
`;
document.body.append(promptPreviewDialog);

/* ==================== 2. 战斗运行弹窗（准备进度 + 全屏/窗口棋盘） ==================== */
const battleDialog = document.createElement('dialog');
battleDialog.className = 'airp-dialog';
battleDialog.setAttribute('aria-label', 'AIRPCombat 棋盘');
battleDialog.innerHTML = `
    <header class="airp-header">
        <strong>AIRPCombat</strong>
        <span data-status role="status" aria-live="polite"></span>
        <button type="button" data-window-mode class="menu_button" hidden>窗口模式</button>
        <button type="button" data-open-settings class="menu_button">设置</button>
        <button type="button" data-close class="menu_button" aria-label="返回酒馆">返回酒馆</button>
    </header>
    <div data-preparing class="airp-preparing" hidden>
        <div class="airp-setup-activity">
            <button type="button" data-setup-activity-toggle class="airp-setup-activity-head" aria-expanded="true">
                <span class="airp-setup-dot" aria-hidden="true"></span>
                <span data-setup-stage class="airp-setup-stage">开局 Agent 正在组装战斗…</span>
                <span data-setup-time class="airp-setup-time">0s</span>
                <span data-setup-arrow aria-hidden="true">▴</span>
            </button>
            <div data-setup-body class="airp-setup-activity-body">
                <div data-setup-steps class="airp-setup-steps"></div>
                <div data-setup-think></div>
            </div>
        </div>
        <div class="airp-preparing-hint" data-preparing-hint hidden></div>
        <div class="airp-preparing-error" data-preparing-error hidden></div>
        <div class="airp-buttons">
            <button type="button" class="menu_button airp-st-danger" data-cancel-setup>中止开战</button>
            <button type="button" class="menu_button" data-retry-setup hidden>重试开战</button>
            <button type="button" class="menu_button" data-setup-open-settings hidden>打开 API 设置</button>
        </div>
    </div>
    <div data-board class="airp-board" hidden>
        <div class="airp-buttons">
            <button type="button" data-reset class="menu_button">丢弃本地战斗</button>
            <button type="button" data-decision-ai class="menu_button" hidden>独立决策 AI</button>
            <button type="button" data-download-log class="menu_button">下载战斗日志</button>
            <button type="button" data-send class="menu_button interactable" hidden>确认并生成战斗描述</button>
        </div>
        <div data-fs-hud class="airp-fs-hud" hidden>
            <div class="airp-fs-menu-wrap">
                <button type="button" data-fs-toggle class="airp-fs-toggle" aria-haspopup="menu" aria-expanded="false" aria-label="打开棋盘菜单">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
                    <span class="airp-fs-pop" role="tooltip">菜单</span>
                </button>
                <div data-fs-menu class="airp-fs-menu" role="menu" hidden>
                    <button type="button" role="menuitem" data-fs-window>❐ 切换窗口模式</button>
                    <button type="button" role="menuitem" data-fs-settings>⚙ API 预设设置</button>
                    <button type="button" role="menuitem" data-fs-decision-ai hidden>♞ 独立决策 AI</button>
                    <button type="button" role="menuitem" data-fs-download>⬇ 下载战斗日志</button>
                    <button type="button" role="menuitem" data-fs-close>✕ 返回酒馆</button>
                    <div class="airp-fs-sep" role="separator"></div>
                    <button type="button" role="menuitem" data-fs-reset class="danger">🗑 丢弃本地战斗</button>
                </div>
            </div>
            <button type="button" data-fs-send class="airp-fs-send" hidden>✦ 生成战斗描述</button>
            <span data-fs-status class="airp-fs-status" hidden></span>
        </div>
    </div>
`;
document.body.append(battleDialog);

/* ==================== 2.5 酒馆风格确认弹窗（防误触） ==================== */
const confirmDialog = document.createElement('dialog');
confirmDialog.className = 'airp-confirm-dialog';
confirmDialog.setAttribute('aria-modal', 'true');
confirmDialog.innerHTML = `
    <div class="airp-confirm-shell">
        <header class="airp-confirm-header">
            <strong class="airp-confirm-title" data-confirm-title></strong>
            <button type="button" class="menu_button airp-confirm-close" data-confirm-close aria-label="关闭弹窗">
                <i class="fa-solid fa-xmark"></i>
            </button>
        </header>
        <div class="airp-confirm-body">
            <p class="airp-confirm-message" data-confirm-message></p>
            <p class="airp-confirm-note" data-confirm-note hidden></p>
        </div>
        <footer class="airp-confirm-actions">
            <button type="button" class="menu_button airp-confirm-left" data-confirm-left></button>
            <button type="button" class="menu_button airp-confirm-right" data-confirm-right></button>
        </footer>
    </div>
`;
document.body.append(confirmDialog);

const confirmTitleEl = confirmDialog.querySelector('[data-confirm-title]');
const confirmMessageEl = confirmDialog.querySelector('[data-confirm-message]');
const confirmNoteEl = confirmDialog.querySelector('[data-confirm-note]');
const confirmLeftBtn = confirmDialog.querySelector('[data-confirm-left]');
const confirmRightBtn = confirmDialog.querySelector('[data-confirm-right]');
const confirmCloseBtn = confirmDialog.querySelector('[data-confirm-close]');
let confirmResolver = null;

function resolveConfirmDialog(result) {
    const finish = confirmResolver;
    confirmResolver = null;
    if (confirmDialog.open) confirmDialog.close();
    finish?.(result);
}

confirmLeftBtn.addEventListener('click', () => resolveConfirmDialog('left'));
confirmRightBtn.addEventListener('click', () => resolveConfirmDialog('right'));
confirmCloseBtn.addEventListener('click', () => resolveConfirmDialog('close'));
confirmDialog.addEventListener('cancel', event => {
    event.preventDefault();
    event.stopPropagation();
    resolveConfirmDialog('close');
});
confirmDialog.addEventListener('click', event => {
    if (event.target === confirmDialog) resolveConfirmDialog('close');
});

function openChoiceDialog({
    title,
    message,
    note = '',
    leftLabel,
    rightLabel,
    leftDanger = false,
    rightPrimary = true,
    rightVariant = 'primary',
}) {
    if (confirmResolver) resolveConfirmDialog('close');
    confirmTitleEl.textContent = title;
    confirmMessageEl.textContent = message;
    confirmNoteEl.textContent = note;
    confirmNoteEl.hidden = !note;
    confirmLeftBtn.textContent = leftLabel;
    confirmLeftBtn.classList.toggle('is-danger', Boolean(leftDanger));
    confirmLeftBtn.classList.toggle('is-muted', !leftDanger);
    confirmRightBtn.textContent = rightLabel;
    confirmRightBtn.classList.toggle('is-primary', Boolean(rightPrimary) && rightVariant === 'primary');
    confirmRightBtn.classList.toggle('is-red-primary', Boolean(rightPrimary) && rightVariant === 'red');
    return new Promise(resolve => {
        confirmResolver = resolve;
        if (!confirmDialog.open) confirmDialog.showModal();
        confirmRightBtn.focus();
    });
}

/* ==================== 元素引用 ==================== */
const stNotice = settingsDialog.querySelector('[data-st-notice]');
const stOpenBoardBtn = settingsDialog.querySelector('[data-st-open-board]');
const stSetupSelect = settingsDialog.querySelector('[data-st-setup-preset]');
const stBattleSelect = settingsDialog.querySelector('[data-st-battle-preset]');
const stDecisionModeSelect = settingsDialog.querySelector('[data-st-decision-mode]');
const stDecisionPresetSelect = settingsDialog.querySelector('[data-st-decision-preset]');
const stAssistantPresetSelect = settingsDialog.querySelector('[data-st-assistant-preset]');
const stPresetList = settingsDialog.querySelector('[data-st-preset-list]');
const edName = settingsDialog.querySelector('[data-ed-name]');
const edProvider = settingsDialog.querySelector('[data-ed-provider]');
const edUrl = settingsDialog.querySelector('[data-ed-url]');
const edKey = settingsDialog.querySelector('[data-ed-key]');
const edToggleKey = settingsDialog.querySelector('[data-ed-toggle-key]');
const edModel = settingsDialog.querySelector('[data-ed-model]');
const edFetchModels = settingsDialog.querySelector('[data-ed-fetch-models]');
const edModelPicker = settingsDialog.querySelector('[data-ed-model-picker]');
const edModelSearch = settingsDialog.querySelector('[data-ed-model-search]');
const edModelList = settingsDialog.querySelector('[data-ed-model-list]');
const edThinking = settingsDialog.querySelector('[data-ed-thinking]');
const edTestBtn = settingsDialog.querySelector('[data-ed-test]');
const edDuplicateBtn = settingsDialog.querySelector('[data-ed-duplicate]');
const edDeleteBtn = settingsDialog.querySelector('[data-ed-delete]');
const edStatus = settingsDialog.querySelector('[data-ed-status]');
const stActiveBattleBox = settingsDialog.querySelector('[data-st-active-battle]');
const stManualInput = settingsDialog.querySelector('[data-st-manual-input]');
const prSummary = settingsDialog.querySelector('[data-pr-summary]');
const prSelect = settingsDialog.querySelector('[data-pr-select]');
const prAddBtn = settingsDialog.querySelector('[data-pr-add]');
const prDuplicateBtn = settingsDialog.querySelector('[data-pr-duplicate]');
const prImportBtn = settingsDialog.querySelector('[data-pr-import]');
const prExportBtn = settingsDialog.querySelector('[data-pr-export]');
const prResetBtn = settingsDialog.querySelector('[data-pr-reset]');
const prDeleteBtn = settingsDialog.querySelector('[data-pr-delete]');
const prImportFile = settingsDialog.querySelector('[data-pr-import-file]');
const prNameInput = settingsDialog.querySelector('[data-pr-name]');
const prAuthorInput = settingsDialog.querySelector('[data-pr-author]');
const prDescInput = settingsDialog.querySelector('[data-pr-desc]');
const prPreviewBtn = settingsDialog.querySelector('[data-pr-preview]');
const prGroupsEl = settingsDialog.querySelector('[data-pr-groups]');
const prCountBattle = settingsDialog.querySelector('[data-pr-count-battle]');
const prCountSetup = settingsDialog.querySelector('[data-pr-count-setup]');
const prCountDecision = settingsDialog.querySelector('[data-pr-count-decision]');
const prCountAssistant = settingsDialog.querySelector('[data-pr-count-assistant]');
const prPreviewTitle = promptPreviewDialog.querySelector('[data-pr-preview-title]');
const prPreviewChars = promptPreviewDialog.querySelector('[data-pr-preview-chars]');
const prPreviewCopyBtn = promptPreviewDialog.querySelector('[data-pr-preview-copy]');
const prPreviewCode = promptPreviewDialog.querySelector('[data-pr-preview-code]');

edProvider.innerHTML = PROVIDERS.map(p => `<option value="${p.id}">${p.label}</option>`).join('');
edThinking.innerHTML = THINKING_LEVELS.map(t => `<option value="${t.id}">${t.label}</option>`).join('');

const preparing = battleDialog.querySelector('[data-preparing]');
const preparingHint = battleDialog.querySelector('[data-preparing-hint]');
const preparingError = battleDialog.querySelector('[data-preparing-error]');
const cancelSetupBtn = battleDialog.querySelector('[data-cancel-setup]');
const retrySetupBtn = battleDialog.querySelector('[data-retry-setup]');
const setupOpenSettingsBtn = battleDialog.querySelector('[data-setup-open-settings]');
const board = battleDialog.querySelector('[data-board]');
const resetButton = battleDialog.querySelector('[data-reset]');
const decisionAiButton = battleDialog.querySelector('[data-decision-ai]');
const sendButton = battleDialog.querySelector('[data-send]');
const windowModeButton = battleDialog.querySelector('[data-window-mode]');
const status = battleDialog.querySelector('[data-status]');
const fsHud = battleDialog.querySelector('[data-fs-hud]');
const fsStatus = battleDialog.querySelector('[data-fs-status]');
const fsSendButton = battleDialog.querySelector('[data-fs-send]');
const fsToggleButton = battleDialog.querySelector('[data-fs-toggle]');
const fsMenu = battleDialog.querySelector('[data-fs-menu]');
const fsWindowButton = battleDialog.querySelector('[data-fs-window]');
const fsSettingsButton = battleDialog.querySelector('[data-fs-settings]');
const fsDecisionAiButton = battleDialog.querySelector('[data-fs-decision-ai]');
const fsDownloadButton = battleDialog.querySelector('[data-fs-download]');
const fsCloseButton = battleDialog.querySelector('[data-fs-close]');
const fsResetButton = battleDialog.querySelector('[data-fs-reset]');
const setupActivityToggle = battleDialog.querySelector('[data-setup-activity-toggle]');
const setupStage = battleDialog.querySelector('[data-setup-stage]');
const setupTime = battleDialog.querySelector('[data-setup-time]');
const setupArrow = battleDialog.querySelector('[data-setup-arrow]');
const setupBody = battleDialog.querySelector('[data-setup-body]');
const setupSteps = battleDialog.querySelector('[data-setup-steps]');
const setupThink = battleDialog.querySelector('[data-setup-think]');

const SETUP_SLOW_HINT_MS = 600_000;
const SETUP_RENDER_THROTTLE_MS = 90;
let fsMenuOpen = false;
let setupActivityOpen = true;
let lastLaunch;
let setupFailed = false;
let activeSetupTracker;

function setFsMenuOpen(open) {
    fsMenuOpen = Boolean(open);
    fsToggleButton.setAttribute('aria-expanded', String(fsMenuOpen));
    fsToggleButton.classList.toggle('open', fsMenuOpen);
    fsMenu.hidden = !fsMenuOpen;
}

function setStatusText(text) {
    status.textContent = text;
    fsStatus.textContent = text;
    fsStatus.hidden = !text;
}

function showSettingsNotice(text, isError = false) {
    stNotice.textContent = text || '';
    stNotice.classList.toggle('is-error', Boolean(isError));
    stNotice.hidden = !text;
}

/* ==================== 3. 魔法棒菜单入口挂载 ==================== */
function mountWandMenuItem() {
    const menu = document.querySelector('#extensionsMenu');
    if (!menu || menu.querySelector('#airpcombat_wand_item')) return;
    const item = document.createElement('div');
    item.id = 'airpcombat_wand_item';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.tabIndex = 0;
    item.innerHTML = '<i class="fa-solid fa-dice-d20 fa-fw"></i><span>AIRPCombat</span>';
    const handleOpen = () => {
        // 自动收起酒馆魔法棒菜单。
        if (menu.style.display && menu.style.display !== 'none') {
            document.querySelector('#extensionsMenuButton')?.click();
        }
        openSettings('api');
    };
    item.addEventListener('click', handleOpen);
    item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleOpen();
        }
    });
    menu.append(item);
}

mountWandMenuItem();
eventSource.on?.(eventTypes.APP_READY, mountWandMenuItem);
const wandObserver = new MutationObserver(mountWandMenuItem);
wandObserver.observe(document.body, { childList: true, subtree: true });
setTimeout(() => wandObserver.disconnect(), 15_000);

/* ==================== 4. 设置面板渲染与交互 ==================== */
function renderModelPicker(preset) {
    const models = fetchedModelsByPreset.get(preset.id) ?? [];
    edModelPicker.hidden = !modelPickerOpen || models.length === 0;
    if (edModelPicker.hidden) return;
    const q = modelSearchQuery.trim().toLowerCase();
    const filtered = q ? models.filter(id => id.toLowerCase().includes(q)) : models;
    if (filtered.length === 0) {
        edModelList.innerHTML = '<div class="airp-st-model-empty">没有匹配的模型</div>';
        return;
    }
    edModelList.replaceChildren(...filtered.slice(0, 150).map(id => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'airp-st-model-item' + (preset.model === id ? ' is-selected' : '');
        btn.textContent = id;
        btn.addEventListener('click', () => {
            preset.model = id;
            edModel.value = id;
            modelPickerOpen = false;
            saveSettings();
            renderSettings();
            refreshAllBattleCards();
        });
        return btn;
    }));
}

function renderSettings() {
    const settings = ensureSettings();
    const current = getPresetById(selectedPresetId) ?? settings.presets[0];
    selectedPresetId = current.id;

    stOpenBoardBtn.hidden = !(battle || job || setupFailed);
    stActiveBattleBox.hidden = !battle;

    for (const btn of settingsDialog.querySelectorAll('[data-st-tab]')) {
        const active = btn.dataset.stTab === settingsTab;
        btn.classList.toggle('airp-st-tab-active', active);
        btn.setAttribute('aria-selected', String(active));
    }
    for (const pane of settingsDialog.querySelectorAll('[data-st-pane]')) {
        pane.hidden = pane.dataset.stPane !== settingsTab;
    }

    const optionHtml = settings.presets.map(p => {
        const readyMark = presetReady(p) ? '' : '（未完整填写）';
        return `<option value="${p.id}">${escapeHtml(p.name)}${readyMark}</option>`;
    }).join('');
    stSetupSelect.innerHTML = optionHtml;
    stBattleSelect.innerHTML = optionHtml;
    stDecisionPresetSelect.innerHTML = `<option value="">复用战斗裁判预设（默认）</option>${optionHtml}`;
    if (stAssistantPresetSelect) {
        stAssistantPresetSelect.innerHTML = `<option value="">复用战斗裁判预设（默认）</option>${optionHtml}`;
    }
    stSetupSelect.value = settings.setupPresetId;
    stBattleSelect.value = settings.battlePresetId;
    stBattleSelect.disabled = false;
    stDecisionModeSelect.value = settings.decisionAiMode;
    stDecisionPresetSelect.value = settings.decisionAiPresetId || '';
    stDecisionPresetSelect.disabled = settings.decisionAiMode === 'off';
    if (stAssistantPresetSelect) {
        stAssistantPresetSelect.value = settings.assistantPresetId || '';
    }

    stPresetList.replaceChildren(...settings.presets.map(p => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'airp-st-preset-item' + (p.id === current.id ? ' is-active' : '');
        const tags = [];
        if (settings.setupPresetId === p.id && settings.battlePresetId === p.id) {
            tags.push('默认');
        } else {
            if (settings.setupPresetId === p.id) tags.push('开局');
            if (settings.battlePresetId === p.id) tags.push('战斗');
        }
        if (settings.decisionAiMode !== 'off' && settings.decisionAiPresetId === p.id) tags.push('决策');
        if (settings.assistantPresetId === p.id) tags.push('助手');
        const tagHtml = tags.length ? `<span class="airp-st-tag">${tags.join('·')}</span>` : '';
        const metaText = `${providerMeta(p.provider).id} · ${p.model || '未填模型'}`;
        btn.innerHTML = `<span class="airp-st-preset-name">${escapeHtml(p.name)}${tagHtml}</span><small>${escapeHtml(metaText)}</small>`;
        btn.addEventListener('click', () => {
            selectedPresetId = p.id;
            modelPickerOpen = false;
            edStatus.textContent = '';
            renderSettings();
        });
        return btn;
    }));

    if (document.activeElement !== edName) edName.value = current.name;
    edProvider.value = current.provider;
    if (document.activeElement !== edUrl) edUrl.value = current.baseUrl;
    edUrl.placeholder = providerMeta(current.provider).defaultUrl;
    edKey.type = showApiKey ? 'text' : 'password';
    if (document.activeElement !== edKey) edKey.value = current.apiKey;
    edToggleKey.innerHTML = showApiKey ? '<i class="fa-solid fa-eye-slash"></i>' : '<i class="fa-solid fa-eye"></i>';
    if (document.activeElement !== edModel) edModel.value = current.model;
    edModel.placeholder = providerMeta(current.provider).placeholderModel;
    edThinking.value = current.thinkingLevel;
    edDeleteBtn.disabled = settings.presets.length <= 1;
    renderModelPicker(current);
    renderPromptSettings();
    renderModSettings();
}

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

function openSettings(tab = 'api', notice = '', isError = false) {
    settingsTab = tab === 'mods' ? 'api' : tab;
    showSettingsNotice(notice, isError);
    edStatus.textContent = '';
    modelPickerOpen = false;
    renderSettings();
    if (!settingsDialog.open) settingsDialog.showModal();
}

for (const btn of settingsDialog.querySelectorAll('[data-st-tab]')) {
    btn.addEventListener('click', () => {
        settingsTab = btn.dataset.stTab;
        renderSettings();
    });
}
settingsDialog.querySelector('[data-st-close]').addEventListener('click', () => settingsDialog.close());
stOpenBoardBtn.addEventListener('click', () => {
    settingsDialog.close();
    openBattleDialog();
});
settingsDialog.querySelector('[data-st-resume-board]').addEventListener('click', () => {
    settingsDialog.close();
    openBattleDialog();
});
settingsDialog.querySelector('[data-st-download-log]').addEventListener('click', () => downloadBattleLog());
settingsDialog.querySelector('[data-st-reset-battle]').addEventListener('click', () => {
    confirmResetBattle();
    renderSettings();
});
settingsDialog.querySelector('[data-st-manual-start]').addEventListener('click', () => {
    const raw = stManualInput.value.trim();
    if (!raw) {
        showSettingsNotice('请先输入或粘贴开战信息', true);
        return;
    }
    const inner = raw.match(battleTag)?.[1]?.trim() ?? raw;
    settingsDialog.close();
    void launchBattle(inner);
});

stSetupSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.setupPresetId = stSetupSelect.value;
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});
stBattleSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.battlePresetId = stBattleSelect.value;
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});
stDecisionModeSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.decisionAiMode = stDecisionModeSelect.value;
    saveSettings();
    renderSettings();
});
stDecisionPresetSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.decisionAiPresetId = stDecisionPresetSelect.value;
    saveSettings();
    renderSettings();
});
stAssistantPresetSelect?.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.assistantPresetId = stAssistantPresetSelect.value;
    saveSettings();
    renderSettings();
});

settingsDialog.querySelector('[data-st-add-preset]').addEventListener('click', () => {
    const settings = ensureSettings();
    const created = createDefaultPreset({
        name: `新预设 ${settings.presets.length + 1}`,
        provider: 'openai-compat',
    });
    settings.presets.push(created);
    selectedPresetId = created.id;
    modelPickerOpen = false;
    edStatus.textContent = '';
    saveSettings();
    renderSettings();
});

edName.addEventListener('input', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    preset.name = edName.value;
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});
edProvider.addEventListener('change', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    const prevDefault = providerMeta(preset.provider).defaultUrl;
    preset.provider = edProvider.value;
    const nextMeta = providerMeta(preset.provider);
    if (!preset.baseUrl.trim() || preset.baseUrl.trim() === prevDefault) {
        preset.baseUrl = nextMeta.defaultUrl;
    }
    fetchedModelsByPreset.delete(preset.id);
    modelPickerOpen = false;
    saveSettings();
    renderSettings();
});
edUrl.addEventListener('input', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    preset.baseUrl = edUrl.value;
    saveSettings();
    refreshAllBattleCards();
});
edKey.addEventListener('input', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    preset.apiKey = edKey.value;
    saveSettings();
    refreshAllBattleCards();
});
edToggleKey.addEventListener('click', () => {
    showApiKey = !showApiKey;
    renderSettings();
});
edModel.addEventListener('input', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    preset.model = edModel.value;
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});
edThinking.addEventListener('change', () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    preset.thinkingLevel = edThinking.value;
    saveSettings();
});
edModelSearch.addEventListener('input', () => {
    modelSearchQuery = edModelSearch.value;
    const preset = getPresetById(selectedPresetId);
    if (preset) renderModelPicker(preset);
});

edFetchModels.addEventListener('click', async () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    edFetchModels.disabled = true;
    edStatus.className = 'airp-st-test-status';
    edStatus.textContent = '正在获取模型列表…';
    try {
        const runtime = await getRuntime();
        const list = await runtime.fetchProviderModels({
            provider: preset.provider,
            baseUrl: preset.baseUrl,
            apiKey: preset.apiKey,
        });
        fetchedModelsByPreset.set(preset.id, list);
        modelSearchQuery = '';
        edModelSearch.value = '';
        modelPickerOpen = true;
        edStatus.className = 'airp-st-test-status is-ok';
        edStatus.textContent = `已获取 ${list.length} 个模型`;
        renderModelPicker(preset);
    } catch (error) {
        edStatus.className = 'airp-st-test-status is-err';
        edStatus.textContent = error instanceof Error ? error.message : '获取失败';
    } finally {
        edFetchModels.disabled = false;
    }
});

edTestBtn.addEventListener('click', async () => {
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    edTestBtn.disabled = true;
    edStatus.className = 'airp-st-test-status';
    edStatus.textContent = '正在测试连接…';
    try {
        const runtime = await getRuntime();
        const result = await runtime.testModelConnection({
            provider: preset.provider,
            baseUrl: preset.baseUrl,
            apiKey: preset.apiKey,
            model: preset.model,
            thinkingLevel: preset.thinkingLevel,
        });
        edStatus.className = 'airp-st-test-status is-ok';
        edStatus.textContent = `连接成功（${result.latencyMs}ms）`;
    } catch (error) {
        edStatus.className = 'airp-st-test-status is-err';
        edStatus.textContent = error instanceof Error ? error.message : '连接失败';
    } finally {
        edTestBtn.disabled = false;
    }
});

edDuplicateBtn.addEventListener('click', () => {
    const settings = ensureSettings();
    const preset = getPresetById(selectedPresetId);
    if (!preset) return;
    const copy = createDefaultPreset({
        ...preset,
        id: makePresetId(),
        name: `${preset.name} 副本`,
    });
    settings.presets.push(copy);
    selectedPresetId = copy.id;
    saveSettings();
    renderSettings();
});

edDeleteBtn.addEventListener('click', () => {
    const settings = ensureSettings();
    if (settings.presets.length <= 1) return;
    const preset = getPresetById(selectedPresetId);
    if (!preset || !window.confirm(`确定删除预设「${preset.name}」吗？`)) return;
    settings.presets = settings.presets.filter(p => p.id !== preset.id);
    fetchedModelsByPreset.delete(preset.id);
    ensureSettings();
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});

/* ==================== 4.5 提示词模块化编辑器与预设管理 ==================== */
function makePromptEntryKey(groupId, entryId) {
    return `${groupId}/${entryId}`;
}

function summarizeTextSnippet(text, maxLength = 68) {
    const collapsed = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!collapsed) return '（空内容，拼装时自动跳过）';
    return collapsed.length > maxLength ? collapsed.slice(0, maxLength) + '…' : collapsed;
}

function countPatchStats(patch, groups) {
    const safe = sanitizePromptPatch(patch);
    let modified = 0;
    if (Array.isArray(groups)) {
        for (const group of groups) {
            const groupOv = safe.groupOverrides[group.id];
            if (groupOv && groupOv.enabled !== undefined && groupOv.enabled !== group.enabled) {
                modified += 1;
            }
            for (const entry of group.content) {
                const entryOv = safe.entryOverrides[makePromptEntryKey(group.id, entry.id)];
                if (!entryOv) continue;
                const enabledChanged = entryOv.enabled !== undefined && entryOv.enabled !== entry.enabled;
                const contentChanged = entryOv.content !== undefined && entryOv.content !== entry.content;
                if (enabledChanged || contentChanged) modified += 1;
            }
        }
    } else {
        modified += Object.keys(safe.groupOverrides).length + Object.keys(safe.entryOverrides).length;
    }
    return { modified, custom: safe.customEntries.length };
}

function formatStatsBadge(stats) {
    const parts = [];
    if (stats.modified > 0) parts.push(`${stats.modified}改`);
    if (stats.custom > 0) parts.push(`${stats.custom}自定义`);
    return parts.length > 0 ? `(${parts.join('·')})` : '';
}

function updatePromptSummaryUI() {
    const preset = getActivePromptPreset();
    const battleStats = countPatchStats(preset.battle, promptTemplates?.battle?.groups);
    const setupStats = countPatchStats(preset.setup, promptTemplates?.setup?.groups);
    const decisionStats = countPatchStats(preset.decision_ai, promptTemplates?.decision_ai?.groups);
    const assistantStats = countPatchStats(preset.assistant, promptTemplates?.assistant?.groups);
    const totalModified = battleStats.modified + setupStats.modified + decisionStats.modified + assistantStats.modified;
    const totalCustom = battleStats.custom + setupStats.custom + decisionStats.custom + assistantStats.custom;

    prCountBattle.textContent = formatStatsBadge(battleStats);
    prCountSetup.textContent = formatStatsBadge(setupStats);
    if (prCountDecision) prCountDecision.textContent = formatStatsBadge(decisionStats);
    if (prCountAssistant) prCountAssistant.textContent = formatStatsBadge(assistantStats);

    if (totalModified === 0 && totalCustom === 0) {
        prSummary.textContent = '与官方默认一致';
        prSummary.classList.remove('is-modified');
    } else {
        const parts = [];
        if (totalModified > 0) parts.push(`${totalModified} 项改动`);
        if (totalCustom > 0) parts.push(`${totalCustom} 条自定义`);
        prSummary.textContent = `已定制：${parts.join(' · ')}`;
        prSummary.classList.add('is-modified');
    }

    const activeOption = prSelect.querySelector(`option[value="${CSS.escape(preset.id)}"]`);
    if (activeOption) {
        const suffix = totalModified + totalCustom > 0 ? `（${totalModified}改/${totalCustom}自）` : '';
        activeOption.textContent = `${preset.name || '未命名预设'}${suffix}`;
    }
}

function setBuiltinEntryOverride(patch, groupId, defaultEntry, { enabled, content }) {
    const key = makePromptEntryKey(groupId, defaultEntry.id);
    const current = patch.entryOverrides[key] ?? {};
    const nextEnabled = enabled !== undefined ? enabled : current.enabled;
    const nextContent = content !== undefined ? content : current.content;
    const cleaned = {};
    if (nextEnabled !== undefined && nextEnabled !== defaultEntry.enabled) cleaned.enabled = nextEnabled;
    if (nextContent !== undefined && nextContent !== defaultEntry.content) cleaned.content = nextContent;
    if (Object.keys(cleaned).length === 0) {
        delete patch.entryOverrides[key];
    } else {
        patch.entryOverrides[key] = cleaned;
    }
}

function moveCustomEntryInGroup(patch, groupId, customId, direction) {
    const indices = [];
    patch.customEntries.forEach((entry, index) => {
        if (entry.groupId === groupId) indices.push(index);
    });
    const pos = indices.findIndex(index => patch.customEntries[index].id === customId);
    const targetPos = pos + direction;
    if (pos < 0 || targetPos < 0 || targetPos >= indices.length) return false;
    const fromIndex = indices[pos];
    const toIndex = indices[targetPos];
    [patch.customEntries[fromIndex], patch.customEntries[toIndex]] = [
        patch.customEntries[toIndex],
        patch.customEntries[fromIndex],
    ];
    return true;
}

function buildPromptGroupElement(agentRole, group, patch, isOrphanGroup = false) {
    const groupCollapseKey = `${agentRole}:${group.id}`;
    const isCollapsed = collapsedPromptGroups.has(groupCollapseKey);
    const groupEnabled = isOrphanGroup ? true : (patch.groupOverrides[group.id]?.enabled ?? group.enabled);
    const groupCustomEntries = patch.customEntries.filter(entry =>
        isOrphanGroup ? !promptTemplates[agentRole].groups.some(g => g.id === entry.groupId) : entry.groupId === group.id,
    );

    let groupModifiedCount = (!isOrphanGroup && groupEnabled !== group.enabled) ? 1 : 0;
    for (const entry of group.content) {
        const ov = patch.entryOverrides[makePromptEntryKey(group.id, entry.id)];
        if (ov && ((ov.enabled !== undefined && ov.enabled !== entry.enabled) || (ov.content !== undefined && ov.content !== entry.content))) {
            groupModifiedCount += 1;
        }
    }

    const card = document.createElement('div');
    card.className = 'airp-pr-group' + (isCollapsed ? ' is-collapsed' : '') + (!groupEnabled ? ' is-disabled' : '');

    const head = document.createElement('div');
    head.className = 'airp-pr-group-head';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'airp-pr-collapse';
    collapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
    collapseBtn.innerHTML = isCollapsed ? '<i class="fa-solid fa-chevron-right"></i>' : '<i class="fa-solid fa-chevron-down"></i>';
    collapseBtn.addEventListener('click', () => {
        if (collapsedPromptGroups.has(groupCollapseKey)) {
            collapsedPromptGroups.delete(groupCollapseKey);
        } else {
            collapsedPromptGroups.add(groupCollapseKey);
        }
        renderPromptGroups();
    });
    head.append(collapseBtn);

    const titleLabel = document.createElement('label');
    titleLabel.className = 'airp-pr-group-title';
    if (!isOrphanGroup) {
        const groupCheck = document.createElement('input');
        groupCheck.type = 'checkbox';
        groupCheck.checked = groupEnabled;
        groupCheck.addEventListener('change', () => {
            if (groupCheck.checked === group.enabled) {
                delete patch.groupOverrides[group.id];
            } else {
                patch.groupOverrides[group.id] = { enabled: groupCheck.checked };
            }
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
        });
        titleLabel.append(groupCheck);
    }
    const nameSpan = document.createElement('span');
    nameSpan.textContent = group.name;
    const idSpan = document.createElement('span');
    idSpan.className = 'airp-pr-group-id';
    idSpan.textContent = `<${group.id}>`;
    titleLabel.append(nameSpan, idSpan);
    head.append(titleLabel);

    const actions = document.createElement('div');
    actions.className = 'airp-pr-group-actions';
    if (groupModifiedCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'airp-pr-badge';
        badge.textContent = `${groupModifiedCount} 改`;
        actions.append(badge);
    }
    if (groupCustomEntries.length > 0) {
        const badge = document.createElement('span');
        badge.className = 'airp-pr-badge is-custom';
        badge.textContent = `+${groupCustomEntries.length} 自`;
        actions.append(badge);
    }
    if (!isOrphanGroup) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'menu_button';
        addBtn.innerHTML = '<i class="fa-solid fa-plus"></i> 新增条目';
        addBtn.addEventListener('click', () => {
            const newEntry = {
                id: makeCustomPromptEntryId(),
                groupId: group.id,
                name: '新自定义条目',
                enabled: true,
                content: '',
            };
            patch.customEntries.push(newEntry);
            collapsedPromptGroups.delete(groupCollapseKey);
            expandedPromptEntries.add(`${agentRole}:custom:${newEntry.id}`);
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
            const createdNameInput = prGroupsEl.querySelector(`[data-custom-name-id="${CSS.escape(newEntry.id)}"]`);
            createdNameInput?.focus();
            createdNameInput?.select();
        });
        actions.append(addBtn);
    }
    head.append(actions);
    card.append(head);

    if (isCollapsed) return card;

    const entriesWrap = document.createElement('div');
    entriesWrap.className = 'airp-pr-entries';

    // 1. 内置条目
    for (const defaultEntry of group.content) {
        const entryKey = makePromptEntryKey(group.id, defaultEntry.id);
        const expandKey = `${agentRole}:builtin:${entryKey}`;
        const ov = patch.entryOverrides[entryKey];
        const enabled = ov?.enabled ?? defaultEntry.enabled;
        const content = ov?.content ?? defaultEntry.content;
        const isModified = (enabled !== defaultEntry.enabled) || (content !== defaultEntry.content);
        const isExpanded = expandedPromptEntries.has(expandKey);

        const item = document.createElement('div');
        item.className = 'airp-pr-entry' + (!enabled ? ' is-disabled' : '');

        const row = document.createElement('div');
        row.className = 'airp-pr-entry-row';

        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = enabled;
        check.addEventListener('change', () => {
            setBuiltinEntryOverride(patch, group.id, defaultEntry, { enabled: check.checked });
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
        });

        const main = document.createElement('div');
        main.className = 'airp-pr-entry-main';
        const titleLine = document.createElement('div');
        titleLine.className = 'airp-pr-entry-title-line';
        const nameEl = document.createElement('span');
        nameEl.className = 'airp-pr-entry-name';
        nameEl.textContent = defaultEntry.name;
        const modBadge = document.createElement('span');
        modBadge.className = 'airp-pr-badge';
        modBadge.textContent = '已修改';
        modBadge.hidden = !isModified;
        titleLine.append(nameEl, modBadge);

        const snippetEl = document.createElement('div');
        snippetEl.className = 'airp-pr-entry-snippet';
        snippetEl.textContent = summarizeTextSnippet(content);
        main.append(titleLine, snippetEl);

        const btns = document.createElement('div');
        btns.className = 'airp-pr-entry-btns';

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'menu_button';
        resetBtn.textContent = '恢复默认';
        resetBtn.hidden = !isModified;
        resetBtn.addEventListener('click', () => {
            delete patch.entryOverrides[entryKey];
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
        });

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'menu_button';
        editBtn.textContent = isExpanded ? '收起' : '编辑';
        editBtn.addEventListener('click', () => {
            if (expandedPromptEntries.has(expandKey)) {
                expandedPromptEntries.delete(expandKey);
            } else {
                expandedPromptEntries.add(expandKey);
            }
            renderPromptGroups();
        });

        btns.append(resetBtn, editBtn);
        row.append(check, main, btns);
        item.append(row);

        if (isExpanded) {
            const editor = document.createElement('div');
            editor.className = 'airp-pr-editor';
            const textarea = document.createElement('textarea');
            textarea.className = 'text_pole airp-pr-textarea';
            textarea.rows = Math.min(14, Math.max(4, content.split('\n').length + 1));
            textarea.value = content;
            const foot = document.createElement('div');
            foot.className = 'airp-pr-editor-foot';
            const charSpan = document.createElement('span');
            charSpan.textContent = `${content.length} 字 · 条目 ID：${defaultEntry.id}`;
            foot.append(charSpan);

            textarea.addEventListener('input', () => {
                const nextText = textarea.value;
                setBuiltinEntryOverride(patch, group.id, defaultEntry, { content: nextText });
                const latestOv = patch.entryOverrides[entryKey];
                const latestMod = Boolean(latestOv && (
                    (latestOv.enabled !== undefined && latestOv.enabled !== defaultEntry.enabled)
                    || (latestOv.content !== undefined && latestOv.content !== defaultEntry.content)
                ));
                modBadge.hidden = !latestMod;
                resetBtn.hidden = !latestMod;
                snippetEl.textContent = summarizeTextSnippet(nextText);
                charSpan.textContent = `${nextText.length} 字 · 条目 ID：${defaultEntry.id}`;
                saveSettings();
                updatePromptSummaryUI();
            });

            editor.append(textarea, foot);
            item.append(editor);
        }

        entriesWrap.append(item);
    }

    // 2. 该分组下的自定义条目
    groupCustomEntries.forEach((customEntry, indexInGroup) => {
        const expandKey = `${agentRole}:custom:${customEntry.id}`;
        const isExpanded = expandedPromptEntries.has(expandKey);

        const item = document.createElement('div');
        item.className = 'airp-pr-entry' + (!customEntry.enabled ? ' is-disabled' : '');

        const row = document.createElement('div');
        row.className = 'airp-pr-entry-row';

        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = customEntry.enabled;
        check.addEventListener('change', () => {
            customEntry.enabled = check.checked;
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
        });

        const main = document.createElement('div');
        main.className = 'airp-pr-entry-main';
        const titleLine = document.createElement('div');
        titleLine.className = 'airp-pr-entry-title-line';
        const nameEl = document.createElement('span');
        nameEl.className = 'airp-pr-entry-name';
        nameEl.textContent = customEntry.name || '未命名自定义条目';
        const customBadge = document.createElement('span');
        customBadge.className = 'airp-pr-badge is-custom';
        customBadge.textContent = '自定义';
        titleLine.append(nameEl, customBadge);

        const snippetEl = document.createElement('div');
        snippetEl.className = 'airp-pr-entry-snippet';
        snippetEl.textContent = summarizeTextSnippet(customEntry.content);
        main.append(titleLine, snippetEl);

        const btns = document.createElement('div');
        btns.className = 'airp-pr-entry-btns';

        if (!isOrphanGroup) {
            const upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.className = 'menu_button';
            upBtn.title = '上移';
            upBtn.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
            upBtn.disabled = indexInGroup === 0;
            upBtn.addEventListener('click', () => {
                if (moveCustomEntryInGroup(patch, group.id, customEntry.id, -1)) {
                    saveSettings();
                    renderPromptGroups();
                }
            });

            const downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.className = 'menu_button';
            downBtn.title = '下移';
            downBtn.innerHTML = '<i class="fa-solid fa-arrow-down"></i>';
            downBtn.disabled = indexInGroup === groupCustomEntries.length - 1;
            downBtn.addEventListener('click', () => {
                if (moveCustomEntryInGroup(patch, group.id, customEntry.id, 1)) {
                    saveSettings();
                    renderPromptGroups();
                }
            });
            btns.append(upBtn, downBtn);
        }

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'menu_button';
        editBtn.textContent = isExpanded ? '收起' : '编辑';
        editBtn.addEventListener('click', () => {
            if (expandedPromptEntries.has(expandKey)) {
                expandedPromptEntries.delete(expandKey);
            } else {
                expandedPromptEntries.add(expandKey);
            }
            renderPromptGroups();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'menu_button airp-st-danger';
        delBtn.title = '删除自定义条目';
        delBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
        delBtn.addEventListener('click', () => {
            if (customEntry.content.trim() && !window.confirm(`确定删除自定义条目「${customEntry.name || '未命名'}」吗？`)) return;
            patch.customEntries = patch.customEntries.filter(entry => entry.id !== customEntry.id);
            expandedPromptEntries.delete(expandKey);
            saveSettings();
            updatePromptSummaryUI();
            renderPromptGroups();
        });

        btns.append(editBtn, delBtn);
        row.append(check, main, btns);
        item.append(row);

        if (isExpanded) {
            const editor = document.createElement('div');
            editor.className = 'airp-pr-editor';

            const nameField = document.createElement('input');
            nameField.type = 'text';
            nameField.className = 'text_pole';
            nameField.placeholder = '自定义条目名称（仅用于标识，不直接发送给模型）';
            nameField.value = customEntry.name;
            nameField.dataset.customNameId = customEntry.id;
            nameField.addEventListener('input', () => {
                customEntry.name = nameField.value;
                nameEl.textContent = customEntry.name.trim() || '未命名自定义条目';
                saveSettings();
            });

            const textarea = document.createElement('textarea');
            textarea.className = 'text_pole airp-pr-textarea';
            textarea.rows = Math.min(12, Math.max(4, customEntry.content.split('\n').length + 1));
            textarea.placeholder = '输入要追加到该分组的规则或指导文本…';
            textarea.value = customEntry.content;

            const foot = document.createElement('div');
            foot.className = 'airp-pr-editor-foot';
            const charSpan = document.createElement('span');
            charSpan.textContent = `${customEntry.content.length} 字 · 自定义条目`;
            foot.append(charSpan);

            textarea.addEventListener('input', () => {
                customEntry.content = textarea.value;
                snippetEl.textContent = summarizeTextSnippet(customEntry.content);
                charSpan.textContent = `${customEntry.content.length} 字 · 自定义条目`;
                saveSettings();
            });

            editor.append(nameField, textarea, foot);
            item.append(editor);
        }

        entriesWrap.append(item);
    });

    card.append(entriesWrap);
    return card;
}

function renderPromptGroups() {
    if (!promptTemplates) {
        prGroupsEl.innerHTML = '<div class="airp-st-help">正在加载内置提示词模板…</div>';
        return;
    }
    const preset = getActivePromptPreset();
    const template = promptTemplates[promptAgentTab];
    const patch = preset[promptAgentTab];
    const standardGroups = template.groups.filter(group => group.tier === 'standard');
    const advancedGroups = template.groups.filter(group => group.tier === 'advanced');
    const knownGroupIds = new Set(template.groups.map(group => group.id));
    const orphanCustomEntries = patch.customEntries.filter(entry => !knownGroupIds.has(entry.groupId));

    const nodes = [];
    for (const group of standardGroups) {
        nodes.push(buildPromptGroupElement(promptAgentTab, group, patch));
    }

    if (orphanCustomEntries.length > 0) {
        nodes.push(buildPromptGroupElement(
            promptAgentTab,
            { id: 'custom_rules', name: '附加自定义条目（未匹配内置分组）', enabled: true, content: [] },
            patch,
            true,
        ));
    }

    if (advancedGroups.length > 0) {
        const advStats = countPatchStats(
            {
                groupOverrides: patch.groupOverrides,
                entryOverrides: patch.entryOverrides,
                customEntries: patch.customEntries.filter(entry => advancedGroups.some(g => g.id === entry.groupId)),
            },
            advancedGroups,
        );
        const advBadge = formatStatsBadge(advStats);
        const details = document.createElement('details');
        details.className = 'airp-pr-advanced';
        details.open = advancedPromptSectionOpen;
        details.addEventListener('toggle', () => {
            advancedPromptSectionOpen = details.open;
        });
        const summary = document.createElement('summary');
        summary.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span>高级协议与执行层（涉及工具调用规范，慎改）${escapeHtml(advBadge ? ' ' + advBadge : '')}</span>`;
        const body = document.createElement('div');
        body.className = 'airp-pr-advanced-body';
        for (const group of advancedGroups) {
            body.append(buildPromptGroupElement(promptAgentTab, group, patch));
        }
        details.append(summary, body);
        nodes.push(details);
    }

    const tailHint = document.createElement('div');
    tailHint.className = 'airp-pr-tail-hint';
    tailHint.innerHTML = `<i class="fa-solid fa-lock"></i><span>${escapeHtml(template.dynamicTailHint)}</span>`;
    nodes.push(tailHint);

    prGroupsEl.replaceChildren(...nodes);
}

async function ensurePromptTemplatesLoaded() {
    if (promptTemplates) return promptTemplates;
    if (promptTemplatesLoading) return null;
    promptTemplatesLoading = true;
    prGroupsEl.innerHTML = '<div class="airp-st-help">正在加载内置提示词模板…</div>';
    try {
        const runtime = await getRuntime();
        promptTemplates = runtime.getDefaultPromptTemplates();
        updatePromptSummaryUI();
        if (settingsTab === 'prompts') renderPromptGroups();
        return promptTemplates;
    } catch (error) {
        const message = error instanceof Error ? error.message : '加载提示词模板失败';
        prGroupsEl.innerHTML = `<div class="airp-st-notice is-error">${escapeHtml(message)}</div>`;
        return null;
    } finally {
        promptTemplatesLoading = false;
    }
}

function renderPromptSettings() {
    const settings = ensureSettings();
    const active = getActivePromptPreset();

    prSelect.innerHTML = settings.promptPresets.map(p => {
        const bStats = countPatchStats(p.battle, promptTemplates?.battle?.groups);
        const sStats = countPatchStats(p.setup, promptTemplates?.setup?.groups);
        const dStats = countPatchStats(p.decision_ai, promptTemplates?.decision_ai?.groups);
        const aStats = countPatchStats(p.assistant, promptTemplates?.assistant?.groups);
        const mod = bStats.modified + sStats.modified + dStats.modified + aStats.modified;
        const cus = bStats.custom + sStats.custom + dStats.custom + aStats.custom;
        const suffix = mod + cus > 0 ? `（${mod}改/${cus}自）` : '';
        return `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || '未命名预设')}${suffix}</option>`;
    }).join('');
    prSelect.value = active.id;

    if (document.activeElement !== prNameInput) prNameInput.value = active.name;
    if (document.activeElement !== prAuthorInput) prAuthorInput.value = active.author;
    if (document.activeElement !== prDescInput) prDescInput.value = active.description;
    prDeleteBtn.disabled = settings.promptPresets.length <= 1;

    for (const btn of settingsDialog.querySelectorAll('[data-pr-agent]')) {
        const isCurrent = btn.dataset.prAgent === promptAgentTab;
        btn.classList.toggle('is-active', isCurrent);
        btn.setAttribute('aria-selected', String(isCurrent));
    }

    updatePromptSummaryUI();

    if (settingsTab === 'prompts') {
        if (!promptTemplates) {
            void ensurePromptTemplatesLoaded();
        } else {
            renderPromptGroups();
        }
    }
}

const modSummaryEl = settingsDialog.querySelector('[data-mod-summary]');
const modPluginsEl = settingsDialog.querySelector('[data-mod-plugins]');
const modListEl = settingsDialog.querySelector('[data-mod-list]');
const modNoticeEl = settingsDialog.querySelector('[data-mod-notice]');
const modImportBtn = settingsDialog.querySelector('[data-mod-import-btn]');
const modImportFile = settingsDialog.querySelector('[data-mod-import-file]');
const modPasteBtn = settingsDialog.querySelector('[data-mod-paste-btn]');
const modPasteBox = settingsDialog.querySelector('[data-mod-paste-box]');
const modPasteInput = settingsDialog.querySelector('[data-mod-paste-input]');
const modPasteSubmit = settingsDialog.querySelector('[data-mod-paste-submit]');
const modPasteCancel = settingsDialog.querySelector('[data-mod-paste-cancel]');

function showModNotice(text = '', isError = false) {
    if (!text) {
        modNoticeEl.hidden = true;
        modNoticeEl.textContent = '';
        modNoticeEl.classList.remove('is-error');
        return;
    }
    modNoticeEl.hidden = false;
    modNoticeEl.textContent = text;
    modNoticeEl.classList.toggle('is-error', isError);
}

async function ensureModRuntimeLoaded() {
    if (modRuntimeApi) return modRuntimeApi;
    if (modRuntimeLoading) return null;
    modRuntimeLoading = true;
    modPluginsEl.innerHTML = '<div class="airp-st-help">正在加载插件与 MOD 校验器…</div>';
    try {
        modRuntimeApi = await getRuntime();
        if (settingsTab === 'mods') renderModSettings();
        return modRuntimeApi;
    } catch (error) {
        const message = error instanceof Error ? error.message : '加载插件运行时失败';
        modPluginsEl.innerHTML = `<div class="airp-st-notice is-error">${escapeHtml(message)}</div>`;
        return null;
    } finally {
        modRuntimeLoading = false;
    }
}

function renderModSettings() {
    const settings = ensureSettings();
    if (!modRuntimeApi) {
        modSummaryEl.textContent = `已存 MOD ${settings.mods.length}`;
        if (settingsTab === 'mods') void ensureModRuntimeLoaded();
        return;
    }
    const descriptors = Array.isArray(modRuntimeApi.BUILTIN_PLUGIN_DESCRIPTORS)
        ? modRuntimeApi.BUILTIN_PLUGIN_DESCRIPTORS
        : [];
    const availableIds = descriptors.filter(item => item.available).map(item => item.id);
    const enabledSet = new Set(settings.enabledPluginIds.filter(id => availableIds.includes(id)));
    const preview = modRuntimeApi.resolveModBundle(
        {
            enabledPluginIds: [...enabledSet],
            mods: settings.mods.map(entry => ({ package: entry.package, enabled: true, source: 'imported' })),
        },
        availableIds,
    );
    const loadedCount = settings.mods.filter((entry, index) => entry.enabled !== false && preview.mods[index]?.status === 'loaded').length;
    modSummaryEl.textContent = `启用插件 ${enabledSet.size} · 生效 MOD ${loadedCount}/${settings.mods.length}`;

    if (!descriptors.length) {
        modPluginsEl.innerHTML = '<div class="airp-st-help">暂无内置插件。</div>';
    } else {
        modPluginsEl.replaceChildren(...descriptors.map(plugin => {
            const row = document.createElement('label');
            row.className = 'airp-mod-row' + (plugin.available ? '' : ' is-disabled');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = enabledSet.has(plugin.id);
            checkbox.disabled = !plugin.available;
            checkbox.addEventListener('change', () => {
                const next = new Set(ensureSettings().enabledPluginIds);
                if (checkbox.checked) next.add(plugin.id);
                else next.delete(plugin.id);
                ensureSettings().enabledPluginIds = [...next];
                saveSettings();
                renderModSettings();
            });
            const info = document.createElement('div');
            info.className = 'airp-mod-info';
            const head = document.createElement('div');
            head.className = 'airp-mod-head';
            head.innerHTML = `<strong>${escapeHtml(plugin.name)}</strong><span class="airp-mod-tag">${escapeHtml(plugin.id)}</span>`
                + (plugin.available ? '' : '<span class="airp-mod-tag is-warn">暂未开放</span>');
            const desc = document.createElement('div');
            desc.className = 'airp-mod-meta';
            desc.textContent = plugin.description;
            info.append(head, desc);
            row.append(checkbox, info);
            return row;
        }));
    }

    if (!settings.mods.length) {
        modListEl.innerHTML = '<div class="airp-st-help">尚未导入任何 L2 MOD 包。导入后可在此开关或调整覆盖顺序。</div>';
        return;
    }
    modListEl.replaceChildren(...settings.mods.map((entry, index) => {
        const summary = preview.mods[index] ?? { id: entry.id, name: entry.id, version: '', status: 'invalid', reason: '无法解析' };
        const enabled = entry.enabled !== false;
        const effectiveStatus = summary.status === 'invalid' ? 'invalid' : (enabled ? summary.status : 'skipped');
        const effectiveReason = summary.status === 'invalid' ? summary.reason : (enabled ? summary.reason : '已停用');

        const row = document.createElement('div');
        row.className = 'airp-mod-row' + (enabled ? '' : ' is-disabled');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = enabled;
        checkbox.disabled = summary.status === 'invalid';
        checkbox.addEventListener('change', () => {
            entry.enabled = checkbox.checked;
            saveSettings();
            renderModSettings();
        });

        const info = document.createElement('div');
        info.className = 'airp-mod-info';
        const head = document.createElement('div');
        head.className = 'airp-mod-head';
        const statusCls = effectiveStatus === 'loaded' ? 'is-ok' : effectiveStatus === 'invalid' ? 'is-err' : 'is-warn';
        const statusText = effectiveStatus === 'loaded' ? '已加载' : effectiveStatus === 'invalid' ? '格式无效' : '已跳过';
        head.innerHTML = `<strong>${escapeHtml(summary.name || entry.id)}</strong>`
            + (summary.version ? `<span class="airp-mod-tag">v${escapeHtml(summary.version)}</span>` : '')
            + `<span class="airp-mod-tag ${statusCls}">${statusText}</span>`;
        const meta = document.createElement('div');
        meta.className = 'airp-mod-meta';
        meta.textContent = effectiveReason ? `${entry.id} · ${effectiveReason}` : entry.id;
        info.append(head, meta);

        const actions = document.createElement('div');
        actions.className = 'airp-mod-actions';
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'menu_button';
        upBtn.title = '上移';
        upBtn.textContent = '↑';
        upBtn.disabled = index === 0;
        upBtn.addEventListener('click', () => {
            const list = ensureSettings().mods;
            [list[index - 1], list[index]] = [list[index], list[index - 1]];
            saveSettings();
            renderModSettings();
        });
        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'menu_button';
        downBtn.title = '下移';
        downBtn.textContent = '↓';
        downBtn.disabled = index === settings.mods.length - 1;
        downBtn.addEventListener('click', () => {
            const list = ensureSettings().mods;
            [list[index], list[index + 1]] = [list[index + 1], list[index]];
            saveSettings();
            renderModSettings();
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'menu_button airp-st-danger';
        delBtn.title = '删除 MOD';
        delBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
        delBtn.addEventListener('click', () => {
            ensureSettings().mods.splice(index, 1);
            saveSettings();
            showModNotice(`已删除 MOD：${entry.id}`);
            renderModSettings();
        });
        actions.append(upBtn, downBtn, delBtn);
        row.append(checkbox, info, actions);
        return row;
    }));
}

async function importModPackageText(rawText) {
    showModNotice('');
    const runtime = await ensureModRuntimeLoaded();
    if (!runtime) return false;
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        showModNotice('JSON 解析失败，请检查括号与引号格式。', true);
        return false;
    }
    const check = runtime.validateModPackage(parsed);
    if (!check.ok) {
        showModNotice(check.error || 'MOD 格式校验未通过', true);
        return false;
    }
    const settings = ensureSettings();
    const id = check.value.manifest.id;
    if (settings.mods.some(item => item.id === id)) {
        showModNotice(`MOD ID 已存在：${id}，请先删除旧项后再导入。`, true);
        return false;
    }
    settings.mods.push({ id, enabled: true, source: 'imported', package: check.value });
    saveSettings();
    renderModSettings();
    showModNotice(`已导入 MOD：${check.value.manifest.name}（${id}）`);
    return true;
}

modImportBtn.addEventListener('click', () => modImportFile.click());
modImportFile.addEventListener('change', async () => {
    const file = modImportFile.files?.[0];
    modImportFile.value = '';
    if (!file) return;
    await importModPackageText(await file.text());
});
modPasteBtn.addEventListener('click', () => {
    modPasteBox.hidden = !modPasteBox.hidden;
    if (!modPasteBox.hidden) modPasteInput.focus();
});
modPasteCancel.addEventListener('click', () => {
    modPasteBox.hidden = true;
    modPasteInput.value = '';
});
modPasteSubmit.addEventListener('click', async () => {
    if (await importModPackageText(modPasteInput.value)) {
        modPasteBox.hidden = true;
        modPasteInput.value = '';
    }
});

prSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.activePromptPresetId = prSelect.value;
    expandedPromptEntries.clear();
    saveSettings();
    renderPromptSettings();
});

prNameInput.addEventListener('input', () => {
    const preset = getActivePromptPreset();
    preset.name = prNameInput.value;
    saveSettings();
    updatePromptSummaryUI();
});

prAuthorInput.addEventListener('input', () => {
    const preset = getActivePromptPreset();
    preset.author = prAuthorInput.value;
    saveSettings();
});

prDescInput.addEventListener('input', () => {
    const preset = getActivePromptPreset();
    preset.description = prDescInput.value;
    saveSettings();
});

for (const btn of settingsDialog.querySelectorAll('[data-pr-agent]')) {
    btn.addEventListener('click', () => {
        promptAgentTab = btn.dataset.prAgent === 'setup'
            ? 'setup'
            : btn.dataset.prAgent === 'decision_ai'
                ? 'decision_ai'
                : btn.dataset.prAgent === 'assistant'
                    ? 'assistant'
                    : 'battle';
        renderPromptSettings();
    });
}

prAddBtn.addEventListener('click', () => {
    const settings = ensureSettings();
    const created = createDefaultPromptPreset({
        name: `自定义预设 ${settings.promptPresets.length + 1}`,
        author: '',
        description: '',
    });
    settings.promptPresets.push(created);
    settings.activePromptPresetId = created.id;
    expandedPromptEntries.clear();
    saveSettings();
    renderPromptSettings();
    prNameInput.focus();
    prNameInput.select();
});

prDuplicateBtn.addEventListener('click', () => {
    const settings = ensureSettings();
    const active = getActivePromptPreset();
    const cloned = createDefaultPromptPreset({
        id: makePromptPresetId(),
        name: `${active.name || '未命名'} 副本`,
        author: active.author,
        description: active.description,
        setup: structuredClone(active.setup),
        battle: structuredClone(active.battle),
        decision_ai: structuredClone(active.decision_ai),
        assistant: structuredClone(active.assistant),
    });
    settings.promptPresets.push(cloned);
    settings.activePromptPresetId = cloned.id;
    expandedPromptEntries.clear();
    saveSettings();
    renderPromptSettings();
    showSettingsNotice(`已复制提示词预设「${cloned.name}」`);
});

prResetBtn.addEventListener('click', () => {
    const active = getActivePromptPreset();
    if (!window.confirm(`确定清空预设「${active.name || '未命名'}」中的所有改动与自定义条目，恢复为官方默认吗？`)) return;
    active.setup = sanitizePromptPatch(null);
    active.battle = sanitizePromptPatch(null);
    active.decision_ai = sanitizePromptPatch(null);
    active.assistant = sanitizePromptPatch(null);
    expandedPromptEntries.clear();
    saveSettings();
    renderPromptSettings();
    showSettingsNotice(`预设「${active.name || '未命名'}」已恢复为官方默认`);
});

prDeleteBtn.addEventListener('click', () => {
    const settings = ensureSettings();
    if (settings.promptPresets.length <= 1) return;
    const active = getActivePromptPreset();
    if (!window.confirm(`确定删除提示词预设「${active.name || '未命名'}」吗？`)) return;
    settings.promptPresets = settings.promptPresets.filter(p => p.id !== active.id);
    ensureSettings();
    expandedPromptEntries.clear();
    saveSettings();
    renderPromptSettings();
    showSettingsNotice(`已删除提示词预设「${active.name || '未命名'}」`);
});

prExportBtn.addEventListener('click', async () => {
    const active = getActivePromptPreset();
    try {
        const runtime = await getRuntime();
        const compacted = runtime.compactPromptPresetOverrides({
            setup: active.setup,
            battle: active.battle,
            decision_ai: active.decision_ai,
            assistant: active.assistant,
        });
        const payload = {
            format: 'airpcombat-prompt-preset',
            version: 1,
            name: (active.name || '未命名预设').trim(),
            author: (active.author || '').trim(),
            description: (active.description || '').trim(),
            exportedAt: new Date().toISOString(),
            setup: compacted.setup,
            battle: compacted.battle,
            decision_ai: compacted.decision_ai,
            assistant: compacted.assistant,
        };
        const safeFileName = payload.name.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'preset';
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `AIRPCombat-prompt-${safeFileName}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showSettingsNotice(`已导出提示词预设「${payload.name}」（仅含差量改动与自定义条目）`);
    } catch (error) {
        showSettingsNotice(error instanceof Error ? error.message : '导出失败', true);
    }
});

prImportBtn.addEventListener('click', () => {
    prImportFile.value = '';
    prImportFile.click();
});

prImportFile.addEventListener('change', async () => {
    const file = prImportFile.files?.[0];
    if (!file) return;
    try {
        const rawText = await file.text();
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('JSON 根节点必须是对象');
        }
        const looksValid = parsed.format === 'airpcombat-prompt-preset'
            || typeof parsed.setup === 'object'
            || typeof parsed.battle === 'object'
            || typeof parsed.decision_ai === 'object'
            || typeof parsed.assistant === 'object';
        if (!looksValid) {
            throw new Error('不是有效的 AIRPCombat 提示词预设文件');
        }
        const runtime = await getRuntime();
        promptTemplates ??= runtime.getDefaultPromptTemplates();
        const compacted = runtime.compactPromptPresetOverrides({
            setup: parsed.setup,
            battle: parsed.battle,
            decision_ai: parsed.decision_ai,
            assistant: parsed.assistant,
        });
        const settings = ensureSettings();
        const baseName = typeof parsed.name === 'string' && parsed.name.trim()
            ? parsed.name.trim()
            : file.name.replace(/\.json$/i, '');
        const imported = createDefaultPromptPreset({
            id: makePromptPresetId(),
            name: baseName,
            author: typeof parsed.author === 'string' ? parsed.author.trim() : '',
            description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
            setup: compacted.setup,
            battle: compacted.battle,
            decision_ai: compacted.decision_ai,
            assistant: compacted.assistant,
        });
        settings.promptPresets.push(imported);
        settings.activePromptPresetId = imported.id;
        expandedPromptEntries.clear();
        saveSettings();
        renderPromptSettings();
        const bStats = countPatchStats(imported.battle, promptTemplates.battle.groups);
        const sStats = countPatchStats(imported.setup, promptTemplates.setup.groups);
        const dStats = countPatchStats(imported.decision_ai, promptTemplates.decision_ai?.groups);
        const aStats = countPatchStats(imported.assistant, promptTemplates.assistant?.groups);
        showSettingsNotice(
            `已导入并启用「${imported.name}」（共 ${bStats.modified + sStats.modified + dStats.modified + aStats.modified} 项改动、${bStats.custom + sStats.custom + dStats.custom + aStats.custom} 条自定义）`,
        );
    } catch (error) {
        showSettingsNotice('导入失败：' + (error instanceof Error ? error.message : String(error)), true);
    } finally {
        prImportFile.value = '';
    }
});

prPreviewBtn.addEventListener('click', async () => {
    try {
        const runtime = await getRuntime();
        const active = getActivePromptPreset();
        const fullText = runtime.previewSystemPrompt(promptAgentTab, active[promptAgentTab], getPluginRuntimeConfig());
        const roleLabel = promptAgentTab === 'setup'
            ? '开局组装 AI（Setup）'
            : promptAgentTab === 'decision_ai'
                ? '独立决策 AI（NPC 玩家）'
                : promptAgentTab === 'assistant'
                    ? '玩家助手 AI（小熊副官）'
                    : '战斗裁判 AI（Battle）';
        prPreviewTitle.textContent = `${roleLabel} · ${active.name || '未命名预设'}`;
        prPreviewChars.textContent = `约 ${fullText.length} 字`;
        prPreviewCode.textContent = fullText;
        prPreviewCopyBtn.innerHTML = '<i class="fa-solid fa-copy"></i> 复制全文';
        if (!promptPreviewDialog.open) promptPreviewDialog.showModal();
    } catch (error) {
        showSettingsNotice(error instanceof Error ? error.message : '预览生成失败', true);
    }
});

promptPreviewDialog.querySelector('[data-pr-preview-close]').addEventListener('click', () => {
    promptPreviewDialog.close();
});

prPreviewCopyBtn.addEventListener('click', async () => {
    const text = prPreviewCode.textContent || '';
    try {
        await navigator.clipboard.writeText(text);
        prPreviewCopyBtn.innerHTML = '<i class="fa-solid fa-check"></i> 已复制';
        setTimeout(() => {
            prPreviewCopyBtn.innerHTML = '<i class="fa-solid fa-copy"></i> 复制全文';
        }, 1600);
    } catch {
        showSettingsNotice('浏览器未授予剪贴板权限，请手动全选复制', true);
    }
});

/* ==================== 5. 聊天气泡 <battle_setup> 与战报极简折叠卡片渲染 ==================== */
function normalizeMatchText(text) {
    return String(text || '')
        .replace(/<[^>]+>/g, '')
        .replace(/[\s*_`~>•·\-–—「」『』“”"'()（）【】\[\]：:，,。.;；!！?？]+/g, '')
        .toLowerCase();
}

function restoreHiddenNodes(mesTextEl, attrName) {
    if (!mesTextEl) return;
    mesTextEl.querySelectorAll(`[data-${attrName}]`).forEach(el => {
        if (el.dataset.airpWrappedText === 'true') {
            el.replaceWith(document.createTextNode(el.textContent || ''));
        } else {
            el.hidden = false;
            delete el.dataset[attrName.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())];
        }
    });
}

function hideRawBattleSetupBlock(mesTextEl, setupText, rawMes) {
    if (!mesTextEl) return null;
    restoreHiddenNodes(mesTextEl, 'airp-hidden-setup');

    // 情况 1：包裹在代码块 <pre><code>...</code></pre> 中
    for (const pre of mesTextEl.querySelectorAll('pre')) {
        if (battleTag.test(pre.textContent || '')) {
            pre.hidden = true;
            pre.dataset.airpHiddenSetup = 'true';
            return pre;
        }
    }
    // 情况 2：被渲染成自定义标签 <battle_setup>
    const customTag = mesTextEl.querySelector('battle_setup');
    if (customTag) {
        customTag.hidden = true;
        customTag.dataset.airpHiddenSetup = 'true';
        return customTag;
    }

    const contentChildren = [...mesTextEl.children].filter(
        el => !el.hasAttribute('data-airp-battle-card') && !el.hasAttribute('data-airp-record-card'),
    );

    // 情况 3：纯文本中仍保留 <battle_setup> / </battle_setup> 标记
    const openMatch = /<battle_setup>/i;
    const closeMatch = /<\/battle_setup>/i;
    let inside = false;
    let anchor = null;
    for (const child of contentChildren) {
        const text = child.textContent || '';
        if (!inside && openMatch.test(text)) {
            if (closeMatch.test(text)) {
                child.hidden = true;
                child.dataset.airpHiddenSetup = 'true';
                return child;
            }
            inside = true;
            child.hidden = true;
            child.dataset.airpHiddenSetup = 'true';
            anchor = child;
        } else if (inside) {
            child.hidden = true;
            child.dataset.airpHiddenSetup = 'true';
            anchor = child;
            if (closeMatch.test(text)) break;
        }
    }
    if (anchor) return anchor;

    // 情况 4：SillyTavern 的 Markdown/DOMPurify 剥离了未知的 <battle_setup> 标签，仅保留内部段落和列表
    if (!setupText || contentChildren.length === 0) return null;
    const setupLines = setupText.split(/\r?\n/).map(line => normalizeMatchText(line)).filter(Boolean);
    const setupNormalized = normalizeMatchText(setupText);
    if (setupLines.length === 0 || !setupNormalized) return null;

    const firstNeedle = setupLines[0].slice(0, 24);
    const lastNeedle = setupLines.at(-1).slice(-24);
    const tagMatch = typeof rawMes === 'string' ? rawMes.match(battleTag) : null;
    const trailingAfterTag = tagMatch && tagMatch.index !== undefined
        ? rawMes.slice(tagMatch.index + tagMatch[0].length).trim()
        : '';

    const normalizedChildren = contentChildren.map(child => normalizeMatchText(child.textContent || ''));
    let startIdx = -1;
    // 从后往前寻找起点，避免正文中偶发同词误匹配
    for (let index = normalizedChildren.length - 1; index >= 0; index -= 1) {
        if (firstNeedle && normalizedChildren[index].includes(firstNeedle)) {
            startIdx = index;
            break;
        }
    }
    if (startIdx === -1) {
        for (let index = normalizedChildren.length - 1; index >= 0; index -= 1) {
            if (normalizedChildren[index].startsWith('战斗标题')) {
                startIdx = index;
                break;
            }
        }
    }
    if (startIdx === -1) return null;

    let endIdx = trailingAfterTag ? startIdx : contentChildren.length - 1;
    if (trailingAfterTag) {
        let acc = '';
        for (let index = startIdx; index < normalizedChildren.length; index += 1) {
            acc += normalizedChildren[index];
            endIdx = index;
            if (lastNeedle && acc.includes(lastNeedle)) break;
        }
    }

    const combined = normalizedChildren.slice(startIdx, endIdx + 1).join('');
    const hasEndMatch = !lastNeedle || combined.includes(lastNeedle);
    const hasCoverage = combined.length >= Math.min(setupNormalized.length * 0.5, 24);
    if (!hasEndMatch && !hasCoverage) return null;

    for (let index = startIdx; index <= endIdx; index += 1) {
        const child = contentChildren[index];
        child.hidden = true;
        child.dataset.airpHiddenSetup = 'true';
        anchor = child;
    }
    return anchor;
}

function hideRawBattleRecordBlock(mesTextEl) {
    if (!mesTextEl) return;
    restoreHiddenNodes(mesTextEl, 'airp-hidden-record');
    for (const node of [...mesTextEl.childNodes]) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.hasAttribute('data-airp-record-card') || node.hasAttribute('data-airp-battle-card')) continue;
            node.hidden = true;
            node.dataset.airpHiddenRecord = 'true';
        } else if (node.nodeType === Node.TEXT_NODE && node.textContent && node.textContent.trim()) {
            const wrapper = document.createElement('span');
            wrapper.hidden = true;
            wrapper.dataset.airpHiddenRecord = 'true';
            wrapper.dataset.airpWrappedText = 'true';
            wrapper.textContent = node.textContent;
            node.replaceWith(wrapper);
        }
    }
}

function syncBattleRecordCard(messageElement, block, mesText, recordText) {
    const existingRecordCard = block.querySelector('[data-airp-record-card]');
    if (!recordText) {
        existingRecordCard?.remove();
        restoreHiddenNodes(mesText, 'airp-hidden-record');
        return;
    }

    hideRawBattleRecordBlock(mesText);
    if (existingRecordCard && existingRecordCard.dataset.recordRaw === recordText) return;

    existingRecordCard?.remove();
    const { title, summary } = summarizeBattleRecord(recordText);
    const card = document.createElement('details');
    card.className = 'airp-record-card';
    card.dataset.airpRecordCard = '';
    card.dataset.recordRaw = recordText;
    card.innerHTML = `
        <summary class="airp-record-card-summary">
            <span class="airp-record-card-left">
                <i class="fa-solid fa-scroll"></i>
                <strong>战斗已结算 · ${escapeHtml(title)}</strong>
                <span class="airp-record-card-meta">${escapeHtml(summary)}</span>
            </span>
            <span class="airp-record-card-toggle">查看战报</span>
        </summary>
        <div class="airp-record-card-body"></div>
    `;
    card.querySelector('.airp-record-card-body').textContent = recordText;
    if (mesText) {
        mesText.prepend(card);
    } else {
        block.prepend(card);
    }
}

function syncBattleCard(messageElement) {
    const block = messageElement.querySelector('.mes_block');
    const mesText = messageElement.querySelector('.mes_text');
    if (!block) return;
    const messageIndex = Number(messageElement.getAttribute('mesid'));
    const message = context().chat[messageIndex];

    const recordText = readBattleRecord(message);
    syncBattleRecordCard(messageElement, block, mesText, recordText);

    const setupText = readBattleSetup(message);
    const existingCard = block.querySelector('[data-airp-battle-card]');
    if (!setupText) {
        existingCard?.remove();
        restoreHiddenNodes(mesText, 'airp-hidden-setup');
        return;
    }

    const anchor = hideRawBattleSetupBlock(mesText, setupText, message?.mes);
    const summary = summarizeBattleSetup(setupText);
    const presetLabel = activePresetsLabel();

    if (existingCard && existingCard.dataset.setupRaw === setupText) {
        const presetBadge = existingCard.querySelector('[data-card-preset]');
        if (presetBadge) presetBadge.textContent = presetLabel;
        return;
    }

    existingCard?.remove();
    const card = document.createElement('div');
    card.className = 'airp-battle-card';
    card.dataset.airpBattleCard = '';
    card.dataset.setupRaw = setupText;
    card.innerHTML = `
        <div class="airp-battle-card-main">
            <div class="airp-battle-card-info">
                <div class="airp-battle-card-title">
                    <i class="fa-solid fa-dice-d20"></i>
                    <span>遭遇战已就绪</span>
                    <small data-card-preset>${escapeHtml(presetLabel)}</small>
                </div>
                <div class="airp-battle-card-summary">${escapeHtml(summary)}</div>
            </div>
            <button type="button" class="menu_button interactable airp-card-start" data-airp-start-battle>
                <i class="fa-solid fa-play"></i> 开始战斗
            </button>
        </div>
        <details class="airp-battle-card-details">
            <summary>查看 / 微调开战信息</summary>
            <textarea class="text_pole airp-card-textarea" rows="6"></textarea>
        </details>
    `;
    card.querySelector('.airp-card-textarea').value = setupText;
    if (anchor && anchor.parentNode) {
        anchor.insertAdjacentElement('afterend', card);
    } else if (mesText) {
        mesText.append(card);
    } else {
        block.append(card);
    }
}

function refreshAllBattleCards() {
    if (!chatElement) return;
    chatElement.querySelectorAll('.mes[mesid]').forEach(syncBattleCard);
}

if (chatElement) {
    refreshAllBattleCards();
    new MutationObserver(records => {
        for (const { addedNodes } of records) {
            for (const node of addedNodes) {
                if (node instanceof Element && node.matches('.mes[mesid]')) syncBattleCard(node);
            }
        }
    }).observe(chatElement, { childList: true });

    const messageRenderEvents = [
        eventTypes.CHARACTER_MESSAGE_RENDERED,
        eventTypes.USER_MESSAGE_RENDERED,
        eventTypes.MESSAGE_UPDATED,
        eventTypes.MESSAGE_SWIPED,
    ].filter(Boolean);
    for (const type of messageRenderEvents) {
        eventSource.on(type, messageIndex => {
            const messageElement = chatElement.querySelector(`.mes[mesid="${Number(messageIndex)}"]`);
            if (messageElement) syncBattleCard(messageElement);
        });
    }
    if (eventTypes.CHAT_CHANGED) {
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            setTimeout(refreshAllBattleCards, 50);
        });
    }

    chatElement.addEventListener('click', event => {
        const button = event.target.closest('[data-airp-start-battle]');
        if (!button) return;
        const card = button.closest('[data-airp-battle-card]');
        const mes = button.closest('.mes[mesid]');
        const textarea = card?.querySelector('.airp-card-textarea');
        const messageIndex = Number(mes?.getAttribute('mesid'));
        const text = (textarea?.value || readBattleSetup(context().chat[messageIndex]) || '').trim();
        if (!text || !Number.isInteger(messageIndex)) return;
        void launchBattle(text, messageIndex);
    });
}

/* ==================== 6. 战斗运行与结算流 ==================== */
setupActivityToggle.addEventListener('click', () => {
    setupActivityOpen = !setupActivityOpen;
    setupActivityToggle.setAttribute('aria-expanded', String(setupActivityOpen));
    setupBody.hidden = !setupActivityOpen;
    setupArrow.textContent = setupActivityOpen ? '▴' : '▾';
    if (setupActivityOpen) activeSetupTracker?.flush();
});

function openBattleDialog() {
    if (!battle && !job && !setupFailed) return;
    renderBattleDialog();
    if (!battleDialog.open) battleDialog.showModal();
    activeSetupTracker?.flush();
    syncReturnBear();
}

function renderBattleDialog() {
    const isBoardVisible = Boolean(battle && !job);
    const isFullscreen = isBoardVisible && battle.boardMode === 'fullscreen';
    const canSend = battle?.session.view.phase === 'finished' && battle.handoff !== 'done';
    const sendLabel = battle?.handoff === 'posted' ? '重试生成战斗描述' : '确认并生成战斗描述';
    const canDecisionAi = Boolean(
        isBoardVisible
        && battle?.session.view.decisionAiEnabled
        && battle?.session.view.phase !== 'preparing',
    );
    const activeDaiCount = (battle?.session.view.decisionAiUnitIds ?? []).length;

    resetButton.disabled = Boolean(job);
    fsResetButton.disabled = Boolean(job);
    decisionAiButton.hidden = !canDecisionAi;
    decisionAiButton.textContent = activeDaiCount > 0 ? `独立决策 AI (${activeDaiCount})` : '独立决策 AI';
    fsDecisionAiButton.hidden = !canDecisionAi;
    fsDecisionAiButton.textContent = activeDaiCount > 0 ? `♞ 独立决策 AI (${activeDaiCount})` : '♞ 独立决策 AI';
    sendButton.hidden = !canSend;
    sendButton.disabled = Boolean(job);
    sendButton.textContent = sendLabel;
    fsSendButton.hidden = !canSend;
    fsSendButton.disabled = Boolean(job);
    fsSendButton.textContent = battle?.handoff === 'posted' ? '✦ 重试生成描述' : '✦ 生成战斗描述';
    battle?.boardActions?.refreshBattleStatus?.();

    preparing.hidden = isBoardVisible;
    board.hidden = !isBoardVisible;
    fsHud.hidden = !isFullscreen;
    fsStatus.textContent = status.textContent;
    fsStatus.hidden = !status.textContent;
    if (!isFullscreen && fsMenuOpen) setFsMenuOpen(false);
    windowModeButton.hidden = !isBoardVisible;

    if (battle?.frame) {
        battle.frame.hidden = !isBoardVisible;
        try {
            const frameRoot = battle.frame.contentDocument?.documentElement;
            if (frameRoot) frameRoot.dataset.airpFullscreen = isFullscreen ? 'true' : 'false';
        } catch {
            // iframe 尚未就绪时由 board-bridge 初始化读取。
        }
    }

    if (isBoardVisible) {
        battleDialog.dataset.boardMode = battle.boardMode;
        windowModeButton.textContent = battle.boardMode === 'fullscreen' ? '窗口模式' : '全屏棋盘';
    } else {
        delete battleDialog.dataset.boardMode;
    }
}

function clearBattle() {
    activeSetupTracker?.stop();
    activeSetupTracker = undefined;
    setupFailed = false;
    job?.abort();
    job = undefined;
    if (battle) {
        battle.unsubscribe?.();
        battle.controller.abort();
        void battle.session.close();
        battle.frame.remove();
    }
    battle = undefined;
    fsHud.classList.remove('is-wrapped');
    fsHud.style.removeProperty('--airp-fs-top');
    fsHud.style.removeProperty('--airp-fs-right');
    setStatusText('');
    renderBattleDialog();
    syncReturnBear();
}

eventSource.on(eventTypes.CHAT_CHANGED, () => {
    const activeChat = chatKey();
    if (activeChat === owner) return;
    clearBattle();
    lastLaunch = undefined;
    owner = activeChat;
    if (battleDialog.open) battleDialog.close();
    syncReturnBear();
});

function mountBattle(runtime, match, controller) {
    const frame = document.createElement('iframe');
    frame.className = 'airp-frame';
    frame.title = 'AIRPCombat 棋盘';
    const bufferedEvents = [];
    let frameListener;
    let prevPhase = match.session.view?.phase;
    let prevBusy = Boolean(match.session.view?.busy);
    const unsubscribe = match.session.subscribe?.(event => {
        if (frameListener) {
            frameListener(event);
        } else {
            bufferedEvents.push(event);
            if (bufferedEvents.length > 200) bufferedEvents.shift();
        }
        if (event?.type === 'battle_sync' && battle?.frame === frame) {
            const nextPhase = match.session.view?.phase;
            const nextBusy = Boolean(match.session.view?.busy);
            renderBattleDialog();
            if (!battleDialog.open && battle?.handoff !== 'done') {
                if (prevPhase !== 'finished' && nextPhase === 'finished') {
                    syncReturnBear({ announce: 'finished' });
                } else if (prevBusy && !nextBusy && nextPhase === 'acting') {
                    syncReturnBear({ announce: 'your_turn' });
                } else {
                    syncReturnBear();
                }
            }
            prevPhase = nextPhase;
            prevBusy = nextBusy;
        }
    });
    frame.airpBattle = {
        openSetup: () => openSettings('tools'),
        isFullscreen: () => battle?.frame === frame && battle.boardMode === 'fullscreen',
        closeMenu: () => setFsMenuOpen(false),
        registerBoardActions(actions) {
            if (battle?.frame === frame) battle.boardActions = actions;
        },
        downloadLog: () => {
            if (battle?.frame === frame) downloadBattleLog();
        },
        sendResult: () => {
            if (battle?.frame === frame) sendButton.click();
        },
        getHandoffState: () => (battle?.frame === frame
            ? {
                handoff: battle.handoff,
                canSend: battle.session.view.phase === 'finished' && battle.handoff !== 'done',
                busy: Boolean(job),
            }
            : null),
        setToolbarOffset() {
            // 右上角菜单按钮已固定留在右上角，不再随棋盘工具条偏移。
        },
        subscribe(listener) {
            frameListener = listener;
            while (bufferedEvents.length > 0) listener(bufferedEvents.shift());
            return () => {
                if (frameListener === listener) frameListener = undefined;
            };
        },
        async request(path, options) {
            const response = await runtime.boardRequest(match.session, path, options);
            if (battle?.frame === frame) renderBattleDialog();
            return response;
        },
    };
    frame.src = asset('board.html').href;
    battle = { ...match, frame, controller, unsubscribe, handoff: 'new', boardMode: 'fullscreen' };
    board.append(frame);
    renderBattleDialog();
}

function formatSetupElapsed(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return `${minutes}m ${seconds}s`;
}

function createSetupActivityTracker() {
    const startedAt = performance.now();
    const steps = new Map();
    let thinking = '';
    let stageText = '开局 Agent 正在组装战斗…';
    let renderedStageText = stageText;
    let dirtyThinking = false;
    let dirtySteps = false;
    let slowHintShown = false;
    let stopped = false;
    let renderTimer = null;
    let renderFrame = null;
    let lastFlushAt = 0;

    setupStage.textContent = stageText;
    setupTime.textContent = '0s';
    setupSteps.replaceChildren();
    setupThink.textContent = '';
    preparingHint.hidden = true;
    preparingHint.textContent = '';
    preparingError.hidden = true;
    preparingError.textContent = '';
    retrySetupBtn.hidden = true;
    setupOpenSettingsBtn.hidden = true;
    cancelSetupBtn.textContent = '中止开战';
    cancelSetupBtn.classList.add('airp-st-danger');

    const updateSlowHint = elapsedMs => {
        if (slowHintShown || elapsedMs < SETUP_SLOW_HINT_MS) return;
        slowHintShown = true;
        preparingHint.textContent = '已等待超过 10 分钟，慢模型仍在推理中，请继续耐心等待；若确认无响应，可点击「中止开战」后重试。';
        preparingHint.hidden = false;
    };

    const flush = () => {
        if (renderTimer !== null) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        if (renderFrame !== null) {
            cancelAnimationFrame(renderFrame);
            renderFrame = null;
        }
        const elapsedMs = performance.now() - startedAt;
        updateSlowHint(elapsedMs);
        if (!battleDialog.open) return;
        lastFlushAt = performance.now();
        setupTime.textContent = formatSetupElapsed(elapsedMs);
        if (stageText !== renderedStageText) {
            setupStage.textContent = stageText;
            renderedStageText = stageText;
        }
        if (dirtySteps) {
            dirtySteps = false;
            setupSteps.replaceChildren(...[...steps.values()].map(step => {
                const el = document.createElement('span');
                el.className = 'airp-setup-step' + (step.state ? ' ' + step.state : '');
                el.textContent = (step.state === 'done' ? '✓ ' : step.state === 'err' ? '✕ ' : '⟳ ') + step.label;
                return el;
            }));
        }
        if (dirtyThinking && setupActivityOpen) {
            dirtyThinking = false;
            setupThink.textContent = thinking.slice(-1600);
            setupBody.scrollTop = setupBody.scrollHeight;
        }
    };

    const scheduleFlush = () => {
        if (stopped || !battleDialog.open) return;
        if (renderFrame !== null || renderTimer !== null) return;
        const waitMs = Math.max(0, SETUP_RENDER_THROTTLE_MS - (performance.now() - lastFlushAt));
        const runFrame = () => {
            renderTimer = null;
            if (stopped || !battleDialog.open) return;
            renderFrame = requestAnimationFrame(() => {
                renderFrame = null;
                flush();
            });
        };
        if (waitMs === 0) {
            runFrame();
        } else {
            renderTimer = setTimeout(runFrame, waitMs);
        }
    };

    const timer = setInterval(() => {
        const elapsedMs = performance.now() - startedAt;
        updateSlowHint(elapsedMs);
        if (battleDialog.open) {
            setupTime.textContent = formatSetupElapsed(elapsedMs);
        }
    }, 500);

    return {
        onActivity(event) {
            if (stopped) return;
            if (event.type === 'thinking_delta') {
                thinking += event.delta;
                if (thinking.length > 4800) thinking = thinking.slice(-2400);
                stageText = 'AI 正在构思战场与数值…';
                dirtyThinking = true;
                scheduleFlush();
            } else if (event.type === 'tool_plan' || event.type === 'tool_start') {
                steps.set(event.toolCallId, { label: event.label, state: '' });
                stageText = event.label;
                dirtySteps = true;
                scheduleFlush();
            } else if (event.type === 'tool_end') {
                steps.set(event.toolCallId, { label: event.label, state: event.isError ? 'err' : 'done' });
                dirtySteps = true;
                scheduleFlush();
            }
        },
        flush,
        stop() {
            if (stopped) return;
            stopped = true;
            clearInterval(timer);
            if (renderTimer !== null) {
                clearTimeout(renderTimer);
                renderTimer = null;
            }
            if (renderFrame !== null) {
                cancelAnimationFrame(renderFrame);
                renderFrame = null;
            }
            flush();
        },
    };
}

function readSetupMessageVariables(scope) {
    try {
        const state = window.Mvu?.getMvuData(scope) ?? window.TavernHelper?.getVariables(scope);
        if (state?.stat_data) return state;
    } catch {
        // 酒馆助手未就绪时使用当前选中回复保存的变量。
    }
    const message = context().chat[scope.message_id];
    return message?.variables?.[message.swipe_id ?? 0];
}

function readSetupChatVariables() {
    try {
        const variables = window.TavernHelper?.getVariables({ type: 'chat' });
        if (variables) return variables;
    } catch {
        // 酒馆助手不可用时读取酒馆保存的聊天变量。
    }
    return context().chatMetadata?.variables;
}

async function launchBattle(setupDescription, messageId) {
    if (battle && job) return;
    const currentChat = chatKey();
    if (!currentChat) {
        openSettings('tools', '请先打开一个酒馆聊天再开始战斗', true);
        return;
    }
    const { setupPreset, battlePreset, decisionAiPreset, assistantPreset, assistantPresetId, decisionAiMode } = getAgentPresets();
    if (!presetReady(setupPreset) || !presetReady(battlePreset)
        || (decisionAiMode !== 'off' && !presetReady(decisionAiPreset))
        || (assistantPresetId && !presetReady(assistantPreset))) {
        openSettings('api', '请先完成 API 预设配置（填写 API 地址、模型名称与 API 密钥）后再开战', true);
        return;
    }
    if (chatKey() !== owner) {
        clearBattle();
        owner = currentChat;
    }
    const hasRunningSetup = Boolean(!battle && job);
    const hasOngoingBattle = Boolean(battle && battle.handoff !== 'done');
    if (hasRunningSetup || hasOngoingBattle) {
        const choice = await openChoiceDialog(hasRunningSetup
            ? {
                title: '已有战斗正在准备中',
                message: '已经存在一场战斗了，要返回该场战斗吗？',
                note: '当前开局 AI 仍在组装战场；选择「重新开始新战斗」将中止当前开局进度。',
                leftLabel: '重新开始新战斗',
                rightLabel: '返回战斗',
                leftDanger: false,
                rightPrimary: true,
                rightVariant: 'red',
            }
            : {
                title: '已有进行中的战斗',
                message: '已经存在一场战斗了，要返回该场战斗吗？',
                note: '选择「重新开始新战斗」会清除当前未结算的战斗记录。',
                leftLabel: '重新开始新战斗',
                rightLabel: '返回战斗',
                leftDanger: false,
                rightPrimary: true,
                rightVariant: 'red',
            });
        if (choice === 'right') {
            openBattleDialog();
            return;
        }
        if (choice !== 'left') return;
        if (chatKey() !== currentChat) return;
    }
    clearBattle();
    const setupFloor = messageId ?? context().chat.length - 1;
    lastLaunch = { description: setupDescription, messageId: setupFloor };
    const controller = new AbortController();
    job = controller;
    setStatusText('开局 Agent 正在组装战斗…');
    const tracker = createSetupActivityTracker();
    activeSetupTracker = tracker;
    renderBattleDialog();
    if (!battleDialog.open) battleDialog.showModal();
    syncReturnBear();

    try {
        const runtime = await getRuntime();
        controller.signal.throwIfAborted();
        const prepared = await runtime.prepareDestinyBattle(setupDescription, setupFloor, {
            readMessageVariables: readSetupMessageVariables,
            readChatVariables: readSetupChatVariables,
            userName: context().name1,
        }, controller.signal);
        const activePromptPreset = getActivePromptPreset();
        const effectiveSetupPatch = prepared?.participants && activePromptPreset.setup?.groupOverrides?.destiny_adapter === undefined
            ? {
                ...activePromptPreset.setup,
                groupOverrides: {
                    ...activePromptPreset.setup?.groupOverrides,
                    destiny_adapter: { enabled: true },
                },
            }
            : activePromptPreset.setup;
        const effectiveBattlePatch = prepared?.participants && activePromptPreset.battle?.groupOverrides?.destiny_combat_compat === undefined
            ? {
                ...activePromptPreset.battle,
                groupOverrides: {
                    ...activePromptPreset.battle?.groupOverrides,
                    destiny_combat_compat: { enabled: true },
                },
            }
            : activePromptPreset.battle;
        const match = await runtime.createBattle(
            prepared?.description ?? setupDescription,
            {
                setup: {
                    provider: setupPreset.provider,
                    baseUrl: setupPreset.baseUrl,
                    apiKey: setupPreset.apiKey,
                    model: setupPreset.model,
                    thinkingLevel: setupPreset.thinkingLevel,
                },
                battle: {
                    provider: battlePreset.provider,
                    baseUrl: battlePreset.baseUrl,
                    apiKey: battlePreset.apiKey,
                    model: battlePreset.model,
                    thinkingLevel: battlePreset.thinkingLevel,
                },
                ...(decisionAiMode !== 'off' ? {
                    decisionAi: {
                        provider: decisionAiPreset.provider,
                        baseUrl: decisionAiPreset.baseUrl,
                        apiKey: decisionAiPreset.apiKey,
                        model: decisionAiPreset.model,
                        thinkingLevel: decisionAiPreset.thinkingLevel,
                    },
                } : {}),
                ...(assistantPresetId ? {
                    assistant: {
                        provider: assistantPreset.provider,
                        baseUrl: assistantPreset.baseUrl,
                        apiKey: assistantPreset.apiKey,
                        model: assistantPreset.model,
                        thinkingLevel: assistantPreset.thinkingLevel,
                    },
                } : {}),
            },
            controller.signal,
            tracker.onActivity,
            {
                setup: effectiveSetupPatch,
                battle: effectiveBattlePatch,
                decision_ai: activePromptPreset.decision_ai,
                assistant: activePromptPreset.assistant,
            },
            prepared?.participants,
            getPluginRuntimeConfig(),
            { mode: decisionAiMode },
        );
        if (job !== controller || chatKey() !== owner) {
            await match.session.close();
            return;
        }
        tracker.stop();
        if (activeSetupTracker === tracker) activeSetupTracker = undefined;
        job = undefined;
        setupFailed = false;
        setStatusText('正在推进到玩家回合…');
        mountBattle(runtime, match, controller);
        await match.session.start();
        if (battle?.session === match.session) {
            setStatusText('');
            if (!battleDialog.open) {
                const isDone = match.session.view?.phase === 'finished';
                syncReturnBear({ announce: isDone ? 'finished' : 'ready' });
            } else {
                syncReturnBear();
            }
        }
    } catch (error) {
        tracker.stop();
        if (activeSetupTracker === tracker) activeSetupTracker = undefined;
        if (job === controller) {
            job = undefined;
            setupFailed = true;
            const message = error instanceof Error ? error.message : '开战失败';
            setStatusText('开战失败');
            preparingHint.hidden = true;
            preparingError.textContent = message;
            preparingError.hidden = false;
            retrySetupBtn.hidden = false;
            setupOpenSettingsBtn.hidden = false;
            cancelSetupBtn.textContent = '关闭';
            cancelSetupBtn.classList.remove('airp-st-danger');
            renderBattleDialog();
            syncReturnBear({ announce: !battleDialog.open ? 'failed' : undefined });
        }
    }
}

function narrationInput(record) {
    if (typeof record === 'string') {
        const text = record.replaceAll('{{', '｛｛').trim();
        return text.startsWith(recordHeader) ? text : `${recordHeader}\n\n${text}`;
    }
    return [
        recordHeader,
        '请沿用当前聊天的角色和文风，把下列战斗经过写成剧情并接回后续发展。以记录中的经过和最终状态为准。',
        JSON.stringify(record, null, 2).replaceAll('{{', '｛｛'),
    ].join('\n\n');
}

sendButton.addEventListener('click', async () => {
    const match = battle;
    if (job || !match || match.session.view.phase !== 'finished' || match.handoff === 'done' || chatKey() !== owner) return;
    const generating = await isHostGenerating();
    if (job || battle !== match || match.session.view.phase !== 'finished' || match.handoff === 'done' || chatKey() !== owner) return;
    const input = document.querySelector('#send_textarea');
    if (!input) {
        setStatusText('找不到酒馆聊天输入框');
        return;
    }
    if (generating) {
        setStatusText('酒馆正在生成，请等这一轮结束后重试');
        return;
    }
    const chat = context();
    if (chat.onlineStatus === 'no_connection') {
        setStatusText('请先连接酒馆当前聊天的叙事模型');
        return;
    }
    if (match.handoff === 'posted' && chat.chat.at(-1) !== match.postedMessage) {
        setStatusText('聊天已有新消息，请在聊天中继续叙事');
        return;
    }

    const controller = new AbortController();
    job = controller;
    const start = chat.chat.length;
    const message = match.handoff === 'new' ? narrationInput(match.record()) : '';
    renderBattleDialog();
    battleDialog.close();
    try {
        input.value = message;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (match.handoff === 'new') {
            await submitHostTextarea();
        } else {
            await chat.generate?.('normal', { automatic_trigger: true });
        }
    } catch (error) {
        console.warn('AIRPCombat 酒馆叙事生成失败', error);
    } finally {
        if (job !== controller || battle !== match || chatKey() !== owner) return;
        const appended = chat.chat.slice(start);
        const posted = appended.find(entry => entry.is_user && entry.mes?.startsWith(recordHeader));
        if (posted) {
            match.handoff = 'posted';
            match.postedMessage = posted;
            void match.session.close();
        }
        if (match.handoff === 'posted' && appended.some(entry => !entry.is_user && !entry.is_system && entry.mes?.trim())) {
            match.handoff = 'done';
        }
        if (message && input.value === message) {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        job = undefined;
        setStatusText(match.handoff === 'done' ? '战斗描述已生成' : '生成未完成，可以重试');
        renderBattleDialog();
        if (match.handoff !== 'done' && !battleDialog.open) battleDialog.showModal();
        syncReturnBear();
    }
});

function downloadBattleLog() {
    if (!battle) return;
    const blob = new Blob([battle.logJsonl()], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'AIRPCombat-' + battle.session.id + '.jsonl';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function confirmResetBattle() {
    if (battle?.handoff === 'done' || window.confirm('结束这场战斗并清除记录吗？')) {
        clearBattle();
        if (battleDialog.open) battleDialog.close();
    }
}

battleDialog.querySelector('[data-close]').addEventListener('click', () => battleDialog.close());
battleDialog.querySelector('[data-open-settings]').addEventListener('click', () => {
    battleDialog.close();
    openSettings('api');
});
windowModeButton.addEventListener('click', () => {
    if (!battle) return;
    battle.boardMode = battle.boardMode === 'fullscreen' ? 'window' : 'fullscreen';
    renderBattleDialog();
});
cancelSetupBtn.addEventListener('click', async () => {
    const activeJob = job;
    if (activeJob) {
        const choice = await openChoiceDialog({
            title: '中止当前开战？',
            message: '开局 AI 正在组装战斗，确定中止开战吗？',
            note: '若只是暂时返回酒馆，请点击右上角「返回酒馆」，开局会在后台继续运行。',
            leftLabel: '确认中止',
            rightLabel: '继续等待',
            leftDanger: true,
            rightPrimary: true,
        });
        if (choice !== 'left' || job !== activeJob) return;
        activeSetupTracker?.stop();
        activeSetupTracker = undefined;
        activeJob.abort();
        job = undefined;
    }
    setupFailed = false;
    battleDialog.close();
    syncReturnBear();
});
retrySetupBtn.addEventListener('click', () => {
    if (lastLaunch) void launchBattle(lastLaunch.description, lastLaunch.messageId);
});
setupOpenSettingsBtn.addEventListener('click', () => {
    battleDialog.close();
    openSettings('api');
});
board.querySelector('[data-download-log]').addEventListener('click', downloadBattleLog);
decisionAiButton.addEventListener('click', () => {
    battle?.boardActions?.toggleDecisionAiMenu?.();
});
resetButton.addEventListener('click', confirmResetBattle);

fsToggleButton.addEventListener('click', event => {
    event.stopPropagation();
    setFsMenuOpen(!fsMenuOpen);
});
fsWindowButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    if (!battle) return;
    battle.boardMode = 'window';
    renderBattleDialog();
});
fsSettingsButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    battleDialog.close();
    openSettings('api');
});
fsDecisionAiButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    battle?.boardActions?.toggleDecisionAiMenu?.();
});
fsDownloadButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    downloadBattleLog();
});
fsCloseButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    battleDialog.close();
});
fsResetButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    confirmResetBattle();
});
fsSendButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    sendButton.click();
});
battleDialog.addEventListener('pointerdown', event => {
    if (fsMenuOpen && !event.target.closest('[data-fs-hud]')) setFsMenuOpen(false);
});
battleDialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && fsMenuOpen) {
        event.preventDefault();
        setFsMenuOpen(false);
    }
});
function hasUnsavedBattle() {
    return Boolean(job || (battle && battle.handoff !== 'done'));
}

window.addEventListener('beforeunload', event => {
    if (!hasUnsavedBattle()) return;
    event.preventDefault();
    event.returnValue = '';
});

window.addEventListener('blur', () => {
    if (fsMenuOpen) setFsMenuOpen(false);
});

/* ==================== 7. 酒馆返回战斗小熊悬浮窗（无框原生 128px 像素桌宠） ==================== */
const TAVERN_BEAR_POS_KEY = 'airpcombat.tavernBear.pos.v1';
const TAVERN_BEAR_MUTE_KEY = 'airpcombat.tavernBear.tipsMuted';
const TAVERN_BEAR_SHEET_COLS = 16;
const TAVERN_BEAR_MOBILE_BP = 680;
const TAVERN_BEAR_DESKTOP_SIZE = 128;
const TAVERN_BEAR_MOBILE_SIZE = 88;
const TAVERN_BEAR_TIP_MIN_MS = 30_000;
const TAVERN_BEAR_TIP_MAX_MS = 45_000;
const TAVERN_BEAR_TIP_SHOW_MS = 5_200;
const TAVERN_BEAR_SLEEP_MS = 120_000;
const TAVERN_BEAR_FRAMES = {
    idle: { start: 0, end: 2, fps: 2, loop: true },
    tip: { start: 3, end: 4, fps: 3, loop: true },
    think: { start: 5, end: 6, fps: 2, loop: true },
    notice: { start: 9, end: 10, fps: 3, loop: false },
    happy: { start: 11, end: 12, fps: 3, loop: true },
    sleep: { start: 13, end: 14, fps: 1, loop: true },
    sorry: { start: 15, end: 15, fps: 1, loop: false },
};
const TAVERN_BEAR_TIPS = {
    battle: [
        '点我返回战斗~',
        '前线还在等你指挥呢，点我返回战斗！',
        '别忘了还有一场架没打完哦，点我回去~',
        '随时点我就能切回战场！',
        '战场先帮你看着呢，点我返回战斗~',
    ],
    preparing: [
        '开局 AI 正在搭建战场，点我可以看进度~',
        '战场还在准备中，建好后我会叫你哦~',
    ],
    finished: [
        '战斗打完啦！点我回去生成战斗描述~',
        '战报还没发回酒馆呢，点我回去确认~',
    ],
    setup_failed: [
        '开战出了点状况，点我查看或重试~',
    ],
};
const TAVERN_BEAR_ANNOUNCEMENTS = {
    ready: { text: '战场建好啦！点我进入战斗~', mood: 'happy', holdMs: 6500 },
    your_turn: { text: '轮到你行动啦！点我返回战斗~', mood: 'notice', holdMs: 5500 },
    finished: { text: '战斗打完啦！点我回去生成战斗描述~', mood: 'happy', holdMs: 6500 },
    failed: { text: '开战出了点状况，点我查看或重试~', mood: 'sorry', holdMs: 7000 },
};

const returnBearDock = document.createElement('div');
returnBearDock.className = 'airp-return-bear';
returnBearDock.hidden = true;
returnBearDock.style.setProperty(
    '--airp-bear-sheet-url',
    `url("${asset('../battle-ui/assets/assistant/sitting-bear/bear-sheet.png').href}")`,
);
returnBearDock.innerHTML = `
    <div class="airp-return-bear-tip" data-return-bear-tip hidden></div>
    <button type="button" class="airp-return-bear-btn" data-return-bear-btn title="点击返回战斗 · 拖动调整位置 · 右键静音冒泡" aria-label="返回战斗">
        <span class="airp-return-bear-pill" data-return-bear-pill hidden><span class="dot"></span><span data-return-bear-pill-text></span></span>
        <span class="airp-return-bear-sprite" data-return-bear-sprite aria-hidden="true"></span>
        <span class="airp-return-bear-mute" data-return-bear-mute hidden>静音</span>
    </button>
`;
document.body.append(returnBearDock);

const returnBearBtn = returnBearDock.querySelector('[data-return-bear-btn]');
const returnBearSprite = returnBearDock.querySelector('[data-return-bear-sprite]');
const returnBearTip = returnBearDock.querySelector('[data-return-bear-tip]');
const returnBearPill = returnBearDock.querySelector('[data-return-bear-pill]');
const returnBearPillText = returnBearDock.querySelector('[data-return-bear-pill-text]');
const returnBearMuteTag = returnBearDock.querySelector('[data-return-bear-mute]');

const returnBearState = {
    mode: null,
    pos: loadTavernBearPos(),
    tipsMuted: loadTavernBearMuted(),
    tipText: '',
    tipCursor: { battle: 0, preparing: 0, finished: 0, setup_failed: 0 },
    tempMood: null,
    spriteMood: null,
    frameOffset: 0,
    lastActiveAt: Date.now(),
    dragging: false,
    suppressClick: false,
    spriteTimer: null,
    tipLoopTimer: null,
    tipHideTimer: null,
    greetTimer: null,
    moodTimer: null,
    sleepTimer: null,
};

function loadTavernBearPos() {
    try {
        const raw = localStorage.getItem(TAVERN_BEAR_POS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
            return { x: parsed.x, y: parsed.y };
        }
    } catch {
        // 忽略存储读取异常。
    }
    return null;
}

function saveTavernBearPos(pos) {
    try {
        if (pos) localStorage.setItem(TAVERN_BEAR_POS_KEY, JSON.stringify(pos));
    } catch {
        // 忽略存储写入异常。
    }
}

function loadTavernBearMuted() {
    try {
        return localStorage.getItem(TAVERN_BEAR_MUTE_KEY) === '1';
    } catch {
        return false;
    }
}

function saveTavernBearMuted(muted) {
    try {
        localStorage.setItem(TAVERN_BEAR_MUTE_KEY, muted ? '1' : '0');
    } catch {
        // 忽略存储写入异常。
    }
}

function getTavernBearSize() {
    return window.innerWidth <= TAVERN_BEAR_MOBILE_BP ? TAVERN_BEAR_MOBILE_SIZE : TAVERN_BEAR_DESKTOP_SIZE;
}

function clampTavernBearPos(x, y) {
    const size = getTavernBearSize();
    const pad = 8;
    const vw = window.visualViewport?.width || window.innerWidth || 1280;
    const vh = window.visualViewport?.height || window.innerHeight || 800;
    return {
        x: Math.max(pad, Math.min(Math.max(pad, vw - size - pad), Math.round(x))),
        y: Math.max(pad, Math.min(Math.max(pad, vh - size - pad), Math.round(y))),
    };
}

function getDefaultTavernBearPos() {
    const size = getTavernBearSize();
    const vw = window.visualViewport?.width || window.innerWidth || 1280;
    const vh = window.visualViewport?.height || window.innerHeight || 800;
    const sendForm = document.querySelector('#send_form');
    const formRect = sendForm?.getBoundingClientRect?.();
    const bottomAnchor = formRect && formRect.height > 0 && formRect.top > size + 24
        ? formRect.top - size - 8
        : vh - size - 96;
    return clampTavernBearPos(vw - size - 18, bottomAnchor);
}

function applyTavernBearPosition() {
    const pos = returnBearState.pos
        ? clampTavernBearPos(returnBearState.pos.x, returnBearState.pos.y)
        : getDefaultTavernBearPos();
    returnBearState.pos = pos;
    returnBearDock.style.left = `${pos.x}px`;
    returnBearDock.style.top = `${pos.y}px`;
    positionTavernBearTip(pos);
}

function positionTavernBearTip(pos) {
    const size = getTavernBearSize();
    const vw = window.visualViewport?.width || window.innerWidth || 1280;
    const center = pos.x + size / 2;
    returnBearTip.classList.toggle('align-right', center > vw - 150);
    returnBearTip.classList.toggle('align-left', center < 150);
    returnBearTip.classList.toggle('below', pos.y < 86);
}

function getReturnBearMode() {
    if (battleDialog.open) return null;
    if (battle && battle.handoff === 'done') return null;
    if (battle && battle.handoff !== 'done') {
        if (job) return null;
        return battle.session.view?.phase === 'finished' ? 'finished' : 'battle';
    }
    if (!battle && job) return 'preparing';
    if (!battle && !job && setupFailed) return 'setup_failed';
    return null;
}

function resolveTavernBearMood() {
    if (returnBearState.tempMood) return returnBearState.tempMood;
    if (returnBearState.mode === 'setup_failed') return 'sorry';
    if (returnBearState.mode === 'preparing') return 'think';
    if (returnBearState.tipText) return 'tip';
    if (returnBearState.mode === 'finished') return 'happy';
    if (Date.now() - returnBearState.lastActiveAt >= TAVERN_BEAR_SLEEP_MS) return 'sleep';
    return 'idle';
}

function paintTavernBearFrame(frameIndex) {
    const pct = (frameIndex / (TAVERN_BEAR_SHEET_COLS - 1)) * 100;
    returnBearSprite.style.backgroundPosition = `${pct}% 0%`;
}

function stopTavernBearSprite() {
    if (returnBearState.spriteTimer !== null) {
        clearInterval(returnBearState.spriteTimer);
        returnBearState.spriteTimer = null;
    }
    returnBearState.spriteMood = null;
}

function syncTavernBearSprite() {
    if (!returnBearState.mode || document.hidden) {
        stopTavernBearSprite();
        return;
    }
    const mood = resolveTavernBearMood();
    if (returnBearState.spriteMood === mood && returnBearState.spriteTimer !== null) return;
    stopTavernBearSprite();
    returnBearState.spriteMood = mood;
    returnBearState.frameOffset = 0;
    const spec = TAVERN_BEAR_FRAMES[mood] ?? TAVERN_BEAR_FRAMES.idle;
    paintTavernBearFrame(spec.start);
    const count = spec.end - spec.start + 1;
    if (count <= 1 || spec.fps <= 0) return;
    returnBearState.spriteTimer = setInterval(() => {
        if (!returnBearState.mode || document.hidden) {
            stopTavernBearSprite();
            return;
        }
        returnBearState.frameOffset += 1;
        if (returnBearState.frameOffset >= count) {
            if (spec.loop) {
                returnBearState.frameOffset = 0;
            } else {
                returnBearState.frameOffset = count - 1;
                clearInterval(returnBearState.spriteTimer);
                returnBearState.spriteTimer = null;
                return;
            }
        }
        paintTavernBearFrame(spec.start + returnBearState.frameOffset);
    }, Math.round(1000 / spec.fps));
}

function setTavernBearTempMood(mood, durationMs = 2600) {
    clearTimeout(returnBearState.moodTimer);
    returnBearState.tempMood = mood;
    returnBearState.lastActiveAt = Date.now();
    syncTavernBearSprite();
    if (durationMs > 0) {
        returnBearState.moodTimer = setTimeout(() => {
            returnBearState.tempMood = null;
            syncTavernBearSprite();
        }, durationMs);
    }
}

function hideTavernBearTip() {
    clearTimeout(returnBearState.tipHideTimer);
    returnBearState.tipHideTimer = null;
    returnBearState.tipText = '';
    returnBearTip.hidden = true;
    returnBearTip.textContent = '';
    syncTavernBearSprite();
}

function showTavernBearTip(text, { durationMs = TAVERN_BEAR_TIP_SHOW_MS, force = false } = {}) {
    if (!returnBearState.mode || !text) return;
    if (returnBearState.tipsMuted && !force) return;
    clearTimeout(returnBearState.tipHideTimer);
    returnBearState.tipText = text;
    returnBearState.lastActiveAt = Date.now();
    returnBearTip.textContent = text;
    returnBearTip.hidden = false;
    if (returnBearState.pos) positionTavernBearTip(returnBearState.pos);
    syncTavernBearSprite();
    returnBearState.tipHideTimer = setTimeout(hideTavernBearTip, durationMs);
}

function pickTavernBearTip(mode) {
    const list = TAVERN_BEAR_TIPS[mode] ?? TAVERN_BEAR_TIPS.battle;
    if (!list.length) return '';
    const idx = returnBearState.tipCursor[mode] ?? 0;
    returnBearState.tipCursor[mode] = (idx + 1) % list.length;
    return list[idx];
}

function scheduleTavernBearTipLoop() {
    clearTimeout(returnBearState.tipLoopTimer);
    returnBearState.tipLoopTimer = null;
    if (!returnBearState.mode || returnBearState.tipsMuted) return;
    const delay = TAVERN_BEAR_TIP_MIN_MS + Math.floor(Math.random() * (TAVERN_BEAR_TIP_MAX_MS - TAVERN_BEAR_TIP_MIN_MS));
    returnBearState.tipLoopTimer = setTimeout(() => {
        returnBearState.tipLoopTimer = null;
        if (!returnBearState.mode) return;
        if (!document.hidden && !settingsDialog.open && !confirmDialog.open && !returnBearState.dragging && !returnBearState.tipText) {
            showTavernBearTip(pickTavernBearTip(returnBearState.mode));
        }
        scheduleTavernBearTipLoop();
    }, delay);
}

function stopAllTavernBearTimers() {
    stopTavernBearSprite();
    clearTimeout(returnBearState.tipLoopTimer);
    clearTimeout(returnBearState.tipHideTimer);
    clearTimeout(returnBearState.greetTimer);
    clearTimeout(returnBearState.moodTimer);
    clearInterval(returnBearState.sleepTimer);
    returnBearState.tipLoopTimer = null;
    returnBearState.tipHideTimer = null;
    returnBearState.greetTimer = null;
    returnBearState.moodTimer = null;
    returnBearState.sleepTimer = null;
    returnBearState.tempMood = null;
    returnBearState.tipText = '';
    returnBearTip.hidden = true;
    returnBearTip.textContent = '';
}

function renderTavernBearStatusPill(mode) {
    returnBearPill.classList.remove('is-err', 'is-ready');
    if (mode === 'preparing') {
        returnBearPillText.textContent = '搭建战场中';
        returnBearPill.hidden = false;
    } else if (mode === 'setup_failed') {
        returnBearPillText.textContent = '开战失败';
        returnBearPill.classList.add('is-err');
        returnBearPill.hidden = false;
    } else if (mode === 'finished') {
        returnBearPillText.textContent = '待生成战报';
        returnBearPill.classList.add('is-ready');
        returnBearPill.hidden = false;
    } else {
        returnBearPill.hidden = true;
        returnBearPillText.textContent = '';
    }
}

function syncReturnBear({ justReturned = false, announce } = {}) {
    const nextMode = getReturnBearMode();
    const prevMode = returnBearState.mode;
    returnBearState.mode = nextMode;

    if (!nextMode) {
        returnBearDock.hidden = true;
        stopAllTavernBearTimers();
        return;
    }

    const becameVisible = returnBearDock.hidden || !prevMode;
    returnBearDock.hidden = false;
    returnBearBtn.classList.toggle('muted', returnBearState.tipsMuted);
    returnBearMuteTag.hidden = !returnBearState.tipsMuted;
    renderTavernBearStatusPill(nextMode);
    applyTavernBearPosition();

    if (becameVisible) {
        returnBearState.lastActiveAt = Date.now();
        clearInterval(returnBearState.sleepTimer);
        returnBearState.sleepTimer = setInterval(() => {
            if (returnBearState.mode && !document.hidden) syncTavernBearSprite();
        }, 15_000);
    }

    if (announce && TAVERN_BEAR_ANNOUNCEMENTS[announce]) {
        const { text, mood, holdMs } = TAVERN_BEAR_ANNOUNCEMENTS[announce];
        clearTimeout(returnBearState.greetTimer);
        returnBearState.greetTimer = null;
        setTavernBearTempMood(mood, holdMs);
        showTavernBearTip(text, { durationMs: holdMs, force: true });
    } else if ((justReturned || becameVisible) && !settingsDialog.open && !confirmDialog.open) {
        clearTimeout(returnBearState.greetTimer);
        returnBearState.greetTimer = setTimeout(() => {
            returnBearState.greetTimer = null;
            if (!returnBearState.mode || settingsDialog.open || confirmDialog.open || returnBearState.tipText) return;
            showTavernBearTip(pickTavernBearTip(returnBearState.mode));
        }, 700);
    }

    syncTavernBearSprite();
    if (!returnBearState.tipLoopTimer && !returnBearState.tipsMuted) {
        scheduleTavernBearTipLoop();
    }
}

returnBearTip.addEventListener('click', () => {
    openBattleDialog();
});

returnBearBtn.addEventListener('contextmenu', event => {
    event.preventDefault();
    returnBearState.tipsMuted = !returnBearState.tipsMuted;
    saveTavernBearMuted(returnBearState.tipsMuted);
    returnBearBtn.classList.toggle('muted', returnBearState.tipsMuted);
    returnBearMuteTag.hidden = !returnBearState.tipsMuted;
    if (returnBearState.tipsMuted) {
        clearTimeout(returnBearState.tipLoopTimer);
        clearTimeout(returnBearState.greetTimer);
        returnBearState.tipLoopTimer = null;
        returnBearState.greetTimer = null;
        hideTavernBearTip();
    } else {
        showTavernBearTip('小熊冒泡提醒已恢复，点我随时返回战斗~', { durationMs: 3200, force: true });
        scheduleTavernBearTipLoop();
    }
});

returnBearBtn.addEventListener('click', () => {
    if (returnBearState.suppressClick) {
        returnBearState.suppressClick = false;
        return;
    }
    openBattleDialog();
});

returnBearBtn.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = returnBearDock.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = rect.left;
    const originY = rect.top;
    let moved = false;

    try { returnBearBtn.setPointerCapture(event.pointerId); } catch {}

    const onMove = moveEvent => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 6) {
            moved = true;
            returnBearState.dragging = true;
            returnBearDock.classList.add('dragging');
            hideTavernBearTip();
        }
        if (!moved) return;
        const next = clampTavernBearPos(originX + dx, originY + dy);
        returnBearState.pos = next;
        returnBearDock.style.left = `${next.x}px`;
        returnBearDock.style.top = `${next.y}px`;
    };

    const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try { returnBearBtn.releasePointerCapture(event.pointerId); } catch {}
        if (moved) {
            returnBearState.dragging = false;
            returnBearState.suppressClick = true;
            returnBearDock.classList.remove('dragging');
            applyTavernBearPosition();
            saveTavernBearPos(returnBearState.pos);
        }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
});

battleDialog.addEventListener('close', () => {
    syncReturnBear({ justReturned: true });
});

settingsDialog.addEventListener('close', () => {
    if (returnBearState.mode && !returnBearState.tipText && !returnBearState.tipsMuted) {
        syncReturnBear({ justReturned: true });
    }
});

window.addEventListener('resize', () => {
    if (returnBearState.mode) applyTavernBearPosition();
});

document.addEventListener('visibilitychange', () => {
    if (returnBearState.mode) syncTavernBearSprite();
});
