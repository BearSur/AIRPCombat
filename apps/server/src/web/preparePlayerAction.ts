import * as prompt from '../Agent/prompts/playerActionPrompt.js';
import type { BattleFlow } from '../Battle/BattleFlow.js';
import { isEvacuationPoint } from '../Battle/terrain/index.js';
import { availableSkills } from '../Battle/encounters/basicSkills.js';
import { findFastestPath } from '../Battle/World/pathfinding.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { evaluateJumpInWorld, getCellHeight, gridDistance3D121 } from '../Battle/World/radiusHelper.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';
import { WebBattleError, type PlayerAction, type ActionTarget } from './battleAction.js';
import { resolveActionTargetDescription } from './battleActionTarget.js';

const actionCostLabels = {
    ACTION: '动作',
    BONUS_ACTION: '附赠动作',
    REACTION: '反应',
};

// 先核实玩家动作，再把可确定的消耗、目标和路径交给裁判。
export function preparePlayerAction(
    world: World, currentUnit: Unit, flow: BattleFlow, action: Exclude<PlayerAction, { kind: 'continue' }>,
): string {
    const actor = currentUnit.name + '（' + currentUnit.id + '）';

    switch (action.kind) {
        case 'move':
            return prepareMove(world, currentUnit, actor, action);
        case 'skill':
            return prepareSkill(world, currentUnit, actor, action);
        case 'item': {
            const item = currentUnit.items.find(candidate => candidate.id === action.itemId);
            if (!item) throw new WebBattleError(400, '当前角色没有这个物品');
            if (item.count <= 0) throw new WebBattleError(400, '该物品数量不足');
            const { targetPhrase, radiusClause } = resolveActionTargetDescription(
                world, currentUnit, item.targeting, action.target,
            );
            return prompt.itemUse(actor, item, targetPhrase, radiusClause);
        }
        case 'equipment': {
            const equipment = currentUnit.equipments.find(candidate => candidate.id === action.equipmentId);
            if (!equipment) throw new WebBattleError(400, '当前角色没有这件装备');
            if (equipment.isEquipped === action.isEquipped) {
                throw new WebBattleError(400, action.isEquipped ? '该装备已经处于穿戴状态' : '该装备已经处于未穿戴状态');
            }
            return prompt.equipmentChange(actor, equipment, action.isEquipped);
        }
        case 'endTurn':
            return prompt.endTurn(actor);
        case 'delayTurn':
            try {
                flow.validateDelayCurrentTurn();
            } catch (error) {
                if (!(error instanceof Error)) throw error;
                throw new WebBattleError(400, error.message);
            }
            return prompt.delayTurn(actor);
    }
}

function prepareMove(world: World, currentUnit: Unit, actor: string, action: GridCoord2D) {
    const { x, y } = action;
    if (x < 0 || y < 0 || x >= world.battleMap.width || y >= world.battleMap.height) {
        throw new WebBattleError(400, '目标坐标超出地图范围');
    }
    if (world.units.some(unit => unit.gridPosition.x === x && unit.gridPosition.y === y
        && (unit.resources.HP?.current ?? 0) > 0)) {
        throw new WebBattleError(400, '目标格已有存活单位');
    }
    const route = findFastestPath(world, currentUnit, { x, y });
    if (!route.reachable) throw new WebBattleError(400, '目标格不可达');
    const move = currentUnit.resources.MOVE;
    if (move && route.moveCost > move.current) {
        throw new WebBattleError(400, `移动需要 ${route.moveCost} MOVE，当前仅剩 ${move.current} MOVE`);
    }
    return prompt.move(actor, action, route);
}

type SkillAction = Extract<PlayerAction, { kind: 'skill' }>;

function requireUsableSkill(world: World, currentUnit: Unit, action: SkillAction) {
    const skill = availableSkills(currentUnit, world).find(candidate => candidate.id === action.skillId);
    if (!skill) throw new WebBattleError(400, '当前角色没有这个技能');
    if ((skill.remainingCooldown ?? 0) > 0) {
        throw new WebBattleError(400, `「${skill.name}」仍在冷却中（剩余 ${skill.remainingCooldown} 回合）`);
    }
    if (skill.remainingUses !== undefined && skill.remainingUses <= 0) {
        throw new WebBattleError(400, `「${skill.name}」本场使用次数已耗尽`);
    }
    const { kind } = skill;
    if (kind === 'dash' || kind === 'defend' || kind === 'disengage' || kind === 'evacuate') {
        const isSelfTarget = action.target.kind === 'self'
            || (action.target.kind === 'unit' && action.target.unitId === currentUnit.id);
        if (!isSelfTarget) {
            const name = kind === 'dash' ? '疾跑' : skill.name;
            throw new WebBattleError(400, name + '只能对自身使用');
        }
    }
    if ((kind === 'basicAttack' || kind === 'dash' || kind === 'defend' || kind === 'disengage' || kind === 'help' || kind === 'throw')
        && (currentUnit.resources.ACTION?.current ?? 0) < 1) {
        throw new WebBattleError(400, '本回合没有可用的动作');
    }
    if ((kind === 'jump' || kind === 'shove' || kind === 'grab') && (currentUnit.resources.BONUS_ACTION?.current ?? 0) < 1) {
        throw new WebBattleError(400, '本回合没有可用的附赠动作');
    }
    if (skill.costSpec && !skill.costSpec.conditional) {
        const { action: actionCost, actionAmount = 1, resources } = skill.costSpec;
        if (actionCost !== undefined && actionCost !== 'NONE') {
            const current = currentUnit.resources[actionCost]?.current ?? 0;
            if (current < actionAmount) {
                throw new WebBattleError(
                    400,
                    actionAmount > 1
                        ? `「${skill.name}」需要 ${actionAmount} ${actionCostLabels[actionCost]}，当前仅剩 ${current}`
                        : `本回合没有可用的${actionCostLabels[actionCost]}`,
                );
            }
        }
        for (const { resource, amount } of resources ?? []) {
            const current = currentUnit.resources[resource]?.current ?? 0;
            if (current < amount) {
                throw new WebBattleError(400, `「${skill.name}」需要 ${amount} ${resource}，当前仅剩 ${current}`);
            }
        }
    }
    return skill;
}

function positionWithHeight(world: World, { x, y }: GridCoord2D) {
    return { x, y, height: getCellHeight(world.battleMap, x, y) };
}

function resolveLivingTarget(world: World, currentUnit: Unit, target: ActionTarget, skillLabel: string) {
    if (target.kind !== 'unit') {
        throw new WebBattleError(400, `${skillLabel}必须指定一名存活角色`);
    }
    const targetUnitId = target.unitId;
    const targetUnit = world.units.find(unit => unit.id === targetUnitId);
    if (!targetUnit || (targetUnit.resources.HP?.current ?? 0) <= 0) {
        throw new WebBattleError(400, '目标角色不存在或已倒下');
    }
    if (targetUnit.id === currentUnit.id) {
        throw new WebBattleError(400, `${skillLabel}不能以自身为目标`);
    }
    const actorCoord = positionWithHeight(world, currentUnit.gridPosition);
    const targetCoord = positionWithHeight(world, targetUnit.gridPosition);
    const distance = gridDistance3D121(actorCoord, targetCoord);
    const ally = targetUnit.teamId === currentUnit.teamId;
    return { targetUnit, distance, ally };
}

function resolvePropTarget(
    world: World, currentUnit: Unit, propId: string, kind: 'shove' | 'interact' | 'grab',
) {
    const prop = world.terrain.props.find(entry => entry.id === propId);
    if (!prop || (kind !== 'shove' && isEvacuationPoint(prop))) {
        if (kind === 'grab') throw new WebBattleError(400, '目标物件不存在或不可拾取');
        if (kind === 'interact') throw new WebBattleError(400, '目标物件不存在或不可交互');
        throw new WebBattleError(400, '目标物件不存在');
    }
    const actorCoord = positionWithHeight(world, currentUnit.gridPosition);
    const propCoord = positionWithHeight(world, prop.gridPosition);
    return { prop, distance: gridDistance3D121(actorCoord, propCoord) };
}

function resolveJump(world: World, currentUnit: Unit, target: ActionTarget) {
    const actorCoord = currentUnit.gridPosition;
    if (target.kind !== 'cell') {
        throw new WebBattleError(400, '跳跃必须指定一个空地落点');
    }
    const { x, y } = target;
    if (!world.battleMap.grids[y]?.[x]) {
        throw new WebBattleError(400, '目标坐标超出地图范围');
    }
    if (x === actorCoord.x && y === actorCoord.y) {
        throw new WebBattleError(400, '跳跃目标格不能是当前所在格');
    }
    if (world.units.some(other => (other.resources.HP?.current ?? 0) > 0
        && other.gridPosition.x === x && other.gridPosition.y === y)) {
        throw new WebBattleError(400, '目标格已有存活单位');
    }
    const jump = evaluateJumpInWorld(world, currentUnit, target);
    const move = currentUnit.resources.MOVE;
    if (move && move.current < jump.moveCost) {
        throw new WebBattleError(
            400,
            `跳跃至 (${x}, ${y}) 需要 ${jump.moveCost} MOVE（平面 ${jump.planarDistance} + 爬升 ${jump.climbCost}），当前仅剩 ${move.current} MOVE`,
        );
    }
    return { destination: target, jump };
}

function prepareSkill(world: World, currentUnit: Unit, actor: string, action: SkillAction): string {
    const skill = requireUsableSkill(world, currentUnit, action);
    const context = prompt.skillContext(actor, skill);
    const actorCoord = currentUnit.gridPosition;
    const { target } = action;
    switch (skill.kind) {
        case 'dash':
        case 'defend':
        case 'disengage':
            return prompt.selfSkill(context, skill.kind);
        case 'help': {
            if (target.kind === 'self' || (target.kind === 'unit' && target.unitId === currentUnit.id)) {
                return prompt.helpSelf(context);
            }
            const { targetUnit, distance, ally } = resolveLivingTarget(world, currentUnit, target, skill.name);
            return prompt.helpOther(context, targetUnit, distance, ally);
        }
        case 'evacuate': {
            const onExit = world.terrain.props.some(prop => isEvacuationPoint(prop)
                && prop.gridPosition.x === actorCoord.x && prop.gridPosition.y === actorCoord.y);
            if (!onExit) throw new WebBattleError(400, '撤离需要站在撤离点格上');
            return prompt.evacuate(context, currentUnit);
        }
        case 'jump': {
            const { destination, jump } = resolveJump(world, currentUnit, target);
            return prompt.jumpTo(context, actorCoord, destination, jump);
        }
        case 'shove': {
            const strengthMod = Math.floor((currentUnit.stats.strength - 10) / 2);
            const pushCells = 1 + Math.max(0, Math.floor(strengthMod / 2));
            if (target.kind === 'prop') {
                const { prop, distance } = resolvePropTarget(world, currentUnit, target.propId, 'shove');
                return prompt.shoveProp(context, prop, distance, strengthMod, pushCells, actorCoord);
            }
            const { targetUnit, distance, ally } = resolveLivingTarget(world, currentUnit, target, skill.name);
            return prompt.shoveUnit(context, targetUnit, distance, ally, pushCells);
        }
        case 'interact': {
            if (target.kind !== 'prop') throw new WebBattleError(400, '交互必须指定一个场景物件');
            const { prop, distance } = resolvePropTarget(world, currentUnit, target.propId, 'interact');
            return prompt.interact(context, prop, distance);
        }
        case 'grab': {
            if (target.kind === 'prop') {
                const { prop, distance } = resolvePropTarget(world, currentUnit, target.propId, 'grab');
                return prompt.grabProp(context, prop, distance);
            }
            const { targetUnit, distance, ally } = resolveLivingTarget(world, currentUnit, target, skill.name);
            return prompt.grabUnit(context, targetUnit, distance, ally);
        }
        default: {
            const { targetPhrase, radiusClause } = resolveActionTargetDescription(world, currentUnit, skill.targeting, target);
            return prompt.targetedSkill(context, targetPhrase, radiusClause);
        }
    }
}
