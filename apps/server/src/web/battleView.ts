import { availableSkills } from '../Battle/encounters/basicSkills.js';
import { contentCatalog } from '../Battle/content/catalog.js';
import type { Encounter } from '../Battle/encounters/Encounter.js';
import type { BuffCategory } from '../Battle/Unit/BuffInstance.js';
import type { Unit } from '../Battle/Unit/Unit.js';
import { collectUnitReactions, type ReactionPolicy } from '../Agent/reactionPolicies.js';

function assetFor<T>(definitions: Readonly<Record<string, T>>, definitionId: string | undefined): T | undefined {
    return definitionId && Object.hasOwn(definitions, definitionId) ? definitions[definitionId] : undefined;
}

const buffIconKeys: Record<BuffCategory, string> = {
    buff: 'shield',
    debuff: 'bolt',
    special: 'spark',
    passive: 'sun',
};

function legacySkillIcon(encounter: Encounter, skill: Unit['skills'][number]) {
    return encounter.skillIcons?.get(skill.id) ?? assetFor(contentCatalog.skills, skill.definitionId)?.iconKey;
}

// 只投影棋盘需要的字段，实例立绘、技能图标优先于开局目录。
export function buildUnitView(
    unit: Unit,
    encounter: Encounter,
    getReactionPolicy?: (unitId: string, reactionId: string) => ReactionPolicy,
) {
    const hasFormPortrait = Boolean(unit.transformed && unit.portraitUrl);
    const fallbackPortraitUrl = encounter.portraitUrls?.get(unit.id) ?? assetFor(contentCatalog.units, unit.definitionId)?.portraitUrl;
    const reactions = collectUnitReactions(
        unit,
        encounter.world,
        reactionId => getReactionPolicy?.(unit.id, reactionId) ?? 'auto',
        skill => skill.iconKey ?? legacySkillIcon(encounter, skill),
    );
    return {
        id: unit.id,
        definitionId: unit.definitionId,
        name: unit.name,
        level: unit.level,
        teamId: unit.teamId,
        controller: unit.controller ?? (encounter.playerUnitIds.includes(unit.id) ? 'player' : 'agent'),
        ...(unit.transformed && { transformed: true }),
        portraitUrl: hasFormPortrait || Object.hasOwn(unit, 'portraitUrl') ? unit.portraitUrl : fallbackPortraitUrl,
        position: { x: unit.gridPosition.x, y: unit.gridPosition.y },
        stats: unit.stats,
        resources: Object.fromEntries(Object.entries(unit.resources).map(([key, resource]) => [key, { ...resource }])),
        reactions,
        skills: availableSkills(unit, encounter.world).map(skill => ({
            id: skill.id,
            definitionId: skill.definitionId,
            kind: skill.kind,
            name: skill.name,
            description: skill.description,
            type: skill.type,
            range: skill.range,
            target: skill.target,
            cost: skill.cost,
            ...(skill.costSpec === undefined ? {} : { costSpec: skill.costSpec }),
            targeting: skill.targeting,
            cooldownRounds: skill.cooldownRounds,
            remainingCooldown: skill.remainingCooldown,
            maxUses: skill.maxUses,
            remainingUses: skill.remainingUses,
            effect: Object.fromEntries(skill.effect),
            specialRules: Object.fromEntries(skill.specialRules),
            iconKey: skill.iconKey ?? legacySkillIcon(encounter, skill),
        })),
        items: unit.items.map(item => ({
            id: item.id,
            definitionId: item.definitionId,
            name: item.name,
            description: item.description,
            count: item.count,
            targeting: item.targeting,
            effect: Object.fromEntries(item.effect),
            specialRules: Object.fromEntries(item.specialRules),
            iconKey: item.iconKey ?? assetFor(contentCatalog.items, item.definitionId)?.iconKey,
        })),
        equipments: unit.equipments.map(equipment => ({
            id: equipment.id,
            definitionId: equipment.definitionId,
            name: equipment.name,
            description: equipment.description,
            type: equipment.type,
            slot: equipment.slot,
            isEquipped: equipment.isEquipped,
            effect: Object.fromEntries(equipment.effect),
            specialRules: Object.fromEntries(equipment.specialRules),
            iconKey: equipment.iconKey ?? assetFor(contentCatalog.equipments, equipment.definitionId)?.iconKey,
        })),
        buffs: unit.buffInstance.map(buff => ({
            id: buff.id,
            name: buff.name,
            description: buff.description,
            remainingRounds: buff.remainingRounds,
            stacks: buff.stacks,
            maxStacks: buff.maxStacks,
            category: buff.category,
            sourceType: buff.sourceType,
            effect: Object.fromEntries(buff.effect),
            specialRules: Object.fromEntries(buff.specialRules),
            iconKey: buff.iconKey ?? (buff.category === undefined ? undefined : buffIconKeys[buff.category]),
        })),
    };
}
