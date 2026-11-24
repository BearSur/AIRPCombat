export interface PromptEntry{
    id:string;
    name:string;
    enabled:boolean;
    content:string;
};
export interface PromptGroup{
    id:string;
    name:string;
    enabled:boolean;
    content:PromptEntry[];
}


export function buildAgentPrompt(promptGroups: PromptGroup[], format: 'tagged' | 'text' = 'tagged'): string {
    const groups: string[] = [];

    for (const group of promptGroups) {
        if (!group.enabled) continue;

        const content = group.content
            .filter(entry => entry.enabled)
            .map(entry => entry.content)
            .join('\n\n');

        if (!content) continue;

        groups.push(format === 'text' ? `${group.name}\n${content}` : `<${group.id}>\n${content}\n</${group.id}>`);
    }

    return groups.join('\n\n');
}
