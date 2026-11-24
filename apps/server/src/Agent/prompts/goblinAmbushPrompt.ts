import type { Encounter } from '../../Battle/encounters/goblinAmbush.js';
import type { PromptGroup } from './prompt.js';

export function buildEncounterContext(encounter: Encounter): PromptGroup {
    const unitDescriptions = encounter.world.units.map(unit => {
        const controller = encounter.playerUnitIds.includes(unit.id) ? '玩家' : '电脑';
        const armorClass = encounter.armorClassByUnitId[unit.id];
        return `${unit.name} [${unit.id}]，阵营 ${unit.teamId}，由${controller}控制，AC ${armorClass ?? '未设定'}。`;
    });

    return {
        id: 'encounter',
        name: '遭遇战信息',
        enabled: true,
        content: [
            {
                id: 'setup',
                name: '初始配置',
                enabled: true,
                content: [
                    encounter.openingNarration,
                    `固定行动顺序：${encounter.turnOrder.join(' → ')}。`,
                    ...unitDescriptions,
                    '双方均知道地图、阵营和角色位置。地图格子只记录高度，没有墙体、障碍或掩体。',
                ].join('\n'),
            },
        ],
    };
}

export const goblinAmbushTactics: PromptGroup = {
    id: 'npc_tactics',
    name: '哥布林行动策略',
    enabled: true,
    content: [
        {
            id: 'target_priority',
            name: '目标选择',
            enabled: true,
            content: [
                '哥布林打手优先接近并攻击法师。无法接近法师时，攻击可达的战士。',
                '哥布林弓手优先射击法师。被贴身时用 MOVE 拉开距离，无合法攻击时可以放弃动作。',
            ].join('\n'),
        },
    ],
};
