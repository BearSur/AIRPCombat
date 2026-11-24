import {BattleMap} from "./World/BattleMap.js";
import {GridPosition} from "./World/GridPosition.js";
import {Unit} from "./Unit/Unit.js";
import {World} from "./World/World.js";
import { createWorldAgent } from '../Agent/createWorldAgent.js';
import { shutdownAgentRaindrop } from '../Agent/telemetry/raindrop.js';

const battleMap = new BattleMap(10,8);
const world = new World(battleMap);
const hero = new Unit({
    id: world.idGenerator.next('unit'),
    name: '勇者',
    stats: { strength: 14, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 10, charisma: 10, armorClass: 14, speedCells: 4 },
    resources: {
        HP: { name: '生命值', current: 100, max: 100 },
        MP: { name: '魔力', current: 100, max: 100 },
        SP: { name: '体力', current: 2100, max: 2100 },
    },
    gridPosition: new GridPosition(1, 2),
});
const goblin = new Unit({
    id: world.idGenerator.next('unit'),
    name: '哥布林',
    stats: { strength: 8, dexterity: 14, constitution: 10, intelligence: 8, wisdom: 10, charisma: 8, armorClass: 12, speedCells: 4 },
    resources: {
        HP: { name: '生命值', current: 50, max: 50 },
        MP: { name: '魔力', current: 50, max: 50 },
        SP: { name: '体力', current: 50, max: 50 },
    },
    gridPosition: new GridPosition(5, 3),
});

world.units.push(hero);
world.units.push(goblin);

const agent = createWorldAgent(world);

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

try {
    await agent.prompt('把勇者（ID：' + hero.id + '）移动到 (3, 4)，然后读取世界状态确认位置。');
    if (agent.state.errorMessage) {
        console.error('Agent 运行失败：', agent.state.errorMessage);
    }
} finally {
    await shutdownAgentRaindrop(agent);
}
