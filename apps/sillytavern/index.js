import { isGenerating, sendTextareaMessage } from '/script.js';

const context = () => SillyTavern.getContext();
const asset = name => new URL(name, import.meta.url);
const battleTag = /<battle_setup>\s*([\s\S]*?)\s*<\/battle_setup>/i;
const recordHeader = '【AIRPCombat 战斗已结算】';
const SETTINGS_KEY = 'airpcombat';
const { eventSource, eventTypes } = context();
const chatElement = document.querySelector('#chat');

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

function providerMeta(providerId) {
    return PROVIDERS.find(item => item.id === providerId) ?? PROVIDERS[0];
}

function makePresetId() {
    return 'preset_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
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
        stored = {
            version: 1,
            presets: [initial],
            sharedPreset: true,
            setupPresetId: initial.id,
            battlePresetId: initial.id,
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
    if (typeof stored.sharedPreset !== 'boolean') stored.sharedPreset = true;
    if (stored.sharedPreset || !validIds.has(stored.battlePresetId)) {
        stored.battlePresetId = stored.setupPresetId;
    }
    if (!validIds.has(selectedPresetId)) selectedPresetId = stored.setupPresetId;
    return stored;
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
    const battlePreset = settings.sharedPreset
        ? setupPreset
        : (getPresetById(settings.battlePresetId) ?? setupPreset);
    return { setupPreset, battlePreset, shared: settings.sharedPreset };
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

function summarizeBattleSetup(setupText) {
    const lines = setupText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const pick = prefix => {
        const found = lines.find(line => line.startsWith(prefix));
        return found ? found.slice(prefix.length).replace(/^[：:]\s*/, '').trim() : '';
    };
    const title = pick('战斗标题');
    const cause = pick('交战起因与目标') || pick('交战起因');
    const scene = pick('场景与地形') || pick('场景');
    const parts = [title, cause || scene].filter(Boolean);
    if (parts.length > 0) return parts.join(' · ').slice(0, 72);
    return (lines[0] ?? '已就绪').slice(0, 72);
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
                    <i class="fa-solid fa-chess-board"></i> 返回棋盘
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
        </nav>

        <div class="airp-st-notice" data-st-notice hidden></div>

        <section class="airp-st-pane" data-st-pane="api">
            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>Agent 预设分配</span>
                    <label class="checkbox_label airp-st-inline-check">
                        <input type="checkbox" data-st-shared>
                        <span>两个 AI 共用同一预设</span>
                    </label>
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
                        <i class="fa-solid fa-chess-board"></i> 返回棋盘
                    </button>
                    <button type="button" class="menu_button" data-st-download-log>
                        <i class="fa-solid fa-download"></i> 下载战斗日志
                    </button>
                    <button type="button" class="menu_button airp-st-danger" data-st-reset-battle>
                        <i class="fa-solid fa-flag"></i> 结束本地战斗
                    </button>
                </div>
            </div>

            <div class="airp-st-box">
                <div class="airp-st-box-head">
                    <span>全局开战世界书（蓝灯常驻）</span>
                </div>
                <p class="airp-st-help">
                    下载后在酒馆「世界书」导入并设为全局生效。内含蓝灯常驻的开战触发协议（让 AI 自动输出 <code>&lt;battle_setup&gt;</code>，含装备/物品/状态要素）与绿灯触发的战后叙事协议。
                </p>
                <div class="airp-st-btn-row">
                    <a class="menu_button" data-st-worldbook download="AIRPCombat-worldbook.json">
                        <i class="fa-solid fa-book"></i> 下载全局世界书 JSON
                    </a>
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
                    <span>提示词自定义（即将支持）</span>
                </div>
                <p class="airp-st-help">
                    此处预留用于后续自定义开局组装 AI（Setup Agent）与战斗裁判 AI（Battle Agent）的系统提示词与规则覆盖，暂未开放编辑。
                </p>
            </div>
        </section>
    </div>
`;
document.body.append(settingsDialog);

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
        <button type="button" data-close class="menu_button" aria-label="收起战斗面板">收起</button>
    </header>
    <div data-preparing class="airp-preparing" hidden>
        <div class="airp-setup-activity">
            <button type="button" data-setup-activity-toggle class="airp-setup-activity-head" aria-expanded="true">
                <span class="airp-setup-dot" aria-hidden="true"></span>
                <span data-setup-stage class="airp-setup-stage">开局 Agent 正在组装战斗…</span>
                <span data-setup-time class="airp-setup-time">0.0s</span>
                <span data-setup-arrow aria-hidden="true">▴</span>
            </button>
            <div data-setup-body class="airp-setup-activity-body">
                <div data-setup-steps class="airp-setup-steps"></div>
                <div data-setup-think></div>
            </div>
        </div>
        <div class="airp-preparing-error" data-preparing-error hidden></div>
        <div class="airp-buttons">
            <button type="button" class="menu_button" data-cancel-setup>取消</button>
            <button type="button" class="menu_button" data-retry-setup hidden>重试开战</button>
            <button type="button" class="menu_button" data-setup-open-settings hidden>打开 API 设置</button>
        </div>
    </div>
    <div data-board class="airp-board" hidden>
        <div class="airp-buttons">
            <button type="button" data-reset class="menu_button">结束本地战斗</button>
            <button type="button" data-download-log class="menu_button">下载战斗日志</button>
            <button type="button" data-send class="menu_button interactable" hidden>确认并生成战斗描述</button>
        </div>
        <div data-fs-hud class="airp-fs-hud" hidden>
            <span data-fs-status class="airp-fs-status" hidden></span>
            <button type="button" data-fs-send class="airp-fs-send" hidden>✦ 生成战斗描述</button>
            <div class="airp-fs-menu-wrap">
                <button type="button" data-fs-toggle class="airp-fs-toggle" aria-haspopup="menu" aria-expanded="false" aria-label="打开棋盘菜单" title="菜单">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
                </button>
                <div data-fs-menu class="airp-fs-menu" role="menu" hidden>
                    <button type="button" role="menuitem" data-fs-window>❐ 切换窗口模式</button>
                    <button type="button" role="menuitem" data-fs-settings>⚙ API 预设设置</button>
                    <button type="button" role="menuitem" data-fs-download>⬇ 下载战斗日志</button>
                    <button type="button" role="menuitem" data-fs-close>✕ 收起面板</button>
                    <div class="airp-fs-sep" role="separator"></div>
                    <button type="button" role="menuitem" data-fs-reset class="danger">⚑ 结束本地战斗</button>
                </div>
            </div>
        </div>
    </div>
`;
document.body.append(battleDialog);

/* ==================== 元素引用 ==================== */
const stNotice = settingsDialog.querySelector('[data-st-notice]');
const stOpenBoardBtn = settingsDialog.querySelector('[data-st-open-board]');
const stSharedCheck = settingsDialog.querySelector('[data-st-shared]');
const stSetupSelect = settingsDialog.querySelector('[data-st-setup-preset]');
const stBattleSelect = settingsDialog.querySelector('[data-st-battle-preset]');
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
settingsDialog.querySelector('[data-st-worldbook]').href = asset('worldbook.json').href;

edProvider.innerHTML = PROVIDERS.map(p => `<option value="${p.id}">${p.label}</option>`).join('');
edThinking.innerHTML = THINKING_LEVELS.map(t => `<option value="${t.id}">${t.label}</option>`).join('');

const preparing = battleDialog.querySelector('[data-preparing]');
const preparingError = battleDialog.querySelector('[data-preparing-error]');
const cancelSetupBtn = battleDialog.querySelector('[data-cancel-setup]');
const retrySetupBtn = battleDialog.querySelector('[data-retry-setup]');
const setupOpenSettingsBtn = battleDialog.querySelector('[data-setup-open-settings]');
const board = battleDialog.querySelector('[data-board]');
const resetButton = battleDialog.querySelector('[data-reset]');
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

let fsMenuOpen = false;
let setupActivityOpen = true;
let lastLaunchDescription = '';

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

    stOpenBoardBtn.hidden = !battle;
    stActiveBattleBox.hidden = !battle;

    for (const btn of settingsDialog.querySelectorAll('[data-st-tab]')) {
        const active = btn.dataset.stTab === settingsTab;
        btn.classList.toggle('airp-st-tab-active', active);
        btn.setAttribute('aria-selected', String(active));
    }
    for (const pane of settingsDialog.querySelectorAll('[data-st-pane]')) {
        pane.hidden = pane.dataset.stPane !== settingsTab;
    }

    stSharedCheck.checked = settings.sharedPreset;
    const optionHtml = settings.presets.map(p => {
        const readyMark = presetReady(p) ? '' : '（未完整填写）';
        return `<option value="${p.id}">${escapeHtml(p.name)}${readyMark}</option>`;
    }).join('');
    stSetupSelect.innerHTML = optionHtml;
    stBattleSelect.innerHTML = optionHtml;
    stSetupSelect.value = settings.setupPresetId;
    stBattleSelect.value = settings.sharedPreset ? settings.setupPresetId : settings.battlePresetId;
    stBattleSelect.disabled = settings.sharedPreset;

    stPresetList.replaceChildren(...settings.presets.map(p => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'airp-st-preset-item' + (p.id === current.id ? ' is-active' : '');
        const tags = [];
        if (settings.setupPresetId === p.id && (settings.sharedPreset || settings.battlePresetId === p.id)) {
            tags.push('默认');
        } else {
            if (settings.setupPresetId === p.id) tags.push('开局');
            if (!settings.sharedPreset && settings.battlePresetId === p.id) tags.push('战斗');
        }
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
}

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

function openSettings(tab = 'api', notice = '', isError = false) {
    settingsTab = tab;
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
    if (battle && !battleDialog.open) battleDialog.showModal();
});
settingsDialog.querySelector('[data-st-resume-board]').addEventListener('click', () => {
    settingsDialog.close();
    if (battle && !battleDialog.open) battleDialog.showModal();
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

stSharedCheck.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.sharedPreset = stSharedCheck.checked;
    if (settings.sharedPreset) settings.battlePresetId = settings.setupPresetId;
    saveSettings();
    renderSettings();
    refreshAllBattleCards();
});
stSetupSelect.addEventListener('change', () => {
    const settings = ensureSettings();
    settings.setupPresetId = stSetupSelect.value;
    if (settings.sharedPreset) settings.battlePresetId = settings.setupPresetId;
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

/* ==================== 5. 聊天气泡 <battle_setup> 极简原生卡片渲染 ==================== */
function hideRawBattleSetupBlock(mesTextEl) {
    if (!mesTextEl) return null;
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
    // 情况 3：裸露在普通段落/文本节点中（按正则清理渲染层文本，不动底层 chat 数据）
    const openMatch = /<battle_setup>/i;
    const closeMatch = /<\/battle_setup>/i;
    const children = [...mesTextEl.children];
    let inside = false;
    let anchor = null;
    for (const child of children) {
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
    return anchor;
}

function syncBattleCard(messageElement) {
    const block = messageElement.querySelector('.mes_block');
    const mesText = messageElement.querySelector('.mes_text');
    if (!block) return;
    const messageIndex = Number(messageElement.getAttribute('mesid'));
    const setupText = readBattleSetup(context().chat[messageIndex]);
    const existingCard = block.querySelector('[data-airp-battle-card]');
    if (!setupText) {
        existingCard?.remove();
        mesText?.querySelectorAll('[data-airp-hidden-setup]').forEach(el => {
            el.hidden = false;
            delete el.dataset.airpHiddenSetup;
        });
        return;
    }

    const anchor = hideRawBattleSetupBlock(mesText);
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

    for (const type of [eventTypes.CHARACTER_MESSAGE_RENDERED, eventTypes.MESSAGE_UPDATED, eventTypes.MESSAGE_SWIPED]) {
        eventSource.on(type, messageIndex => {
            const messageElement = chatElement.querySelector(`.mes[mesid="${Number(messageIndex)}"]`);
            if (messageElement) syncBattleCard(messageElement);
        });
    }

    chatElement.addEventListener('click', event => {
        const button = event.target.closest('[data-airp-start-battle]');
        if (!button || job) return;
        const card = button.closest('[data-airp-battle-card]');
        const mes = button.closest('.mes[mesid]');
        const textarea = card?.querySelector('.airp-card-textarea');
        const messageIndex = Number(mes?.getAttribute('mesid'));
        const text = (textarea?.value || readBattleSetup(context().chat[messageIndex]) || '').trim();
        if (!text) return;
        void launchBattle(text);
    });
}

/* ==================== 6. 战斗运行与结算流 ==================== */
setupActivityToggle.addEventListener('click', () => {
    setupActivityOpen = !setupActivityOpen;
    setupActivityToggle.setAttribute('aria-expanded', String(setupActivityOpen));
    setupBody.hidden = !setupActivityOpen;
    setupArrow.textContent = setupActivityOpen ? '▴' : '▾';
});

function renderBattleDialog() {
    const isBoardVisible = Boolean(battle && !job);
    const isFullscreen = isBoardVisible && battle.boardMode === 'fullscreen';
    const canSend = battle?.session.view.phase === 'finished' && battle.handoff !== 'done';
    const sendLabel = battle?.handoff === 'posted' ? '重试生成战斗描述' : '确认并生成战斗描述';

    resetButton.disabled = Boolean(job);
    fsResetButton.disabled = Boolean(job);
    sendButton.hidden = !canSend;
    sendButton.disabled = Boolean(job);
    sendButton.textContent = sendLabel;
    fsSendButton.hidden = !canSend;
    fsSendButton.disabled = Boolean(job);
    fsSendButton.textContent = battle?.handoff === 'posted' ? '✦ 重试生成描述' : '✦ 生成战斗描述';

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
    job?.abort();
    job = undefined;
    if (battle) {
        battle.unsubscribe?.();
        battle.controller.abort();
        void battle.session.close();
        battle.frame.remove();
    }
    battle = undefined;
    setStatusText('');
    renderBattleDialog();
}

eventSource.on(eventTypes.CHAT_CHANGED, () => {
    const activeChat = chatKey();
    if (activeChat === owner) return;
    clearBattle();
    owner = activeChat;
    if (battleDialog.open) battleDialog.close();
});

function mountBattle(runtime, match, controller) {
    const frame = document.createElement('iframe');
    frame.className = 'airp-frame';
    frame.title = 'AIRPCombat 棋盘';
    const bufferedEvents = [];
    let frameListener;
    const unsubscribe = match.session.subscribe?.(event => {
        if (frameListener) {
            frameListener(event);
        } else {
            bufferedEvents.push(event);
            if (bufferedEvents.length > 200) bufferedEvents.shift();
        }
    });
    frame.airpBattle = {
        openSetup: () => openSettings('tools'),
        isFullscreen: () => battle?.frame === frame && battle.boardMode === 'fullscreen',
        closeMenu: () => setFsMenuOpen(false),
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

function createSetupActivityTracker() {
    const startedAt = performance.now();
    const steps = new Map();
    let thinking = '';
    setupStage.textContent = '开局 Agent 正在组装战斗…';
    setupTime.textContent = '0.0s';
    setupSteps.replaceChildren();
    setupThink.textContent = '';
    preparingError.hidden = true;
    preparingError.textContent = '';
    retrySetupBtn.hidden = true;
    setupOpenSettingsBtn.hidden = true;
    cancelSetupBtn.textContent = '取消';

    const timer = setInterval(() => {
        setupTime.textContent = ((performance.now() - startedAt) / 1000).toFixed(1) + 's';
    }, 100);

    const renderSteps = () => {
        setupSteps.replaceChildren(...[...steps.values()].map(step => {
            const el = document.createElement('span');
            el.className = 'airp-setup-step' + (step.state ? ' ' + step.state : '');
            el.textContent = (step.state === 'done' ? '✓ ' : step.state === 'err' ? '✕ ' : '⟳ ') + step.label;
            return el;
        }));
    };

    return {
        onActivity(event) {
            if (event.type === 'thinking_delta') {
                thinking += event.delta;
                setupThink.textContent = thinking.slice(-1600);
                setupBody.scrollTop = setupBody.scrollHeight;
                setupStage.textContent = 'AI 正在构思战场与数值…';
            } else if (event.type === 'tool_plan' || event.type === 'tool_start') {
                steps.set(event.toolCallId, { label: event.label, state: '' });
                setupStage.textContent = event.label;
                renderSteps();
            } else if (event.type === 'tool_end') {
                steps.set(event.toolCallId, { label: event.label, state: event.isError ? 'err' : 'done' });
                renderSteps();
            }
        },
        stop() {
            clearInterval(timer);
        },
    };
}

async function launchBattle(setupDescription) {
    if (job) return;
    const currentChat = chatKey();
    if (!currentChat) {
        openSettings('tools', '请先打开一个酒馆聊天再开始战斗', true);
        return;
    }
    const { setupPreset, battlePreset } = getAgentPresets();
    if (!presetReady(setupPreset) || !presetReady(battlePreset)) {
        openSettings('api', '请先完成 API 预设配置（填写 API 地址、模型名称与 API 密钥）后再开战', true);
        return;
    }
    if (chatKey() !== owner) {
        clearBattle();
        owner = currentChat;
    }
    if (battle && battle.handoff !== 'done' && !window.confirm('开始新的战斗会清除当前未结算的战斗记录，继续吗？')) {
        return;
    }
    clearBattle();
    lastLaunchDescription = setupDescription;
    const controller = new AbortController();
    job = controller;
    setStatusText('开局 Agent 正在组装战斗…');
    const tracker = createSetupActivityTracker();
    renderBattleDialog();
    if (!battleDialog.open) battleDialog.showModal();

    try {
        const runtime = await getRuntime();
        const match = await runtime.createBattle(
            setupDescription,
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
            },
            controller.signal,
            tracker.onActivity,
        );
        if (job !== controller || chatKey() !== owner) {
            await match.session.close();
            return;
        }
        tracker.stop();
        job = undefined;
        setStatusText('正在推进到玩家回合…');
        mountBattle(runtime, match, controller);
        await match.session.start();
        if (battle?.session === match.session) setStatusText('');
    } catch (error) {
        tracker.stop();
        if (job === controller) {
            job = undefined;
            const message = error instanceof Error ? error.message : '开战失败';
            setStatusText('开战失败');
            preparingError.textContent = message;
            preparingError.hidden = false;
            retrySetupBtn.hidden = false;
            setupOpenSettingsBtn.hidden = false;
            cancelSetupBtn.textContent = '关闭';
            renderBattleDialog();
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
    const chat = context();
    const input = document.querySelector('#send_textarea');
    if (!input || input.value.trim() || isGenerating()) {
        setStatusText('请处理聊天输入框中的草稿，或等待酒馆当前这一轮生成完成');
        return;
    }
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
    const message = narrationInput(match.record());
    renderBattleDialog();
    battleDialog.close();
    try {
        if (match.handoff === 'new') {
            input.value = message;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await sendTextareaMessage();
        } else {
            await chat.generate('normal', { automatic_trigger: true });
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
        }
        if (match.handoff === 'posted' && appended.some(entry => !entry.is_user && !entry.is_system && entry.mes?.trim())) {
            match.handoff = 'done';
        }
        if (input.value === message) {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        job = undefined;
        setStatusText(match.handoff === 'done' ? '战斗描述已生成' : '生成未完成，可以重试');
        renderBattleDialog();
        if (match.handoff !== 'done' && !battleDialog.open) battleDialog.showModal();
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
cancelSetupBtn.addEventListener('click', () => {
    if (job) {
        job.abort();
        job = undefined;
    }
    battleDialog.close();
});
retrySetupBtn.addEventListener('click', () => {
    if (lastLaunchDescription) void launchBattle(lastLaunchDescription);
});
setupOpenSettingsBtn.addEventListener('click', () => {
    battleDialog.close();
    openSettings('api');
});
board.querySelector('[data-download-log]').addEventListener('click', downloadBattleLog);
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
