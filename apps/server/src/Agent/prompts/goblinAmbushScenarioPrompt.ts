import type { Encounter } from '../../Battle/encounters/goblinAmbush.js';
import { combatRulesPrompt } from './combatRulesPrompt.js';
import { buildAgentPrompt } from './prompt.js';

export function buildGoblinAmbushScenarioPrompt(encounter: Encounter): string {
    const { world, turnOrder } = encounter;
    const armorClasses = world.units.map(unit => `${unit.name}=${unit.stats.armorClass}`).join('，');
    const baseSpeeds = world.units.map(unit => `${unit.name}=${unit.stats.speedCells}`).join('，');
    return buildAgentPrompt([
        {
            id: 'encounter_scenario',
            name: '哥布林伏击',
            enabled: true,
            content: [
                {
                    id: 'setup',
                    name: '遭遇设定',
                    enabled: true,
                    content: `
## 遭遇设定

两位冒险者发现了营地旁高台上的哥布林弓手，哥布林打手从前方迎了上来。玩家指挥冒险者（adventurers），你负责决定哥布林（goblins）的行动。双方都知道地图、各角色的阵营和位置。地图的地形属性只有 height，本场没有墙体、障碍或掩体。

- 固定行动顺序：${turnOrder.join(' → ')}。
- 角色基础 AC 为 ${armorClasses}。
- 角色基础移动速度（格）为 ${baseSpeeds}。
                    `.trim()
                },
                {
                    id: 'enemy_behavior',
                    name: '敌方行动',
                    enabled: true,
                    content: `
## 敌方行动

在哥布林的 acting 阶段，打手优先接近并攻击法师。无法接近法师时，如果能打到战士，就改为攻击战士。弓手优先射击法师，被贴身时利用 MOVE 拉开距离。

如果没有合法的攻击，哥布林可以放弃动作。
                    `.trim()
                },
            ],
        },
    ]);
}

export function buildGoblinAmbushPrompt(encounter: Encounter): string {
    return [combatRulesPrompt, buildGoblinAmbushScenarioPrompt(encounter)].join('\n\n');
}
