import {BattleMap} from "./World/BattleMap.js";
import {GridPosition} from "./World/GridPosition.js";
import {Unit} from "./Unit/Unit.js";
import {World} from "./World/World.js";
import { createWorldAgent } from '../agent/createWorldAgent.js';

const battleMap = new BattleMap(10,8);
const world = new World(battleMap);
const hero = new Unit({
    id: world.idGenerator.next('unit'),
    name: '勇者',
    HP: 100,
    MP: 100,
    SP: 2100,
    maxHP: 100,
    maxMP: 100,
    maxSP: 2100,
    gridPosition: new GridPosition(1, 2),
});
const goblin = new Unit({
    id: world.idGenerator.next('unit'),
    name: '哥布林',
    HP: 50,
    MP: 50,
    SP: 50,
    maxHP: 50,
    maxMP: 50,
    maxSP: 50,
    gridPosition: new GridPosition(5, 3),
});

world.units.push(hero);
world.units.push(goblin);

const agent = createWorldAgent(world);

// 监听 Agent 的运行过程。
agent.subscribe((event) => {
    if (event.type === 'tool_execution_start') {
        console.log('正在调用工具：', event.toolName);
    }

    if (event.type === 'tool_execution_end') {
        console.log('工具执行结束，是否失败：', event.isError);
    }

    if (event.type === 'message_end') {
        const message = event.message;

        if (message.role === 'assistant') {
            for (const block of message.content) {
                if (block.type === 'text') {
                    console.log('模型回答：', block.text);
                }
            }
        }
    }
});

// 真正开始请求模型，并等待整个调用过程结束。
await agent.prompt('把勇者（ID：' + hero.id + '）移动到 (3, 4)，然后读取世界状态确认位置。');

if (agent.state.errorMessage) {
    console.error('Agent 运行失败：', agent.state.errorMessage);
}
