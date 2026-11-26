import type { Encounter } from '../../Battle/encounters/Encounter.js';
import { battleAgentPrompt } from './battleAgentPrompt.js';
import { combatRulesPrompt } from './combatRulesPrompt.js';

export function buildBattleSystemPrompt(battleContext: Encounter | string = ''): string {
    const sections = typeof battleContext === 'string'
        ? [battleAgentPrompt, battleContext]
        : [battleAgentPrompt, combatRulesPrompt, buildEncounterContext(battleContext)];
    return sections.filter(Boolean).join('\n\n');
}

function buildEncounterContext(encounter: Encounter): string {
    const { title, scene, world, playerUnitIds, turnOrder } = encounter;
    const roster = world.units.map(unit => ({
        id: unit.id,
        name: unit.name,
        teamId: unit.teamId,
        controller: playerUnitIds.includes(unit.id) ? 'player' : 'agent',
    }));
    return `## 本场遭遇

战斗和行动顺序已由开局配置初始化。根据当前阶段继续结算。由玩家决定其控制角色的行动，你负责其余角色。按角色阵营区分友敌。
每次裁定技能都读取实际角色的技能定义。使用技能自身的命中、费用、效果与特例，通用流程和默认判定按基础战斗规则执行。
以下场景字段提供叙事背景。

${JSON.stringify({ title, scene, turnOrder, roster })}`;
}
