import { collectAreaTerrainFacts, describeProp } from '../Battle/terrain/index.js';
import { getMaxTargets, isDirectionalTargeting, resolveActionTargeting } from '../Battle/Unit/targeting.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { findUnitsInArea, getAreaCoveredCells, getCellHeight } from '../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import { WebBattleError, type ActionTarget } from './battleAction.js';

function formatAreaCoverage(
    world: World,
    actorPos: GridCoord2D,
    targetPos: GridCoord2D,
    targeting: Extract<ActionTargeting, { mode: 'area' | 'self' }>,
): string {
    const coveredCells = getAreaCoveredCells(world.battleMap, actorPos, targetPos, targeting);
    const coveredUnits = findUnitsInArea(world, actorPos, targetPos, targeting, { coveredCells });
    const { coveredProps, coveredSurfaces } = collectAreaTerrainFacts(world, coveredCells);
    const unitSummary = coveredUnits.length > 0
        ? coveredUnits
            .map(({ unit, distance, height }) =>
                `${unit.name}（${unit.id}，位置 (${unit.gridPosition.x}, ${unit.gridPosition.y})，高度 ${height}，3D 距离 ${distance}）`)
            .join('、')
        : '无';
    const sections = [`范围内的存活单位：${unitSummary}`];
    if (coveredProps.length) {
        const props = coveredProps.map(({ name, id, position, hp, category, blocksMovement, blocksLineOfSight, rules }) => {
            const details = [id, `位置 (${position.x}, ${position.y})`, category, hp && `HP ${hp.current}/${hp.max}`,
                blocksMovement && '阻挡移动', blocksLineOfSight && '阻挡视线', rules];
            return `${name}（${details.filter(Boolean).join('，')}）`;
        });
        sections.push('范围内场景物件：' + props.join('、'));
    }
    if (coveredSurfaces.length) sections.push('范围内地表：' + coveredSurfaces.map(
        s => `${s.name}（${[s.id, `覆盖 ${s.overlapCount} 格`, s.blocksLineOfSight && '阻挡视线', s.rules].filter(Boolean).join('，')}）`).join('、'));
    const { radius, shape = 'circle' } = targeting;
    if (targeting.mode === 'area' && isDirectionalTargeting(targeting)) {
        const start = targeting.origin === 'target' ? targetPos : actorPos;
        const startSource = targeting.origin === 'target' ? '目标点延伸' : '自身出发';
        const startHeight = getCellHeight(world.battleMap, start.x, start.y);
        let shapeDescription: string;
        if (shape === 'line') {
            shapeDescription = `长度 ${radius} 格、宽度 ${targeting.width ?? 1} 格的直线`;
        } else {
            const name = shape === 'cone' ? '锥形' : '扇形';
            const angle = targeting.angleDegrees ?? (shape === 'cone' ? 60 : 90);
            shapeDescription = `半径 ${radius} 格、角度 ${angle}° 的${name}`;
        }
        return `起点为${startSource}：位置 (${start.x}, ${start.y})（高度 ${startHeight}），3D 1-2-1 ${shapeDescription}${sections.join('；')}。`;
    }
    const center = targeting.mode === 'self' ? actorPos : targetPos;
    const centerHeight = getCellHeight(world.battleMap, center.x, center.y);
    const shapeDescription = shape === 'ring'
        ? `内半径 ${targeting.innerRadius ?? 1} 格、外半径 ${radius} 格的环形`
        : `半径 ${radius} 格`;
    return `中心位置 (${center.x}, ${center.y})（高度 ${centerHeight}），3D 1-2-1 ${shapeDescription}${sections.join('；')}。`;
}

// 按首次选中顺序列出目标，重复选靶时为每个目标保留选中次数。
function formatDiscreteTargets<T>(
    targets: readonly T[],
    targeting: Extract<ActionTargeting, { mode: 'unit' | 'cell' }>,
    keyOf: (target: T) => string,
    describe: (target: T) => string,
): string {
    const maxTargets = getMaxTargets(targeting);
    if (targets.length < 1 || targets.length > maxTargets) {
        throw new WebBattleError(400, `该技能或物品必须选择 1 至 ${maxTargets} 个目标`);
    }
    const counts = new Map<string, { target: T; count: number }>();
    for (const target of targets) {
        const key = keyOf(target);
        const existing = counts.get(key);
        if (existing) {
            if (!targeting.allowDuplicate) throw new WebBattleError(400, '该技能不能重复选择同一目标');
            existing.count++;
        } else {
            counts.set(key, { target, count: 1 });
        }
    }
    const hasDuplicates = counts.size < targets.length;
    return Array.from(counts.values(), ({ target, count }) =>
        describe(target) + (hasDuplicates ? `×${count}` : ''),
    ).join('、');
}

export function resolveActionTargetDescription(
    world: World,
    currentUnit: Unit,
    rawTargeting: ActionTargeting | undefined,
    target: ActionTarget,
): { targetPhrase: string; radiusClause: string } {
    const targeting = resolveActionTargeting(rawTargeting);
    const actorPos = currentUnit.gridPosition;

    const assertCellInBounds = (x: number, y: number) => {
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0 || x >= world.battleMap.width || y >= world.battleMap.height) {
            throw new WebBattleError(400, '目标坐标超出地图范围');
        }
    };
    const assertLivingUnit = (unitId: string): Unit => {
        const targetUnit = world.units.find(unit => unit.id === unitId);
        if (!targetUnit || (targetUnit.resources.HP?.current ?? 0) <= 0) {
            throw new WebBattleError(400, '目标单位不存在或已倒下');
        }
        return targetUnit;
    };

    if (targeting.mode === 'self') {
        if (target.kind !== 'self' && !(target.kind === 'unit' && target.unitId === currentUnit.id)) {
            throw new WebBattleError(400, '该技能或物品只能对自身使用');
        }
        const radiusClause = targeting.radius === undefined
            ? ''
            : formatAreaCoverage(world, actorPos, actorPos, targeting);
        return { targetPhrase: '对自身', radiusClause };
    }

    if (target.kind === 'prop') {
        const prop = world.terrain.props.find(entry => entry.id === target.propId);
        if (!prop) throw new WebBattleError(400, '目标物件不存在');
        if (targeting.mode === 'cell') throw new WebBattleError(400, '该技能或物品必须指定一个空地格子');
        const pos = prop.gridPosition;
        if (isDirectionalTargeting(targeting) && pos.x === actorPos.x && pos.y === actorPos.y) {
            throw new WebBattleError(400, '方向型范围技能必须指定目标方向格');
        }
        const radiusClause = targeting.mode === 'area' ? formatAreaCoverage(world, actorPos, pos, targeting) : '';
        return { targetPhrase: '对场景物件' + describeProp(prop), radiusClause };
    }

    if (targeting.mode === 'unit') {
        const describeUnit = (id: string) => {
            const unit = assertLivingUnit(id);
            return `${unit.name}（${unit.id}）`;
        };
        if (target.kind === 'units') {
            const targets = formatDiscreteTargets(target.unitIds, targeting, id => id, describeUnit);
            return { targetPhrase: `对 ${targets}`, radiusClause: '' };
        }
        if (target.kind === 'unit' || target.kind === 'self') {
            const unitId = target.kind === 'unit' ? target.unitId : currentUnit.id;
            return { targetPhrase: `对${describeUnit(unitId)}`, radiusClause: '' };
        }
        throw new WebBattleError(400, '该技能或物品必须指定一名存活角色');
    }

    if (targeting.mode === 'cell') {
        const describeCell = ({ x, y }: GridCoord2D) => {
            assertCellInBounds(x, y);
            if (world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y
                && (unit.resources.HP?.current ?? 0) > 0)) {
                throw new WebBattleError(400, '目标格已有存活单位');
            }
            return `(${x}, ${y})（高度 ${getCellHeight(world.battleMap, x, y)}）`;
        };
        if (target.kind === 'cells') {
            const targets = formatDiscreteTargets(target.cells, targeting, ({ x, y }) => `${x},${y}`, describeCell);
            return { targetPhrase: `向空地位置 ${targets}`, radiusClause: '' };
        }
        if (target.kind === 'cell') return { targetPhrase: `向空地位置 ${describeCell(target)}`, radiusClause: '' };
        throw new WebBattleError(400, '该技能或物品必须指定一个空地格子');
    }

    if (target.kind === 'units' || target.kind === 'cells') {
        throw new WebBattleError(400, '该技能或物品不支持离散多目标');
    }

    if (targeting.mode === 'area') {
        let targetPos: GridCoord2D;
        if (target.kind === 'cell') {
            assertCellInBounds(target.x, target.y);
            targetPos = target;
        } else if (target.kind === 'unit') {
            targetPos = assertLivingUnit(target.unitId).gridPosition;
        } else {
            targetPos = actorPos;
        }
        const directional = isDirectionalTargeting(targeting);
        if (directional && targetPos.x === actorPos.x && targetPos.y === actorPos.y) {
            throw new WebBattleError(400, '方向型范围技能不能选择自身所在格，请指定目标方向格');
        }
        return {
            targetPhrase: directional
                ? `以位置 (${targetPos.x}, ${targetPos.y}) 为方向格`
                : `以位置 (${targetPos.x}, ${targetPos.y}) 为中心`,
            radiusClause: formatAreaCoverage(world, actorPos, targetPos, targeting),
        };
    }

    // mode === 'any'
    if (target.kind === 'self') {
        return { targetPhrase: '对自身', radiusClause: '' };
    }
    if (target.kind === 'unit') {
        const targetUnit = assertLivingUnit(target.unitId);
        return {
            targetPhrase: `对${targetUnit.name}（${targetUnit.id}，位置 (${targetUnit.gridPosition.x}, ${targetUnit.gridPosition.y})）`,
            radiusClause: '',
        };
    }
    assertCellInBounds(target.x, target.y);
    const cellHeight = getCellHeight(world.battleMap, target.x, target.y);
    return {
        targetPhrase: `向位置 (${target.x}, ${target.y})（高度 ${cellHeight}）`,
        radiusClause: '',
    };
}
