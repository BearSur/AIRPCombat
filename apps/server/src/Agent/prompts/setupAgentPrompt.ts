import type { PromptGroup } from './buildAgentPrompt.js';
import { contentCatalog } from '../../Battle/content/catalog.js';
import { encounterOptions } from '../../Battle/encounters/createCustomEncounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';
import { applyPromptPatch } from './promptCustomization.js';
import type { AgentPromptPatch } from './promptCustomization.js';

export function buildSetupAgentRulesPrompt(promptPatch?: AgentPromptPatch): string {
    return buildAgentPrompt(applyPromptPatch(setupAgentPromptGroups, promptPatch));
}

export function buildSetupAgentPrompt(promptPatch?: AgentPromptPatch, needsLocalPortraits = true, groups: readonly PromptGroup[] = []): string {
    const rules = buildAgentPrompt(applyPromptPatch([...setupAgentPromptGroups, ...groups], promptPatch));
    const { items, equipments } = contentCatalog;
    const { maps, portraits, iconKeys } = encounterOptions;
    return `${rules}\n\n可用地图、素材与内容目录：\n${JSON.stringify({
        maps, portraits: needsLocalPortraits ? portraits : undefined, iconKeys, content: { items, equipments },
    })}`;
}
