const bridge = window.frameElement?.airpBattle;
const subscribeBattleStream = listener => bridge?.subscribe?.(listener);
const fetch = (path, options) => path === '/api/battle' || path === '/api/battle/action'
    ? bridge.request(path, options)
    : window.fetch(path, options);

if (bridge?.isFullscreen?.()) {
    document.documentElement.dataset.airpFullscreen = 'true';
}

document.addEventListener('pointerdown', () => {
    bridge?.closeMenu?.();
});

document.addEventListener('click', event => {
    if (event.target.closest('a[href="/battle-setup.html"]')) {
        event.preventDefault();
        bridge.openSetup();
    }
});
