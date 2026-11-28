import { isGenerating, sendTextareaMessage } from '/script.js';

const context = () => SillyTavern.getContext();
const asset = name => new URL(name, import.meta.url);
const battleTag = /<battle_setup>\s*([\s\S]*?)\s*<\/battle_setup>/i;
const recordHeader = '【AIRPCombat 战斗已结算】';
const { eventSource, eventTypes } = context();
const chatElement = document.querySelector('#chat');
let loadRuntime;
let battle;
let job;
let owner;

const launcher = document.createElement('button');
launcher.type = 'button';
launcher.className = 'airp-launcher menu_button';
launcher.textContent = 'AIRPCombat';
const dialog = document.createElement('dialog');
dialog.className = 'airp-dialog';
dialog.setAttribute('aria-label', 'AIRPCombat');
dialog.innerHTML = `
    <header class="airp-header">
        <strong>AIRPCombat</strong>
        <span data-status role="status" aria-live="polite"></span>
        <button type="button" data-window-mode class="menu_button" hidden>窗口模式</button>
        <button type="button" data-close class="menu_button" aria-label="收起战斗面板">收起</button>
    </header>
    <form data-setup class="airp-setup">
        <details>
            <summary>战斗模型设置</summary>
            <div class="airp-settings">
                <label>API 地址<input name="endpoint" type="url" value="https://api.deepseek.com" required></label>
                <label>模型<input name="model" value="deepseek-flash" required></label>
                <label>API 密钥<input name="apiKey" type="password" autocomplete="off" required></label>
            </div>
        </details>
        <label class="airp-description">开战信息<textarea name="description" required rows="8"></textarea></label>
        <div class="airp-buttons">
            <button type="button" data-prefill class="menu_button">从当前聊天预填</button>
            <a data-worldbook download="AIRPCombat-worldbook.json">下载开战世界书</a>
            <button type="submit" data-start class="menu_button interactable">开战</button>
        </div>
        <section data-setup-activity class="airp-setup-activity" hidden>
            <button type="button" data-setup-activity-toggle class="airp-setup-activity-head" aria-expanded="false">
                <span class="airp-setup-dot" aria-hidden="true"></span>
                <span data-setup-stage class="airp-setup-stage">开局 Agent 正在组装战斗…</span>
                <span data-setup-time class="airp-setup-time">0.0s</span>
                <span data-setup-arrow aria-hidden="true">▾</span>
            </button>
            <div data-setup-body class="airp-setup-activity-body" hidden>
                <div data-setup-steps class="airp-setup-steps"></div>
                <div data-setup-think></div>
            </div>
        </section>
    </form>
    <div data-board class="airp-board" hidden>
        <div class="airp-buttons">
            <button type="button" data-reset class="menu_button">结束本地战斗</button>
            <button type="button" data-resume class="menu_button" hidden>返回棋盘</button>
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
                    <button type="button" role="menuitem" data-fs-download>⬇ 下载战斗日志</button>
                    <button type="button" role="menuitem" data-fs-close>✕ 收起面板</button>
                    <div class="airp-fs-sep" role="separator"></div>
                    <button type="button" role="menuitem" data-fs-reset class="danger">⚑ 结束本地战斗</button>
                </div>
            </div>
        </div>
    </div>
`;

const setup = dialog.querySelector('[data-setup]');
const board = dialog.querySelector('[data-board]');
const description = setup.elements.namedItem('description');
const apiKeyInput = setup.elements.namedItem('apiKey');
const startButton = dialog.querySelector('[data-start]');
const resetButton = dialog.querySelector('[data-reset]');
const resumeButton = dialog.querySelector('[data-resume]');
const sendButton = dialog.querySelector('[data-send]');
const windowModeButton = dialog.querySelector('[data-window-mode]');
const status = dialog.querySelector('[data-status]');
const fsHud = dialog.querySelector('[data-fs-hud]');
const fsStatus = dialog.querySelector('[data-fs-status]');
const fsSendButton = dialog.querySelector('[data-fs-send]');
const fsToggleButton = dialog.querySelector('[data-fs-toggle]');
const fsMenu = dialog.querySelector('[data-fs-menu]');
const fsWindowButton = dialog.querySelector('[data-fs-window]');
const fsDownloadButton = dialog.querySelector('[data-fs-download]');
const fsCloseButton = dialog.querySelector('[data-fs-close]');
const fsResetButton = dialog.querySelector('[data-fs-reset]');
let fsMenuOpen = false;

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
const setupActivity = dialog.querySelector('[data-setup-activity]');
const setupActivityToggle = dialog.querySelector('[data-setup-activity-toggle]');
const setupStage = dialog.querySelector('[data-setup-stage]');
const setupTime = dialog.querySelector('[data-setup-time]');
const setupArrow = dialog.querySelector('[data-setup-arrow]');
const setupBody = dialog.querySelector('[data-setup-body]');
const setupSteps = dialog.querySelector('[data-setup-steps]');
const setupThink = dialog.querySelector('[data-setup-think]');
let setupActivityOpen = false;
setupActivityToggle.addEventListener('click', () => {
    setupActivityOpen = !setupActivityOpen;
    setupActivityToggle.setAttribute('aria-expanded', String(setupActivityOpen));
    setupBody.hidden = !setupActivityOpen;
    setupArrow.textContent = setupActivityOpen ? '▴' : '▾';
});
setup.querySelector('[data-worldbook]').href = asset('worldbook.json').href;
const mount = document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
mount?.append(launcher);
document.body.append(dialog);

function chatKey() {
    const { getCurrentChatId, characterId, groupId, characters } = context();
    const chatId = getCurrentChatId();
    return chatId ? JSON.stringify([groupId, characters?.[characterId]?.avatar, chatId]) : undefined;
}

function readBattleSetup(message) {
    if (!message || message.is_user || message.is_system || typeof message.mes !== 'string') return undefined;
    return message.mes.match(battleTag)?.[1].trim();
}

function prefill(messageIndex) {
    const chat = context();
    const { description: card, scenario, persona } = chat.getCharacterCardFields();
    const messages = messageIndex === undefined ? chat.chat : chat.chat.slice(0, messageIndex + 1);
    const recent = messages.filter(message => !message.is_system && typeof message.mes === 'string' && message.mes.trim());
    const reply = messageIndex === undefined ? recent.findLast(message => !message.is_user) : chat.chat[messageIndex];
    const setupBlock = readBattleSetup(reply);
    const history = recent.slice(-6).map(message =>
        (message.is_user ? '玩家' : message.name || '旁白') + '：' + message.mes.slice(-1500),
    ).join('\n');
    description.value = [
        setupBlock && '开战信息\n' + setupBlock,
        '角色\n' + [chat.name2, card?.slice(0, 3000), scenario?.slice(0, 1200)].filter(Boolean).join('\n'),
        persona && '玩家设定\n' + persona.slice(0, 2000),
        history && '近期对话\n' + history,
    ].filter(Boolean).join('\n\n');
    status.textContent = setupBlock ? '已读取开战信息' : '请确认交战起因、参战双方和场景';
}

function render() {
    const isBoardVisible = Boolean(battle && setup.hidden);
    const isFullscreen = isBoardVisible && battle.boardMode === 'fullscreen';
    const canSend = battle?.session.view.phase === 'finished' && battle.handoff !== 'done';
    const sendLabel = battle?.handoff === 'posted' ? '重试生成战斗描述' : '确认并生成战斗描述';
    startButton.disabled = Boolean(job);
    resetButton.disabled = Boolean(job);
    fsResetButton.disabled = Boolean(job);
    sendButton.hidden = !canSend;
    sendButton.disabled = Boolean(job);
    sendButton.textContent = sendLabel;
    fsSendButton.hidden = !canSend;
    fsSendButton.disabled = Boolean(job);
    fsSendButton.textContent = battle?.handoff === 'posted' ? '✦ 重试生成描述' : '✦ 生成战斗描述';
    resumeButton.hidden = !battle || setup.hidden;
    if (battle?.frame) {
        battle.frame.hidden = !setup.hidden;
        try {
            const frameRoot = battle.frame.contentDocument?.documentElement;
            if (frameRoot) frameRoot.dataset.airpFullscreen = isFullscreen ? 'true' : 'false';
        } catch {
            // iframe 尚未就绪时由 board-bridge 初始化读取。
        }
    }
    board.hidden = !battle;
    fsHud.hidden = !isFullscreen;
    fsStatus.textContent = status.textContent;
    fsStatus.hidden = !status.textContent;
    if (!isFullscreen && fsMenuOpen) setFsMenuOpen(false);
    windowModeButton.hidden = !isBoardVisible;
    if (isBoardVisible) {
        dialog.dataset.boardMode = battle.boardMode;
        windowModeButton.textContent = battle.boardMode === 'fullscreen' ? '窗口模式' : '全屏棋盘';
    } else {
        delete dialog.dataset.boardMode;
    }
}

function showSetup() {
    setup.hidden = false;
    render();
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
    status.textContent = '';
    setupActivity.hidden = true;
    showSetup();
}

eventSource.on(eventTypes.CHAT_CHANGED, () => {
    const activeChat = chatKey();
    if (activeChat === owner) return;
    clearBattle();
    description.value = '';
    owner = activeChat;
    dialog.close();
});

function open() {
    if (chatKey() !== owner) {
        clearBattle();
        description.value = '';
        owner = chatKey();
    }
    if (!description.value) prefill();
    if (!apiKeyInput.value) setup.querySelector('details').open = true;
    if (!dialog.open) dialog.showModal();
}

function syncBattleButton(messageElement) {
    const block = messageElement.querySelector('.mes_block');
    if (!block) return;
    const button = block.querySelector('[data-airp-start-battle]');
    const messageIndex = Number(messageElement.getAttribute('mesid'));
    if (!readBattleSetup(context().chat[messageIndex])) {
        button?.remove();
    } else if (!button) {
        const start = document.createElement('button');
        start.type = 'button';
        start.className = 'menu_button airp-message-start';
        start.dataset.airpStartBattle = '';
        start.textContent = '开始战斗';
        block.append(start);
    }
}

if (chatElement) {
    chatElement.querySelectorAll('.mes[mesid]').forEach(syncBattleButton);
    new MutationObserver(records => {
        for (const { addedNodes } of records) {
            for (const node of addedNodes) {
                if (node instanceof Element && node.matches('.mes[mesid]')) syncBattleButton(node);
            }
        }
    }).observe(chatElement, { childList: true });

    for (const type of [eventTypes.CHARACTER_MESSAGE_RENDERED, eventTypes.MESSAGE_UPDATED, eventTypes.MESSAGE_SWIPED]) {
        eventSource.on(type, messageIndex => {
            const messageElement = chatElement.querySelector(`.mes[mesid="${Number(messageIndex)}"]`);
            if (messageElement) syncBattleButton(messageElement);
        });
    }
    chatElement.addEventListener('click', event => {
        const button = event.target.closest('[data-airp-start-battle]');
        if (!button || job) return;
        const messageIndex = Number(button.closest('.mes[mesid]').getAttribute('mesid'));
        if (!readBattleSetup(context().chat[messageIndex])) return;
        open();
        prefill(messageIndex);
        if (!setup.checkValidity()) {
            showSetup();
            setup.querySelector('details').open = true;
        }
        setup.requestSubmit();
    });
}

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
        openSetup: showSetup,
        isFullscreen: () => battle?.frame === frame && setup.hidden && battle.boardMode === 'fullscreen',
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
            if (battle?.frame === frame) render();
            return response;
        },
    };
    frame.src = asset('board.html').href;
    battle = { ...match, frame, controller, unsubscribe, handoff: 'new', boardMode: 'fullscreen' };
    setup.hidden = true;
    board.append(frame);
    render();
}

function createSetupActivityTracker() {
    const startedAt = performance.now();
    const steps = new Map();
    let thinking = '';
    setupActivity.hidden = false;
    setupStage.textContent = '开局 Agent 正在组装战斗…';
    setupTime.textContent = '0.0s';
    setupSteps.replaceChildren();
    setupThink.textContent = '';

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
        stop(hide = false) {
            clearInterval(timer);
            if (hide) setupActivity.hidden = true;
        },
    };
}

setup.addEventListener('submit', async event => {
    event.preventDefault();
    if (job) return;
    if (!chatKey() || chatKey() !== owner) {
        status.textContent = '请先打开一个酒馆聊天';
        return;
    }
    const input = new FormData(setup);
    if (battle && battle.handoff !== 'done' && !window.confirm('开始新的战斗会清除当前战斗记录，继续吗？')) return;
    clearBattle();
    const controller = new AbortController();
    job = controller;
    status.textContent = '开局 Agent 正在组装战斗…';
    const tracker = createSetupActivityTracker();
    render();
    try {
        loadRuntime ??= import('./runtime.bundle.js').catch(error => {
            loadRuntime = undefined;
            throw error;
        });
        const runtime = await loadRuntime;
        const match = await runtime.createBattle(description.value, {
            baseUrl: String(input.get('endpoint') ?? ''),
            apiKey: String(input.get('apiKey') ?? ''),
            model: String(input.get('model') ?? ''),
        }, controller.signal, tracker.onActivity);
        if (job !== controller || chatKey() !== owner) {
            await match.session.close();
            return;
        }
        tracker.stop(true);
        setStatusText('正在推进到玩家回合…');
        mountBattle(runtime, match, controller);
        await match.session.start();
        if (job === controller) setStatusText('');
    } catch (error) {
        tracker.stop(false);
        if (job === controller) setStatusText(error instanceof Error ? error.message : '开战失败');
    } finally {
        tracker.stop(false);
        if (job === controller) {
            job = undefined;
            render();
        }
    }
});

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
        status.textContent = '请处理聊天输入框中的草稿，或等待酒馆当前这一轮生成完成';
        return;
    }
    if (chat.onlineStatus === 'no_connection') {
        status.textContent = '请先连接酒馆当前聊天的叙事模型';
        return;
    }
    if (match.handoff === 'posted' && chat.chat.at(-1) !== match.postedMessage) {
        status.textContent = '聊天已有新消息，请在聊天中继续叙事';
        return;
    }

    const controller = new AbortController();
    job = controller;
    const start = chat.chat.length;
    const message = narrationInput(match.record());
    render();
    dialog.close();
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
        status.textContent = match.handoff === 'done' ? '战斗描述已生成' : '生成未完成，可以重试';
        render();
        if (match.handoff !== 'done' && !dialog.open) dialog.showModal();
    }
});

launcher.addEventListener('click', open);
dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
windowModeButton.addEventListener('click', () => {
    battle.boardMode = battle.boardMode === 'fullscreen' ? 'window' : 'fullscreen';
    render();
});
setup.querySelector('[data-prefill]').addEventListener('click', () => prefill());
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
board.querySelector('[data-download-log]').addEventListener('click', downloadBattleLog);
function confirmResetBattle() {
    if (battle?.handoff === 'done' || window.confirm('结束这场战斗并清除记录吗？')) clearBattle();
}
resetButton.addEventListener('click', confirmResetBattle);
resumeButton.addEventListener('click', () => {
    setup.hidden = true;
    render();
});

fsToggleButton.addEventListener('click', event => {
    event.stopPropagation();
    setFsMenuOpen(!fsMenuOpen);
});
fsWindowButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    if (!battle) return;
    battle.boardMode = 'window';
    render();
});
fsDownloadButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    downloadBattleLog();
});
fsCloseButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    dialog.close();
});
fsResetButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    confirmResetBattle();
});
fsSendButton.addEventListener('click', () => {
    setFsMenuOpen(false);
    sendButton.click();
});
dialog.addEventListener('pointerdown', event => {
    if (fsMenuOpen && !event.target.closest('[data-fs-hud]')) setFsMenuOpen(false);
});
dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && fsMenuOpen) {
        event.preventDefault();
        setFsMenuOpen(false);
    }
});
window.addEventListener('blur', () => {
    if (fsMenuOpen) setFsMenuOpen(false);
});
