import { createBattleWebServer } from './battleWebServer.js';

const host = '127.0.0.1';
const port = 8787;

const server = createBattleWebServer();
server.on('error', error => {
    console.error('战斗页启动失败：' + error.message);
    process.exitCode = 1;
});
server.listen(port, host, () => {
    console.log('战斗页：http://' + host + ':' + port + '/');
});
