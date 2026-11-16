import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { BattleFlow } from '../Battle/BattleFlow.js';
import { createGoblinAmbush } from '../Battle/encounters/goblinAmbush.js';
import type { Encounter } from '../Battle/encounters/goblinAmbush.js';
import { createWorldAgent } from '../agent/createWorldAgent.js';
import { BattleSession } from './BattleSession.js';

// 将高度与角色位置渲染为终端地图，不引入其他地形字段。
export function renderEncounter(encounter: Encounter): string {
    const world = encounter.world;
    const symbols = ['W', 'M', 'G', 'A'];
    const lines = ['    ' + Array.from({ length: world.battleMap.width }, (_, x) => x).join(' ')];
    for (let y = 0; y < world.battleMap.height; y += 1) {
        const row: string[] = [];
        for (let x = 0; x < world.battleMap.width; x += 1) {
            const index = world.units.findIndex(unit => unit.gridPosition.x === x && unit.gridPosition.y === y && unit.resources.HP!.current > 0);
            row.push(index >= 0 ? symbols[index]! : String(world.battleMap.grids[y]![x]!.height));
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

// 显示交互指令；战斗行动直接用自然语言描述。
const help = [
    '你指挥战士和法师，Agent 控制两只哥布林并结算规则。',
    '行动示例：移动到 (4,4)，然后用长剑攻击哥布林打手，结束回合。',
    '也可以分条输入：移动到 (3,3) / 用火焰术攻击哥布林弓手 / 结束回合。',
    '/state 查看地图和状态；/skills 查看技能；/rules 查看规则；/help 查看帮助；/quit 退出。',
    '/continue 仅用于自动阶段暂停后继续；部分操作可能已执行，不会自动重放整条玩家指令。',
].join('\n');

// 运行四人战斗 CLI；预览模式不创建 Agent、不读取密钥、不请求模型。
export async function runBattleCli(args: readonly string[] = process.argv.slice(2)): Promise<void> {
    if (args.includes('--help')) {
        console.log('npm run battle：交互战斗；npm run battle:preview：离线预览地图和角色。\n' + help);
        return;
    }
    if (args.some(arg => arg !== '--preview')) throw new Error('不支持的启动参数，使用 --help 查看帮助');
    const encounter = createGoblinAmbush();
    console.log(`\n${encounter.title}\n${renderEncounter(encounter)}\n`);
    if (args.includes('--preview')) {
        console.log(encounter.rules);
        for (const unit of encounter.world.units) console.log(`${unit.name}技能：${unit.skills.map(skill => skill.name).join('、')}`);
        return;
    }
    const agent = createWorldAgent(encounter.world, encounter.rules);
    const session = new BattleSession(encounter, agent);
    const terminal = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) });
    const lines = terminal[Symbol.asyncIterator]();
    let quitting = false;
    let paused = false;
    // 中断同时取消模型请求和终端输入。
    const stop = () => {
        quitting = true;
        agent.abort();
        terminal.close();
    };
    terminal.on('SIGINT', stop);
    process.on('SIGINT', stop);
    // 输出实际工具调用和 Agent 最终说明，便于核对数据确实被修改。
    const unsubscribe = agent.subscribe(event => {
        if (event.type === 'tool_execution_start') console.log(`  → ${event.toolName}`);
        if (event.type === 'tool_execution_end' && event.isError) console.log(`  ! ${event.toolName} 未执行成功`);
        if (event.type === 'message_end' && event.message.role === 'assistant') {
            for (const block of event.message.content) if (block.type === 'text' && block.text.trim()) console.log(block.text);
        }
    });
    console.log(help);
    try {
        while (!quitting && encounter.world.battleState.phase !== 'finished') {
            let input: string | undefined;
            if (session.needsPlayerInput || paused) {
                const unitId = new BattleFlow(encounter.world).currentUnitId;
                const unit = encounter.world.units.find(candidate => candidate.id === unitId);
                stdout.write(paused ? '\n已暂停，请查看状态或输入 /continue > ' : `\n${unit?.name} [${unitId}] > `);
                const line = await lines.next();
                if (line.done || quitting) break;
                input = line.value.trim();
                if (!input) continue;
                if (input === '/quit') break;
                if (input === '/help') { console.log(help); continue; }
                if (input === '/state') { console.log(renderEncounter(encounter)); continue; }
                if (input === '/rules') { console.log(encounter.rules); continue; }
                if (input === '/skills') {
                    for (const candidate of encounter.world.units) console.log(candidate.name, JSON.stringify(candidate.skills, null, 2));
                    continue;
                }
                if (input === '/continue') {
                    paused = false;
                    if (session.needsPlayerInput) { console.log('当前角色由你指挥，请输入接下来的具体行动。'); continue; }
                    input = undefined;
                } else if (input.startsWith('/')) { console.log('未知指令，输入 /help 查看帮助。'); continue; }
                else if (paused && !session.needsPlayerInput) { console.log('当前是自动阶段，请用 /continue 继续。'); continue; }
                paused = false;
            }
            try {
                const progressed = await session.step(input);
                if (!quitting) console.log('\n' + renderEncounter(encounter));
                if (!progressed && !session.needsPlayerInput) {
                    paused = true;
                    console.log('Agent 尚未推进当前阶段，已暂停；可检查状态后继续。');
                }
            } catch (error) {
                if (quitting) break;
                paused = true;
                console.error(error instanceof Error ? error.message : '本次请求失败');
                console.log('已执行的修改保留，请用 /state 核对；继续时只处理尚未完成的部分。');
            }
        }
        console.log(encounter.world.battleState.phase === 'finished'
            ? `\n战斗结束：${encounter.world.battleState.endReason}` : '\n已退出战斗，本次进度未保存。');
    } finally {
        unsubscribe();
        process.off('SIGINT', stop);
        terminal.off('SIGINT', stop);
        terminal.close();
    }
}
