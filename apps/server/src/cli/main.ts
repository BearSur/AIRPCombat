import { runBattleCli } from './battleCli.js';

try {
    await runBattleCli();
} catch (error) {
    console.error(error instanceof Error ? error.message : '战斗启动失败');
    process.exitCode = 1;
}
