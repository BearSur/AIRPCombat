const bridge = window.frameElement?.airpBattle;
const fetch = (path, options) => path === '/api/battle' || path === '/api/battle/action'
    ? bridge.request(path, options)
    : window.fetch(path, options);

document.addEventListener('click', event => {
    if (event.target.closest('a[href="/battle-setup.html"]')) {
        event.preventDefault();
        bridge.openSetup();
    }
});
