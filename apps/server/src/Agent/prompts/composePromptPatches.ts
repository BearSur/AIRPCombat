import type { AgentPromptPatch, CustomPromptEntry } from './promptCustomization.js';

export function composePromptPatches(base: AgentPromptPatch | undefined, extra: readonly AgentPromptPatch[]): AgentPromptPatch {
    let groupOverrides: AgentPromptPatch['groupOverrides'] = {};
    let entryOverrides: AgentPromptPatch['entryOverrides'] = {};
    const custom = new Map<string, CustomPromptEntry>();
    for (const patch of [base, ...extra]) {
        if (!patch) continue;
        groupOverrides = { ...groupOverrides, ...patch.groupOverrides };
        entryOverrides = { ...entryOverrides, ...patch.entryOverrides };
        for (const entry of patch.customEntries ?? []) custom.set(entry.id, entry);
    }
    return { groupOverrides, entryOverrides, customEntries: [...custom.values()] };
}
