import type { Unit } from '../../Battle/Unit/Unit.js';

export function isOpposingUnit(unit: Pick<Unit, 'teamId'>, viewerTeamId?: string): boolean {
    return viewerTeamId !== undefined && unit.teamId !== viewerTeamId;
}

export function injuryStatus(unit: Pick<Unit, 'resources'>): string {
    const hp = unit.resources.HP;
    if (!hp || hp.current <= 0) return '倒下';
    if (hp.current >= hp.max) return '完好';
    if (hp.current > hp.max / 2) return '轻伤';
    if (hp.current > hp.max / 4) return '重伤';
    return '濒死';
}

export function publicUnitView(unit: Unit) {
    return {
        id: unit.id, name: unit.name, teamId: unit.teamId, gridPosition: unit.gridPosition,
        equipments: unit.equipments.filter(item => item.isEquipped).map(item => item.name),
        buffs: unit.buffInstance.filter(buff => buff.remainingRounds !== 0).map(buff => buff.name),
        injuryStatus: injuryStatus(unit),
    };
}
