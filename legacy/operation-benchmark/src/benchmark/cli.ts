// Operation Benchmark 的独立命令入口。
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listScenes, loadScene, publicScript } from './fixtures/index.js';
import { inspectRun, replayRun } from './log/inspectRun.js';
import { PROTOCOLS, type ProtocolId } from './types.js';
import { runBenchmark } from './runner/runBenchmark.js';

// 默认日志目录，位于本实验归档目录 logs/benchmark。
export function defaultLogRoot(): string {
    return fileURLToPath(new URL('../../logs/benchmark', import.meta.url));
}

// 解析命令行并执行。
export async function main(argv: string[]): Promise<number> {
    const [command, ...rest] = argv;
    const flags = readFlags(rest);
    if (command === 'list') {
        for (const scene of listScenes()) console.log(scene.sceneId + '\t' + scene.instructions.length + ' 条指令\t' + scene.operations.length + ' 个操作');
        console.log('T7-F\t离线故障注入，不请求模型');
        return 0;
    }
    if (command === 'validate-fixtures') {
        for (const scene of listScenes()) {
            const visible = JSON.stringify(publicScript(scene));
            if (visible.includes('ORACLE_DO_NOT_SEND') || scene.dice.some(die => visible.includes(JSON.stringify(die.rolls)))) {
                throw new Error(scene.sceneId + ' 的模型视图混入了裁判数据');
            }
            console.log(scene.sceneId + ' 指令 ' + scene.instructions.length + '，操作 ' + scene.operations.length + '，投骰 ' + scene.dice.length);
        }
        console.log('fixture 校验通过');
        return 0;
    }
    if (command === 'dry-run') {
        const scene = loadScene(required(flags, 'scene'));
        const protocols = flags.protocol === 'all' || !flags.protocol ? PROTOCOLS : [requiredProtocol(flags.protocol)];
        for (const protocol of protocols) {
            const report = await runBenchmark({ scene, protocol, repeat: 1, logRoot: flags['log-dir'] ?? defaultLogRoot(), live: false, limits: limits(flags) });
            console.log(protocol + ' ' + report.status + ' ' + report.directory + ' 真实请求 ' + report.requests);
            if (report.status !== 'success') return 1;
        }
        return 0;
    }
    if (command === 'run') {
        if (!process.env.DEEPSEEK_API_KEY) {
            console.error('未完成真实测试：缺少环境变量 DEEPSEEK_API_KEY');
            return 2;
        }
        const scene = loadScene(required(flags, 'scene'));
        const protocol = requiredProtocol(flags.protocol ?? 'single');
        const repeat = Number(flags.repeat ?? '1');
        if (repeat !== 1) throw new Error('本入口一次只跑 repeat=1');
        mkdirSync(dirname(defaultLogRoot()), { recursive: true });
        const report = await runBenchmark({ scene, protocol, repeat, logRoot: flags['log-dir'] ?? defaultLogRoot(), live: true, limits: limits(flags) });
        console.log(report.runId);
        console.log(report.directory);
        console.log(report.status + ' 真实请求 ' + report.requests);
        return report.status === 'success' ? 0 : 1;
    }
    if (command === 'inspect' || command === 'replay') {
        const runId = required(flags, 'run');
        const root = flags['log-dir'] ?? defaultLogRoot();
        if (command === 'inspect') {
            const result = inspectRun(root, runId);
            console.log(result.directory);
            console.log(JSON.stringify({ status: result.report.status, failure: result.report.failure, requests: result.report.requests }, null, 2));
            return 0;
        }
        const result = replayRun(root, runId);
        console.log('重放提交 ' + result.committed.length + ' 个操作，快照' + (result.matched ? '一致' : '不一致'));
        return result.matched ? 0 : 1;
    }
    console.log('用法: benchmark list | validate-fixtures | dry-run --scene G1 --protocol all | run --scene G1 --protocol single --repeat 1 | inspect --run <id> | replay --run <id>');
    return command ? 1 : 0;
}

// 读取 --key value 形式的参数。
function readFlags(args: string[]): Record<string, string> {
    const flags: Record<string, string> = {};
    for (let index = 0; index < args.length; index += 1) {
        const key = args[index];
        if (key?.startsWith('--')) flags[key.slice(2)] = args[index + 1] ?? 'true';
        if (key?.startsWith('--')) index += 1;
    }
    return flags;
}

// 读取必填参数。
function required(flags: Record<string, string>, key: string): string {
    const value = flags[key];
    if (!value) throw new Error('缺少 --' + key);
    return value;
}

// 校验协议名。
function requiredProtocol(value: string): ProtocolId {
    if (value !== 'batch' && value !== 'boundary' && value !== 'single') throw new Error('未知协议：' + value);
    return value;
}

// 限额，避免无限模型循环。
function limits(flags: Record<string, string>): { maxRequests: number; maxOutputTokens: number; timeoutMs: number } {
    return {
        maxRequests: Number(flags['max-requests'] ?? 40),
        maxOutputTokens: Number(flags['max-output'] ?? 32768),
        timeoutMs: Number(flags['timeout-ms'] ?? 240000),
    };
}

// 直接执行时进入命令。
if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) {
    main(process.argv.slice(2)).then(code => process.exit(code), error => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
