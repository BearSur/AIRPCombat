import { assistantSystemPromptGroups, buildAssistantRulesPrompt } from './assistantSystemPrompt.js';
import { battleSystemPromptGroups, buildBattleRulesPrompt } from './battleSystemPrompt.js';
import { decisionAgentSystemPromptGroups, buildDecisionAgentRulesPrompt } from './decisionAgentSystemPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';
import { buildAgentPrompt } from './buildAgentPrompt.js';
import type { PromptEntry, PromptGroup } from './buildAgentPrompt.js';

const promptAgentRoles = ['setup', 'battle', 'decision_ai', 'assistant'] as const;
export type PromptAgentRole = typeof promptAgentRoles[number];

export function isPromptAgentRole(value: unknown): value is PromptAgentRole {
    return promptAgentRoles.some(role => role === value);
}
export type PromptGroupTier = 'standard' | 'advanced';

export interface PromptEntryOverride {
    enabled?: boolean;
    content?: string;
}

export interface PromptGroupOverride {
    enabled?: boolean;
}

export interface CustomPromptEntry {
    id: string;
    groupId: string;
    name: string;
    enabled: boolean;
    content: string;
}

export interface AgentPromptPatch {
    groupOverrides?: Record<string, PromptGroupOverride>;
    entryOverrides?: Record<string, PromptEntryOverride>;
    customEntries?: CustomPromptEntry[];
}

export type PromptPresetOverrides = Partial<Record<PromptAgentRole, AgentPromptPatch>>;

export interface PromptGroupTemplate extends PromptGroup {
    tier: PromptGroupTier;
}

export function makePromptEntryKey(groupId: string, entryId: string): string {
    return `${groupId}/${entryId}`;
}

export function sanitizeAgentPromptPatch(rawPatch: unknown): AgentPromptPatch {
    if (typeof rawPatch !== 'object' || rawPatch === null) {
        return { groupOverrides: {}, entryOverrides: {}, customEntries: [] };
    }
    const candidate = rawPatch as Record<string, unknown>;

    const groupOverrides: Record<string, PromptGroupOverride> = {};
    if (typeof candidate.groupOverrides === 'object' && candidate.groupOverrides !== null) {
        for (const [groupId, value] of Object.entries(candidate.groupOverrides as Record<string, unknown>)) {
            if (!groupId || typeof value !== 'object' || value === null) continue;
            const enabled = (value as Record<string, unknown>).enabled;
            if (typeof enabled === 'boolean') {
                groupOverrides[groupId] = { enabled };
            }
        }
    }

    const entryOverrides: Record<string, PromptEntryOverride> = {};
    if (typeof candidate.entryOverrides === 'object' && candidate.entryOverrides !== null) {
        for (const [entryKey, value] of Object.entries(candidate.entryOverrides as Record<string, unknown>)) {
            if (!entryKey || typeof value !== 'object' || value === null) continue;
            const rawOverride = value as Record<string, unknown>;
            const sanitizedOverride: PromptEntryOverride = {};
            if (typeof rawOverride.enabled === 'boolean') sanitizedOverride.enabled = rawOverride.enabled;
            if (typeof rawOverride.content === 'string') sanitizedOverride.content = rawOverride.content;
            if (sanitizedOverride.enabled !== undefined || sanitizedOverride.content !== undefined) {
                entryOverrides[entryKey] = sanitizedOverride;
            }
        }
    }

    const customEntries: CustomPromptEntry[] = [];
    const seenIds = new Set<string>();
    if (Array.isArray(candidate.customEntries)) {
        for (const rawEntry of candidate.customEntries) {
            if (typeof rawEntry !== 'object' || rawEntry === null) continue;
            const record = rawEntry as Record<string, unknown>;
            const rawId = typeof record.id === 'string' && record.id.trim()
                ? record.id.trim()
                : `custom_${customEntries.length + 1}`;
            let entryId = rawId;
            let suffix = seenIds.size + 1;
            while (seenIds.has(entryId)) entryId = `${rawId}_${suffix++}`;
            seenIds.add(entryId);
            const groupId = typeof record.groupId === 'string' ? record.groupId.trim() : '';
            const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : '自定义条目';
            const enabled = typeof record.enabled === 'boolean' ? record.enabled : true;
            const content = typeof record.content === 'string' ? record.content : '';
            customEntries.push({ id: entryId, groupId, name, enabled, content });
        }
    }

    return { groupOverrides, entryOverrides, customEntries };
}

const MUTUALLY_EXCLUSIVE_ENTRY_PAIRS: readonly (readonly [string, string, string])[] = [
    ['combat_rules', 'initiative_reroll', 'initiative_fixed'],
];

function resolveMutuallyExclusiveEntries(
    groupId: string,
    entries: PromptEntry[],
    entryOverrides: Record<string, PromptEntryOverride>,
): void {
    for (const [targetGroupId, primaryId, fallbackId] of MUTUALLY_EXCLUSIVE_ENTRY_PAIRS) {
        if (groupId !== targetGroupId) continue;
        const primary = entries.find(entry => entry.id === primaryId);
        const fallback = entries.find(entry => entry.id === fallbackId);
        if (!primary?.enabled || !fallback?.enabled) continue;
        const primaryOverride = entryOverrides[makePromptEntryKey(groupId, primaryId)]?.enabled;
        const fallbackOverride = entryOverrides[makePromptEntryKey(groupId, fallbackId)]?.enabled;
        if (primaryOverride === true && fallbackOverride !== true) {
            fallback.enabled = false;
        } else if (fallbackOverride === true && primaryOverride !== true) {
            primary.enabled = false;
        } else {
            fallback.enabled = false;
        }
    }
}

export function applyPromptPatch(
    defaultGroups: readonly PromptGroup[],
    patch?: AgentPromptPatch,
): PromptGroup[] {
    if (!patch) {
        return defaultGroups.map(group => ({
            ...group,
            content: group.content.map(entry => ({ ...entry })),
        }));
    }

    const groupOverrides = patch.groupOverrides ?? {};
    const entryOverrides = patch.entryOverrides ?? {};
    const customEntries = patch.customEntries ?? [];
    const knownGroupIds = new Set(defaultGroups.map(group => group.id));

    const resolvedGroups: PromptGroup[] = defaultGroups.map(group => {
        const groupOverride = groupOverrides[group.id];
        const resolvedEntries: PromptEntry[] = group.content.map(entry => {
            const entryOverride = entryOverrides[makePromptEntryKey(group.id, entry.id)];
            return {
                id: entry.id,
                name: entry.name,
                enabled: entryOverride?.enabled ?? entry.enabled,
                content: entryOverride?.content ?? entry.content,
            };
        });
        resolveMutuallyExclusiveEntries(group.id, resolvedEntries, entryOverrides);

        for (const customEntry of customEntries) {
            if (customEntry.groupId !== group.id) continue;
            resolvedEntries.push({
                id: customEntry.id,
                name: customEntry.name,
                enabled: customEntry.enabled,
                content: customEntry.content,
            });
        }

        return {
            id: group.id,
            name: group.name,
            enabled: groupOverride?.enabled ?? group.enabled,
            content: resolvedEntries,
        };
    });

    const orphanCustomEntries = customEntries
        .filter(customEntry => !knownGroupIds.has(customEntry.groupId))
        .map<PromptEntry>(customEntry => ({
            id: customEntry.id,
            name: customEntry.name,
            enabled: customEntry.enabled,
            content: customEntry.content,
        }));

    if (orphanCustomEntries.length > 0) {
        resolvedGroups.push({
            id: 'custom_rules',
            name: '附加自定义条目',
            enabled: true,
            content: orphanCustomEntries,
        });
    }

    return resolvedGroups;
}

export function compactAgentPromptPatch(
    defaultGroups: readonly PromptGroup[],
    patch?: AgentPromptPatch,
): AgentPromptPatch {
    const sanitized = sanitizeAgentPromptPatch(patch);
    const compactedGroupOverrides: Record<string, PromptGroupOverride> = {};
    const compactedEntryOverrides: Record<string, PromptEntryOverride> = {};

    for (const group of defaultGroups) {
        const groupOverride = sanitized.groupOverrides?.[group.id];
        if (groupOverride && groupOverride.enabled !== undefined && groupOverride.enabled !== group.enabled) {
            compactedGroupOverrides[group.id] = { enabled: groupOverride.enabled };
        }
        for (const entry of group.content) {
            const entryKey = makePromptEntryKey(group.id, entry.id);
            const entryOverride = sanitized.entryOverrides?.[entryKey];
            if (!entryOverride) continue;
            const nextOverride: PromptEntryOverride = {};
            if (entryOverride.enabled !== undefined && entryOverride.enabled !== entry.enabled) {
                nextOverride.enabled = entryOverride.enabled;
            }
            if (entryOverride.content !== undefined && entryOverride.content !== entry.content) {
                nextOverride.content = entryOverride.content;
            }
            if (nextOverride.enabled !== undefined || nextOverride.content !== undefined) {
                compactedEntryOverrides[entryKey] = nextOverride;
            }
        }
    }

    return {
        groupOverrides: compactedGroupOverrides,
        entryOverrides: compactedEntryOverrides,
        customEntries: sanitized.customEntries ?? [],
    };
}

export interface PromptAgentTemplate {
    role: PromptAgentRole;
    label: string;
    dynamicTailHint: string;
    groups: PromptGroupTemplate[];
}

const SETUP_ADVANCED_GROUPS = new Set(['encounter_setup']);
const BATTLE_ADVANCED_GROUPS = new Set(['execution', 'operation']);
const DECISION_ADVANCED_GROUPS = new Set(['observation', 'referee_protocol']);

const DECISION_TAIL = '本场场景与该决策 AI 的专属人设/关系/常用语档案';

export interface BuiltinPromptPreset {
    id: string;
    name: string;
    author: string;
    description: string;
    overrides: PromptPresetOverrides;
}

export function getBuiltinPromptPresets(): BuiltinPromptPreset[] {
    return [
        {
            id: 'builtin_default',
            name: '官方默认（通用战棋）',
            author: 'AIRPCombat',
            description: '内置通用战棋开局、裁判、独立决策与玩家助手提示词，未改动条目随插件升级自动同步。',
            overrides: {},
        },
        {
            id: 'builtin_destiny',
            name: '命定之诗',
            author: 'AIRPCombat',
            description: '同步开启开局/锻造的「命定之诗适配」与裁判的「命定之诗战斗兼容层」，适配 MVU 参战资料、生命层级与 7 档命中评级。',
            overrides: {
                setup: {
                    groupOverrides: {
                        destiny_adapter: { enabled: true },
                    },
                },
                battle: {
                    groupOverrides: {
                        destiny_combat_compat: { enabled: true },
                    },
                },
            },
        },
    ];
}

export function getDefaultPromptTemplates(): Record<PromptAgentRole, PromptAgentTemplate> {
    return {
        assistant: {
            role: 'assistant', label: '玩家 AI 助手', dynamicTailHint: '对话时自动附加本场遭遇标题与场景描述',
            groups: assistantSystemPromptGroups.map(group => ({
                ...group, content: group.content.map(entry => ({ ...entry })), tier: 'standard',
            })),
        },
        decision_ai: {
            role: 'decision_ai',
            label: '独立决策 AI（NPC 玩家）',
            dynamicTailHint: `开战时由程序自动附加：${DECISION_TAIL}`,
            groups: decisionAgentSystemPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: DECISION_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
        setup: {
            role: 'setup',
            label: '开局组装 AI（Setup Agent）',
            dynamicTailHint: '开战时由程序自动附加：可用地图、头像素材与物品/装备目录 JSON',
            groups: setupAgentPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: SETUP_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
        battle: {
            role: 'battle',
            label: '战斗裁判 AI（Battle Agent）',
            dynamicTailHint: '开战时由程序自动附加：本场遭遇标题、场景描述、先攻顺序与参战角色 roster JSON',
            groups: battleSystemPromptGroups.map(group => ({
                ...group,
                content: group.content.map(entry => ({ ...entry })),
                tier: BATTLE_ADVANCED_GROUPS.has(group.id) ? 'advanced' : 'standard',
            })),
        },
    };
}

export function compactPromptPresetOverrides(overrides?: PromptPresetOverrides): PromptPresetOverrides {
    return {
        assistant: compactAgentPromptPatch(assistantSystemPromptGroups, overrides?.assistant),
        decision_ai: compactAgentPromptPatch(decisionAgentSystemPromptGroups, overrides?.decision_ai),
        setup: compactAgentPromptPatch(setupAgentPromptGroups, overrides?.setup),
        battle: compactAgentPromptPatch(battleSystemPromptGroups, overrides?.battle),
    };
}

export function previewSystemPrompt(
    agentRole: PromptAgentRole,
    patch?: AgentPromptPatch,
    extraGroups: readonly PromptGroup[] = [],
): string {
    if (!isPromptAgentRole(agentRole)) throw new Error('未知提示词角色');
    const sanitized = sanitizeAgentPromptPatch(patch);
    if (agentRole === 'assistant') {
        return `${buildAssistantRulesPrompt(sanitized)}\n\n[程序运行时自动附加：本场遭遇 { title, scene } JSON]`;
    }
    if (agentRole === 'setup') {
        const rules = buildAgentPrompt(applyPromptPatch([...setupAgentPromptGroups, ...extraGroups], sanitized));
        return `${rules}\n\n[程序运行时自动附加：可用地图、素材与内容目录 JSON]`;
    }
    if (agentRole === 'decision_ai') {
        return `${buildDecisionAgentRulesPrompt(sanitized)}\n\n[程序运行时自动附加：${DECISION_TAIL}]`;
    }
    const rules = extraGroups.length > 0
        ? buildAgentPrompt(applyPromptPatch([...battleSystemPromptGroups, ...extraGroups], sanitized))
        : buildBattleRulesPrompt(sanitized);
    return `${rules}\n\n[程序运行时自动附加：本场遭遇 { title, scene, turnOrder, roster } JSON]`;
}
