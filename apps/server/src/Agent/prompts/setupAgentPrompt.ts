import { encounterOptions } from '../../Battle/encounters/createCustomEncounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';

export function buildSetupAgentPrompt(): string {
    const rules = buildAgentPrompt(setupAgentPromptGroups);
    return `${rules}\n\n可用地图与素材：\n${JSON.stringify(encounterOptions)}`;
}
