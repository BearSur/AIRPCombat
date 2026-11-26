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

export function buildAgentPrompt(
    promptGroups: readonly PromptGroup[],
    values: Readonly<Record<string, string | number | null | undefined>> = {},
): string {
    const groups: string[] = [];

    for (const group of promptGroups) {
        if (!group.enabled) continue;

        const content = group.content
            .filter(entry => entry.enabled)
            .map(entry => entry.content.replace(/\{\{(\w+)\}\}/g, (_placeholder, key: string) => {
                const value = Object.hasOwn(values, key) ? values[key] : undefined;
                if (value === undefined) throw new Error('提示词缺少变量：' + key);
                return String(value);
            }))
            .join('\n\n');

        if (!content) continue;

        groups.push(`<${group.id}>\n${content}\n</${group.id}>`);
    }

    return groups.join('\n\n');
}
