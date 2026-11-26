import { encounterOptions } from '../../Battle/encounters/createCustomEncounter.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';

export function buildSetupAgentPrompt(): string {
    return buildAgentPrompt(setupAgentPromptGroups, { encounterOptions: JSON.stringify(encounterOptions) });
}
