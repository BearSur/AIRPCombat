import { contentCatalog } from '../../Battle/content/catalog.js';
import { encounterOptions } from '../../Battle/encounters/createCustomEncounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';

export function buildSetupAgentPrompt(): string {
    const rules = buildAgentPrompt(setupAgentPromptGroups);
    const { items, equipments, buffs } = contentCatalog;
    return `${rules}\n\n可用地图、素材与内容目录：\n${JSON.stringify({ ...encounterOptions, content: { items, equipments, buffs } })}`;
}
