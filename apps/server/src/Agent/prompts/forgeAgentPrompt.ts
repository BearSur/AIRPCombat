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

你的唯一职责是依据调用方给出的 \`requests\`（包含 \`kind\`、\`brief\`、可选 \`powerHint\` 与 \`suggestedKey\`），忠实还原设定并一次调用 \`submit_blueprints\` 提交全部合法蓝图定义。
- 你不感知地图、坐标或行动顺序，不得编造坐标或行动顺位；
- 严格遵循给定战力刻度（\`powerHint\`）与选靶/资源消耗规范；
- 若 \`submit_blueprints\` 校验返回错误，立即按报错修正后重新提交，提交成功后简洁确认即可。
            `.trim(),
        },
    ],
};

const REUSED_SETUP_GROUP_IDS = new Set(['character_setup', 'destiny_adapter']);

export function buildForgeAgentPrompt(setupPromptPatch?: AgentPromptPatch): string {
    const reusedGroups: PromptGroup[] = setupAgentPromptGroups
        .filter(group => REUSED_SETUP_GROUP_IDS.has(group.id))
        .map(group => ({
            ...group,
            content: group.content.filter(entry => entry.id !== 'destiny_mvu_mapping'),
        }))
        .filter(group => group.content.length > 0);
    return buildAgentPrompt(applyPromptPatch([FORGE_HEADER_GROUP, ...reusedGroups], setupPromptPatch));
}
