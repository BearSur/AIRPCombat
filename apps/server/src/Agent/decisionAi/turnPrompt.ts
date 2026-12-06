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

export function buildDecisionReactionPrompt(input: {
    round: number;
    targetUnits: readonly Pick<Unit, 'id' | 'name' | 'gridPosition' | 'resources' | 'buffInstance'>[];
    event: string;
    recentNarrations: readonly string[];
    recentSpeeches: readonly BattleSpeech[];
    isFirstContact: boolean;
}): string {
    const unitLines = input.targetUnits.map(unit => {
        const hp = unit.resources.HP;
        const hpText = hp ? `HP ${hp.current}/${hp.max}` : '';
        const buffs = unit.buffInstance.filter(buff => buff.remainingRounds !== 0).map(buff => buff.name).join('、') || '无';
        return `- ${unit.name}（${unit.id}）：位置 (${unit.gridPosition.x}, ${unit.gridPosition.y}) ${hpText} 状态：${buffs}`;
    });
    return [
        `第 ${input.round} 轮【回合外即时回话/表态】${input.isFirstContact ? '（首次露面）' : ''}：当前并非你的行动回合，不可移动或出招，仅作临场语言/态度反应。`,
        `触发事件：${input.event}`,
        '本组被波及单位', ...unitLines,
        ...(input.recentNarrations.length ? ['新增战报', ...input.recentNarrations.slice(-12)] : []),
        ...(input.recentSpeeches.length ? ['公开台词', ...input.recentSpeeches.slice(-8).map(s => `第${s.round}轮 ${s.unitName}（${s.unitId}，${s.tone}）：${s.text}`)] : []),
        '若要回应，按角色发声设定调用 speak 发 1 句短台词、异语或极短拟声吼叫（不会说人话的角色切勿硬说人话，可顺带填写 attitude 标明中文态度）；若选择沉默不语，则不要调用 speak，只回复一句极短的态度说明。',
    ].join('\n');
}
