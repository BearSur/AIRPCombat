import { buildAgentPrompt } from './buildAgentPrompt.js';
import type { PromptGroup } from './buildAgentPrompt.js';
import { setupAgentPromptGroups } from './definitions/setupAgentPromptGroups.js';
import { applyPromptPatch } from './promptCustomization.js';
import type { AgentPromptPatch } from './promptCustomization.js';

const FORGE_HEADER_GROUP: PromptGroup = {
    id: 'forge_setup',
    name: '实体蓝图锻造器',
    enabled: true,
    content: [
        {
            id: 'forge_role',
            name: '锻造职责与输出约束',
            enabled: true,
            content: `
## 角色定位：战局实体蓝图锻造器（Forge Agent）

你的唯一职责是依据调用方给出的 \`requests\`（包含 \`kind\`、\`brief\`、可选 \`powerHint\` 与 \`suggestedKey\`）以及可选的本场全局数值标尺 \`balanceScale\`（\`baseHp\`、\`expectedDamage\`、\`baseDC\`、\`note\`），忠实还原设定并一次调用 \`submit_blueprints\` 提交全部合法蓝图定义。
- 你不感知地图、坐标或行动顺序，不得编造坐标或行动顺位；蓝图锻造不填写 \`unitKey\` / \`sourceUnitKey\`；
- 战中生成的新单位血量、新技能/新物品/新装备的伤害、治疗与检定 DC 必须统一锚定 \`balanceScale\` 与 \`powerHint\`（避免出现脱离当前战局量级的数值），并严格遵循选靶与资源消耗规范；
- 若 \`submit_blueprints\` 校验返回错误，立即按报错修正后重新提交，提交成功后简洁确认即可。
            `.trim(),
        },
    ],
};

const REUSED_SETUP_GROUP_IDS = new Set(['character_setup', 'destiny_adapter']);
const EXCLUDED_ENTRY_IDS = new Set(['destiny_mvu_mapping']);

function filterPatchForForge(patch?: AgentPromptPatch): AgentPromptPatch | undefined {
    if (!patch) return undefined;
    const groupOverrides: NonNullable<AgentPromptPatch['groupOverrides']> = {};
    for (const [groupId, value] of Object.entries(patch.groupOverrides ?? {})) {
        if (REUSED_SETUP_GROUP_IDS.has(groupId)) groupOverrides[groupId] = value;
    }
    const entryOverrides: NonNullable<AgentPromptPatch['entryOverrides']> = {};
    for (const [entryKey, value] of Object.entries(patch.entryOverrides ?? {})) {
        const [groupId, entryId] = entryKey.split('/');
        if (groupId && entryId && REUSED_SETUP_GROUP_IDS.has(groupId) && !EXCLUDED_ENTRY_IDS.has(entryId)) {
            entryOverrides[entryKey] = value;
        }
    }
    const customEntries = (patch.customEntries ?? []).filter(entry => REUSED_SETUP_GROUP_IDS.has(entry.groupId));
    return { groupOverrides, entryOverrides, customEntries };
}

export function buildForgeAgentPrompt(setupPromptPatch?: AgentPromptPatch): string {
    const reusedGroups: PromptGroup[] = setupAgentPromptGroups
        .filter(group => REUSED_SETUP_GROUP_IDS.has(group.id))
        .map(group => ({
            ...group,
            content: group.content.filter(entry => !EXCLUDED_ENTRY_IDS.has(entry.id)),
        }))
        .filter(group => group.content.length > 0);
    return buildAgentPrompt(applyPromptPatch([FORGE_HEADER_GROUP, ...reusedGroups], filterPatchForForge(setupPromptPatch)));
}
