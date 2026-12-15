const getBridge = () => (typeof window !== 'undefined' ? window.frameElement?.airpBattle : null);

export function apiFetch(path, options) {
  const bridge = getBridge();
  if (bridge && (path === '/api/battle' || path === '/api/battle/action')) {
    return bridge.request(path, options);
  }
  return globalThis.fetch(path, options);
}

export function subscribeBattleStream(listener) {
  const bridge = getBridge();
  if (typeof bridge?.subscribe === 'function') {
    bridge.subscribe(listener);
    return;
  }
  if (typeof EventSource !== 'function') return;
  try {
    const source = new EventSource('/api/battle/stream');
    source.onmessage = message => {
      try {
        listener(JSON.parse(message.data));
      } catch {
        // 忽略格式异常帧。
      }
    };
  } catch {
    // 浏览器不支持或离线环境下静默退回普通轮询。
  }
}

export function isHostEmbedded() {
  return Boolean(getBridge());
}

export function syncHostToolbarOffset(offset) {
  const bridge = getBridge();
  bridge?.setToolbarOffset?.(offset);
}

export function registerHostActions(actions) {
  const bridge = getBridge();
  bridge?.registerBoardActions?.(actions);
}

export function notifyHostAssistantHidden(hidden) {
  const bridge = getBridge();
  bridge?.onAssistantHiddenChange?.(Boolean(hidden));
}

export function downloadHostBattleLog() {
  const bridge = getBridge();
  if (typeof bridge?.downloadLog !== 'function') return false;
  bridge.downloadLog();
  return true;
}

export function sendHostBattleResult() {
  const bridge = getBridge();
  if (typeof bridge?.sendResult !== 'function') return false;
  bridge.sendResult();
  return true;
}

export function getHostHandoffState() {
  const bridge = getBridge();
  return typeof bridge?.getHandoffState === 'function' ? bridge.getHandoffState() : null;
}

export function initHostBridge() {
  const bridge = getBridge();
  if (!bridge || typeof document === 'undefined') return;
  if (bridge.isFullscreen?.()) {
    document.documentElement.dataset.airpFullscreen = 'true';
  }
  document.addEventListener('pointerdown', () => {
    bridge.closeMenu?.();
  });
  document.addEventListener('click', event => {
    if (event.target.closest?.('a[href="/battle-setup.html"]')) {
      event.preventDefault();
      bridge.openSetup();
    }
  });
}
