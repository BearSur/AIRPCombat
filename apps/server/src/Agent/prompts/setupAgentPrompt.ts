import type { PromptGroup } from './buildAgentPrompt.js';
import { contentCatalog } from '../../Battle/content/catalog.js';
import { encounterOptions } from '../../Battle/encounters/createCustomEncounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { dynamicEntitiesSetupPromptGroups } from './definitions/dynamicEntitiesPromptGroups.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';
import { applyPromptPatch } from './promptCustomization.js';
import type { AgentPromptPatch } from './promptCustomization.js';

export const setupSystemPromptGroups: readonly PromptGroup[] = [
    ...setupAgentPromptGroups,
    ...dynamicEntitiesSetupPromptGroups,
];

export function buildSetupAgentRulesPrompt(promptPatch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(setupSystemPromptGroups, promptPatch));
}

export function buildSetupAgentPrompt(promptPatch?: AgentPromptPatch, _needsPortraitTags = true): string {
    const rules = buildAgentPrompt(applyPromptPatch(setupSystemPromptGroups, promptPatch));
    const { items, equipments } = contentCatalog;
    const { maps, iconKeys } = encounterOptions;
    return `${rules}\n\n可用地图、素材与内容目录：\n${JSON.stringify({
        maps, iconKeys, content: { items, equipments },
    })}`;
}
