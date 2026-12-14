import type { Unit } from '../../Battle/Unit/Unit.js';
import type { Skill } from '../../Battle/Unit/skill.js';
import type { MovePathPreview } from '../../Battle/World/pathfinding.js';
import type { GridCoord2D, evaluateJumpInWorld } from '../../Battle/World/radiusHelper.js';
import { describeProp, type MapProp } from '../../Battle/terrain/index.js';

// 这里只把已校验的行动和战场事实转成裁判指令，不修改战斗数据。
export function move(actor: string, { x, y }: GridCoord2D, route: MovePathPreview) {
    const hazards = route.hazards.map(cell => {
        const labels = cell.items.map(item => item.label).join('、');
        return `(${cell.x}, ${cell.y}) ${labels}`;
    });
    const attackers = route.opportunityAttackers.map(enemy => `${enemy.unitName}（${enemy.unitId}）`);
    return `${actor}移动到 (${x}, ${y})，消耗 ${route.moveCost} MOVE。`
        + `沿途特殊格：${hazards.join('；') || '无'}。潜在借机攻击者：${attackers.join('、') || '无'}。`
        + '本条只移动，保持当前回合。';
}

export function itemUse(actor: string, item: Unit['items'][number], targetPhrase: string, radiusClause: string) {
    return `${actor}${targetPhrase}使用物品「${item.name}」（${item.id}，剩余数量 ${item.count}）。${radiusClause}本条只使用这个物品，按其规则结算效果并用 change_item_count 扣减物品数量，保持当前回合。`;
}

export function equipmentChange(actor: string, equipment: Unit['equipments'][number], isEquipped: boolean) {
    const verb = isEquipped ? '穿戴' : '卸下';
    return `${actor}${verb}装备「${equipment.name}」（${equipment.id}，部位：${equipment.slot}）。本条只切换该装备穿戴状态，用 set_equipment_state 写入并按规则结算相关代价或同部位替换，保持当前回合。`;
}

export function endTurn(actor: string) {
    return actor + '结束回合。';
}

export function delayTurn(actor: string) {
    return `${actor}选择延迟行动。仅通过 execute_operations 调用 delay_turn 将本角色移至本轮末尾，随后按规则继续自动结算，直到下一个需要玩家输入的回合或战斗结束。`;
}

export function skillContext(actor: string, skill: Skill) {
    const kind = skill.kind;
    const tracksUses = skill.maxUses !== undefined || skill.remainingUses !== undefined;
    const skillStateChanges = [];
    if (skill.cooldownRounds !== undefined) skillStateChanges.push('写入冷却');
    if (tracksUses) skillStateChanges.push('扣减剩余次数');
    const stateReminder = skillStateChanges.length
        ? `施放后请在同一 operation 中使用 update_skill_state ${skillStateChanges.join('并')}。`
        : '';
    const instruction = `${actor}使用「${skill.name}」（${skill.id}，kind=${kind}）。`;
    return { actor, skill, instruction, stateReminder };
}

type SkillContext = ReturnType<typeof skillContext>;

function formatReachNote(distance: number, targetKind: string) {
    return distance <= 1
        ? `相邻${targetKind}`
        : `相距 ${distance} 格的${targetKind}（当前超过常规相邻 1 格，请结合角色体型、臂展、触及范围或特殊能力裁定是否能够及或如何生效）`;
}

export function selfSkill({ instruction, stateReminder }: SkillContext, kind: 'dash' | 'defend' | 'disengage') {
    switch (kind) {
        case 'dash':
            return instruction + (stateReminder ? '' : '仅')
                + '通过 execute_operations 调用 dash，保持当前回合。' + stateReminder;
        case 'defend':
            return instruction + "扣除 1 ACTION，用 add_buff 添加「防御姿态」（category: 'buff'，remainingRounds: 1），"
                + '持续至自身下次 turn_start（期间所有针对自身的攻击检定处于劣势，不含反击），保持当前回合。' + stateReminder;
        case 'disengage':
            return instruction + "扣除 1 ACTION，用 add_buff 添加「脱离」（category: 'buff'，remainingRounds: 1），"
                + '本回合自主移动与跳跃不触发敌方借机攻击，保持当前回合。' + stateReminder;
    }
}

export function helpSelf({ actor, skill, stateReminder }: SkillContext) {
    return `${actor}对自身使用「${skill.name}」（${skill.id}，kind=help）进行自救。`
        + '扣除 1 ACTION，仅可按协助白名单解除自身浅层物理负面状态（扶起倒地/失衡/踉跄、拍灭普通着火、挣脱普通物理束缚/网缚/纠缠）；'
        + '不可解除石化、冻结、麻痹、眩晕、变形、中毒、流血、诅咒、沉默、致盲及 HP 归 0 的倒下状态。保持当前回合。' + stateReminder;
}

export function helpOther(
    { actor, skill, stateReminder }: SkillContext, targetUnit: Unit, distance: number, ally: boolean,
) {
    const relationLabel = ally ? '友军' : '非友方角色';
    return `${actor}对${formatReachNote(distance, relationLabel)}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=help）。`
        + '扣除 1 ACTION，仅可按协助白名单解除浅层物理负面状态（唤醒睡眠或轻度恍惚、扶起倒地/失衡/踉跄、拍灭普通着火、协助挣脱普通物理束缚/网缚/纠缠）；'
        + '不可解除石化、冻结、麻痹、眩晕、变形、中毒、流血、诅咒、沉默、致盲及 HP 归 0 的倒下状态。保持当前回合。' + stateReminder;
}

export function evacuate({ instruction }: SkillContext, currentUnit: Unit) {
    return instruction + '先判定定身、束缚等状态是否允许脱战。允许时在 execute_operations 中扣除 1 ACTION 与 1 BONUS_ACTION，'
        + `再调用 remove_unit（unitId="${currentUnit.id}", reasonKind="evacuated", reason="成功撤离"），写入 BG3 风格撤离战报。`
        + `若${currentUnit.teamId}阵营所有未倒下成员均已撤离，调用 finish_battle 结算「撤离成功」。`;
}

export function jumpTo(
    { actor, skill, stateReminder }: SkillContext,
    actorCoord: GridCoord2D,
    { x, y }: GridCoord2D,
    jump: ReturnType<typeof evaluateJumpInWorld>,
) {
    const obstacleClause = jump.blockedReason
        ? `路径/落点阻挡事实：${jump.blockedReason}（常规角色会被阻挡，若角色具备飞行、超凡跳跃或特殊手段可按爽快优先酌情裁定）。`
        : '';
    const fallClause = jump.fallDamageDice > 0
        ? `主动跳落高差 ${jump.dropHeight} 级（超过安全高度 2 级，超出 ${jump.fallDamageDice} 级），落地请按当前生效战斗规则的相对刻度结算坠落伤害。`
        : '主动跳落高差不超过 2 级，安全落地无坠落伤害。';
    return `${actor}使用「${skill.name}」（${skill.id}，kind=jump）从 (${actorCoord.x}, ${actorCoord.y})（高度 ${jump.fromHeight}）跃向空地 (${x}, ${y})（高度 ${jump.toHeight}）。`
        + `扣除 1 BONUS_ACTION 与 ${jump.moveCost} MOVE（平面距离 ${jump.planarDistance} + 爬升 ${jump.climbCost}），用 move_unit（style: 'jump'）移动至 (${x}, ${y})。`
        + '若起跳离开存活且未被强控的敌方近战相邻范围且当前未处于「脱离」状态，按规则先结算敌方借机攻击。'
        + obstacleClause
        + (jump.landingHazards.length ? `落点事实：${jump.landingHazards.join('；')}。` : '')
        + fallClause + '本条只结算本次跳跃，保持当前回合。' + stateReminder;
}

export function shoveProp(
    { instruction, stateReminder }: SkillContext, prop: MapProp, distance: number,
    strengthMod: number, pushCells: number, actorCoord: GridCoord2D,
) {
    const { x, y } = prop.gridPosition;
    const pushableNote = prop.pushable === true
        ? ''
        : '该物件默认标为不易推动，请结合角色力量、体型与场景裁定是否需高难度力量检定或无法撼动。';
    const dx = Math.sign(x - actorCoord.x);
    const dy = Math.sign(y - actorCoord.y);
    return instruction + `目标为${formatReachNote(distance, '场景物件')}${describeProp(prop)}。${pushableNote}扣除 1 BONUS_ACTION，力量调整值 ${strengthMod}。`
        + `按物件重量与规则决定直接推动或进行力量检定。成功后沿远离推挤者的方向 (${dx}, ${dy}) 推动，基础位移 ${pushCells} 格。`
        + `用 update_prop 更新 ${prop.id} 的 gridPosition，按规则结算沿途碾压、下坡滚落、碰撞或爆炸，保持当前回合。` + stateReminder;
}

export function shoveUnit(
    { actor, skill, stateReminder }: SkillContext, targetUnit: Unit, distance: number, ally: boolean, pushCells: number,
) {
    if (ally) {
        return `${actor}对${formatReachNote(distance, '友军')}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=shove）。`
            + `扣除 1 BONUS_ACTION；目标为友军免检定必成功，将其沿远离推挤者方向强制位移至多 ${pushCells} 格`
            + "（move_unit 使用 style: 'forced'，不触发借机攻击，并按规则结算碰撞与坠落），保持当前回合。" + stateReminder;
    }
    return `${actor}对${formatReachNote(distance, '目标')}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=shove）。`
        + `扣除 1 BONUS_ACTION，按当前生效战斗规则判定推挤对抗（若目标处于非石化的强控状态则免检定必成功）；成功后将其沿远离推挤者方向强制位移 ${pushCells} 格`
        + "（move_unit 使用 style: 'forced'，不触发借机攻击，并按当前规则刻度结算碰撞与坠落），保持当前回合。" + stateReminder;
}

export function interact({ actor, skill, stateReminder }: SkillContext, prop: MapProp, distance: number) {
    return `${actor}对${formatReachNote(distance, '场景物件')}${describeProp(prop)}使用「${skill.name}」（${skill.id}，kind=interact）。`
        + '默认扣除 1 BONUS_ACTION（若物件自身规则另有说明则从其规则），按物件描述与当前战局结算交互结果，保持当前回合。' + stateReminder;
}

export function grabProp({ actor, skill, stateReminder }: SkillContext, prop: MapProp, distance: number) {
    return `${actor}对${formatReachNote(distance, '场景物件')}${describeProp(prop)}使用「${skill.name}」（${skill.id}，kind=grab）。`
        + '扣除 1 BONUS_ACTION，按力量与物件重量裁定拾取或搬起（必要时进行力量检定），记录携带状态以便后续移动或【投掷】，保持当前回合。' + stateReminder;
}

export function grabUnit(
    { actor, skill, stateReminder }: SkillContext, targetUnit: Unit, distance: number, ally: boolean,
) {
    const relation = ally ? '友军' : '敌方角色';
    return `${actor}对${formatReachNote(distance, relation)}${targetUnit.name}（${targetUnit.id}）使用「${skill.name}」（${skill.id}，kind=grab）。`
        + '扣除 1 BONUS_ACTION，按当前生效抓举规则判定并结算抓举/擒制状态，保持当前回合。' + stateReminder;
}

export function targetedSkill(
    { actor, skill, stateReminder }: SkillContext, targetPhrase: string, radiusClause: string,
) {
    if (skill.kind === 'throw') {
        return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}，kind=throw）。${radiusClause}`
            + '扣除 1 ACTION；若已通过【拾取】举起物件或敌人则将其砸向目标并按相对刻度结算撞击、坠落、元素引爆或双撞效果且解除「被擒制/举起」；未举起目标时按投掷武器/道具或场景顺手小物件裁定，保持当前回合。' + stateReminder;
    }
    if (skill.kind === 'improvise') {
        return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}，kind=improvise）。${radiusClause}`
            + '请调用 ask_player 以沉浸式 DM 口吻询问玩家打算对该目标做什么（可顺手给出 2～3 个贴合目标与场景的灵感选项并保留自由输入槽 allowCustom=true），收到回复后动态裁定合理代价、检定与爽快回报，保持当前回合。' + stateReminder;
    }
    return `${actor}${targetPhrase}使用「${skill.name}」（${skill.id}）。${radiusClause}本条只施放这个技能，保持当前回合。${stateReminder}`;
}
