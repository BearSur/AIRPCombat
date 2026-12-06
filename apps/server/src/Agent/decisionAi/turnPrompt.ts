import type { DecisionAgentSpec } from '../../Battle/encounters/Encounter.js';
import type { Unit } from '../../Battle/Unit/Unit.js';
import type { BattleSpeech } from './types.js';

export function formatDecisionAgentProfileBlock(spec: DecisionAgentSpec, units: readonly Pick<Unit, 'id' | 'name'>[] = []): string {
    const { profile } = spec;
    const names = spec.unitIds.map(id => {
        const unit = units.find(candidate => candidate.id === id);
        return unit ? `${unit.name}（${id}）` : id;
    });
    return [
        `角色：${spec.name}`, `管辖单位：${names.join('、')}`,
        profile?.persona && `性格：${profile.persona}`,
        profile?.battleGoal && `战斗意图：${profile.battleGoal}`,
        profile?.relationships?.length && `特别关系：${profile.relationships.join('；')}`,
        profile?.catchphrases?.length && `常用语：${profile.catchphrases.join('；')}`,
    ].filter(Boolean).join('\n');
}

export function buildDecisionTurnPrompt(input: {
    round: number;
    activeUnit: Pick<Unit, 'id' | 'name' | 'gridPosition' | 'resources' | 'buffInstance'>;
    recentNarrations: readonly string[];
    recentSpeeches: readonly BattleSpeech[];
    isFirstTurn: boolean;
}): string {
    const unit = input.activeUnit;
    const resources = ['HP', 'MP', 'SP', 'ACTION', 'BONUS_ACTION', 'MOVE'].map(key => {
        const value = unit.resources[key];
        return value && `${key} ${value.current}/${value.max}`;
    }).filter(Boolean);
    const buffs = unit.buffInstance.filter(buff => buff.remainingRounds !== 0).map(buff => buff.name);
    return [
        `第 ${input.round} 轮${input.isFirstTurn ? '（首次行动）' : ''}：${unit.name}（${unit.id}）行动。`,
        `位置：(${unit.gridPosition.x}, ${unit.gridPosition.y})　${resources.join('　')}`,
        `状态：${buffs.join('、') || '无'}`,
        '新增战报', ...input.recentNarrations.slice(-20),
        '公开台词', ...input.recentSpeeches.slice(-12).map(s => `第${s.round}轮 ${s.unitName}（${s.unitId}，${s.tone}）：${s.text}`),
    ].join('\n');
}
