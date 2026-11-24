import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createGoblinAmbush } from '../Battle/encounters/goblinAmbush.js';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import { createWorldAgent } from '../Agent/createWorldAgent.js';
import { buildAgentPrompt } from '../Agent/prompts/prompt.js';
import { buildEncounterContext, goblinAmbushTactics } from '../Agent/prompts/goblinAmbushPrompt.js';
import { simplifiedDndRules } from '../Agent/prompts/simplifiedDndRulesPrompt.js';
import { BattleSession } from './BattleSession.js';
import { getAgentStats, setAgentLog } from '../Agent/telemetry/aiMetrics.js';
import { AiCallLog } from '../Agent/telemetry/aiCallLog.js';
import { shutdownAgentRaindrop } from '../Agent/telemetry/raindrop.js';
import { finalReplyText, formatAiStats, narrativeState } from './chatPresentation.js';

export function renderEncounter(encounter: Encounter): string {
    const world = encounter.world;
    const symbols = ['W', 'M', 'G', 'A'];
    const lines = ['    ' + Array.from({ length: world.battleMap.width }, (_, x) => x).join(' ')];
    for (let y = 0; y < world.battleMap.height; y += 1) {
        const row: string[] = [];
        for (let x = 0; x < world.battleMap.width; x += 1) {
            const occupyingUnitIndex = world.units.findIndex(unit => unit.gridPosition.x === x && unit.gridPosition.y === y && unit.resources.HP!.current > 0);
            row.push(occupyingUnitIndex >= 0 ? symbols[occupyingUnitIndex]! : String(world.battleMap.grids[y]![x]!.height));
        }
        lines.push(`${y} | ${row.join(' ')}`);
    }
    lines.push('W=战士 M=法师 G=打手 A=弓手；数字仅表示格子高度。');
    const flow = new BattleFlow(world);
    lines.push(`第 ${world.battleState.round} 轮 / ${world.battleState.phase} / 当前角色 ${flow.currentUnitId ?? '无'}`);
    for (const [index, unit] of world.units.entries()) {
        const resources = Object.entries(unit.resources).map(([key, resource]) => `${key} ${resource.current}/${resource.max}`).join(' | ');
        const buffs = unit.buffInstance.map(buff => `${buff.name}(${buff.remainingRounds ?? '特殊'})`).join('、') || '无';
        lines.push(`${symbols[index]} ${unit.name} [${unit.id}] (${unit.gridPosition.x},${unit.gridPosition.y}) 高度 ${world.battleMap.grids[unit.gridPosition.y]![unit.gridPosition.x]!.height} | ${resources} | Buff: ${buffs}`);
    }
    return lines.join('\n');
}

function renderEncounterRules(encounter: Encounter): string {
    return buildAgentPrompt([simplifiedDndRules, buildEncounterContext(encounter)], 'text');
}

const help = [
    '直接聊天、询问或描述行动，例如：“现在谁最危险？”“靠近打手，砍他一剑。”“结束回合。”',
    '聊天和询问不消耗动作，也不会推进回合；你指挥战士和法师。',
    '/state 查看地图和状态；/skills 查看技能；/rules 查看规则；/stats 查看 AI 统计。',
    '/debug 切换详细日志；/help 查看帮助；/quit 退出。',
    '/continue 仅用于自动阶段暂停后继续；部分操作可能已执行，不会自动重放整条玩家指令。',
].join('\n');

// 运行四人战斗 CLI；预览模式不创建 Agent、不读取密钥、不请求模型。
export async function runBattleCli(args: readonly string[] = process.argv.slice(2)): Promise<void> {
    if (args.includes('--help')) {
        console.log('npm run battle：聊天式战斗；npm run battle:preview：离线预览；--debug 显示详细日志。\n' + help);
        return;
    }
    if (args.some(arg => arg !== '--preview' && arg !== '--debug')) throw new Error('不支持的启动参数，使用 --help 查看帮助');
    const encounter = createGoblinAmbush();
    if (args.includes('--preview')) {
        console.log(`\n${encounter.title}\n${renderEncounter(encounter)}\n`);
        console.log(renderEncounterRules(encounter));
        for (const unit of encounter.world.units) console.log(`${unit.name}技能：${unit.skills.map(skill => skill.name).join('、')}`);
        return;
    }
    await runInteractiveBattle(encounter, args.includes('--debug'));
}

type CliAction =
    | { kind: 'emptyInput' }
    | { kind: 'localCommandHandled' }
    | { kind: 'quit' }
    | { kind: 'continueCommand' }
    | { kind: 'playerInput'; text: string };

async function runInteractiveBattle(encounter: Encounter, startInDebugMode: boolean): Promise<void> {
    const battleInstructions = buildAgentPrompt([
        simplifiedDndRules,
        buildEncounterContext(encounter),
        goblinAmbushTactics,
    ]);
    const agent = createWorldAgent(encounter.world, battleInstructions);
    const log = new AiCallLog(undefined, () => ({
        round: encounter.world.battleState.round,
        phase: encounter.world.battleState.phase,
        currentUnitId: new BattleFlow(encounter.world).currentUnitId,
    }));
    const stopLogging = setAgentLog(agent, log);
    const session = new BattleSession(encounter, agent);
    const terminal = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) });
    const lines = terminal[Symbol.asyncIterator]();
    let quitting = false;
    let paused = false;
    let debug = startInDebugMode;
    let finalReply: string | undefined;
    let committedNarrations: string[] = [];
    let announcedTurnKey = '';
    const stop = () => {
        quitting = true;
        agent.abort();
        terminal.close();
    };
    terminal.on('SIGINT', stop);
    process.on('SIGINT', stop);
    const unsubscribe = agent.subscribe(handleAgentEvent);
    console.log(`\n${encounter.title}\n${encounter.openingNarration}`);
    console.log('你指挥战士和法师，可以直接聊天或描述行动。输入 /help 查看命令。');
    console.log(`日志：${log.path}`);
    try {
        while (!quitting && encounter.world.battleState.phase !== 'finished') {
            if (!paused && !session.needsPlayerInput) {
                await runStep();
                continue;
            }

            const inputAction = await readCliAction();
            if (inputAction.kind === 'quit') break;
            if (inputAction.kind === 'emptyInput' || inputAction.kind === 'localCommandHandled') continue;

            if (inputAction.kind === 'continueCommand') {
                paused = false;
                if (session.needsPlayerInput) {
                    console.log('当前角色由你指挥，请输入接下来的具体行动。');
                } else {
                    await runStep();
                }
                continue;
            }

            if (paused && !session.needsPlayerInput) {
                console.log('当前是自动阶段，请用 /continue 继续。');
                continue;
            }
            paused = false;
            await runStep(inputAction.text);
        }
        console.log(encounter.world.battleState.phase === 'finished'
            ? `\n战斗结束：${encounter.world.battleState.endReason}` : '\n已退出战斗，本次进度未保存。');
        console.log(formatAiStats(getAgentStats(agent)));
    } finally {
        stopLogging();
        unsubscribe();
        process.off('SIGINT', stop);
        terminal.off('SIGINT', stop);
        terminal.close();
        log.close(getAgentStats(agent));
        await shutdownAgentRaindrop(agent);
    }

    async function readCliAction(): Promise<CliAction> {
        if (!paused) {
            const currentUnitId = new BattleFlow(encounter.world).currentUnitId;
            const currentTurnKey = `${encounter.world.battleState.round}/${currentUnitId}`;
            if (announcedTurnKey !== currentTurnKey) {
                const currentUnit = encounter.world.units.find(unit => unit.id === currentUnitId);
                console.log(`\n轮到${currentUnit?.name}，你想怎么做？`);
                announcedTurnKey = currentTurnKey;
            }
        }
        stdout.write(paused ? '\n已暂停 > ' : '\n你 > ');
        const line = await lines.next();
        if (line.done || quitting) return { kind: 'quit' };

        const playerInput = line.value.trim();
        if (!playerInput) return { kind: 'emptyInput' };
        log.recordPlayerInput(playerInput);
        switch (playerInput) {
            case '/quit':
                return { kind: 'quit' };
            case '/continue':
                return { kind: 'continueCommand' };
            case '/help':
                console.log(help);
                break;
            case '/state':
                console.log(renderEncounter(encounter));
                break;
            case '/stats':
                console.log(formatAiStats(getAgentStats(agent)));
                break;
            case '/debug':
                debug = !debug;
                console.log(debug ? '详细日志已开启。' : '详细日志已关闭。');
                break;
            case '/rules':
                console.log(renderEncounterRules(encounter));
                break;
            case '/skills':
                for (const unit of encounter.world.units) {
                    console.log(`\n${unit.name}：`);
                    for (const skill of unit.skills) {
                        console.log(`${skill.name}：${skill.description}（${skill.cost}；${skill.range}）`);
                        for (const [label, description] of skill.effect) console.log(`  ${label}：${description}`);
                        for (const [label, description] of skill.specialRules) console.log(`  ${label}：${description}`);
                    }
                }
                break;
            default:
                if (!playerInput.startsWith('/')) return { kind: 'playerInput', text: playerInput };
                console.log('未知指令，输入 /help 查看帮助。');
        }
        return { kind: 'localCommandHandled' };
    }

    async function runStep(playerInput?: string): Promise<void> {
        try {
            const narrativeStateBeforeStep = narrativeState(encounter);
            const wasActing = encounter.world.battleState.phase === 'acting';
            finalReply = undefined;
            committedNarrations = [];
            const turnPhaseChanged = await session.step(playerInput);
            if (!quitting) {
                if (committedNarrations.length) console.log('\n' + committedNarrations.join('\n'));
                else if (finalReply && (playerInput !== undefined || wasActing || narrativeStateBeforeStep !== narrativeState(encounter))) console.log('\n' + finalReply);
                if (debug) console.log('\n' + renderEncounter(encounter));
            }
            if (!turnPhaseChanged && !session.needsPlayerInput) {
                paused = true;
                console.log('Agent 尚未推进当前阶段，已暂停；可检查状态后继续。');
            }
        } catch (error) {
            if (quitting) return;
            paused = true;
            if (committedNarrations.length) console.log('\n' + committedNarrations.join('\n'));
            console.error(error instanceof Error ? error.message : '本次请求失败');
            console.log('此前已提交的操作保留，失败操作已回滚；请用 /state 核对，继续时只处理尚未完成的部分。');
        }
    }

    function handleAgentEvent(event: AgentEvent): void {
        if (debug && event.type === 'tool_execution_start') console.log(`  → ${event.toolName}`);
        if (debug && event.type === 'tool_execution_end' && event.isError) console.log(`  ! ${event.toolName} 未执行成功`);
        if (event.type === 'tool_execution_end' && event.toolName === 'execute_operations' && !event.isError
            && event.result.details?.status === 'committed' && typeof event.result.details.narration === 'string') {
            committedNarrations.push(event.result.details.narration);
        }
        const finalText = finalReplyText(event);
        if (finalText) finalReply = finalText;
        if (debug && !finalText && event.type === 'message_end' && event.message.role === 'assistant') {
            for (const block of event.message.content) if (block.type === 'text' && block.text.trim()) console.log(block.text);
        }
    }
}
