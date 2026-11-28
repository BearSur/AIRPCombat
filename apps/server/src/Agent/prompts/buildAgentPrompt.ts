export interface PromptEntry {
    id: string;
    name: string;
    enabled: boolean;
    content: string;
}

export interface PromptGroup {
    id: string;
    name: string;
    enabled: boolean;
    content: readonly PromptEntry[];
}

export function buildAgentPrompt(promptGroups: readonly PromptGroup[]): string {
    const groups: string[] = [];

    for (const group of promptGroups) {
        if (!group.enabled) continue;

        const content = group.content
            .filter(entry => entry.enabled && entry.content.trim().length > 0)
            .map(entry => entry.content.trim())
            .join('\n\n');

        if (!content) continue;

        groups.push(`<${group.id}>\n${content}\n</${group.id}>`);
    }

    return groups.join('\n\n');
}
