import { createBattleWebServer } from './battleWebServer.js';

const host = '127.0.0.1';
const port = 8787;

const server = createBattleWebServer();
server.on('error', error => {
    console.error('战斗页启动失败：' + error.message);
    process.exitCode = 1;
});
const stop = () => server.close();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
server.once('close', () => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
});
server.listen(port, host, () => {
    console.log('战斗页：http://' + host + ':' + port + '/');
});
