import { runBattleCli } from './battleCli.js';

// CLI 入口，异常仅影响退出码，不自动重新执行战斗操作。
try {
    await runBattleCli();
} catch (error) {
    console.error(error instanceof Error ? error.message : '战斗启动失败');
    process.exitCode = 1;
}
