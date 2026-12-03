import type { BattlePlugin } from '../types.js';
import {
    dynamicEntitiesBattlePromptGroups,
    dynamicEntitiesSetupPromptGroups,
} from '../../../Agent/prompts/definitions/dynamicEntitiesPromptGroups.js';
import { buildForgeAgentPrompt } from '../../../Agent/prompts/forgeAgentPrompt.js';
import { pluginId, type DynamicEntitiesState } from './types.js';
import { captureSnapshot, createState, dynamicState } from './state.js';
import { forgeTool, type ForgeOptions } from './forgeRunner.js';
import { operationTools } from './tools.js';
import { unitSummary, skillSummary, equipmentSummary, itemSummary } from './summaries.js';

export function createDynamicEntitiesPlugin(options: ForgeOptions = {}): BattlePlugin<DynamicEntitiesState> {
    const resolvedForgeOptions: ForgeOptions = {
        ...options,
        forgeSystemPrompt: options.forgeSystemPrompt ?? buildForgeAgentPrompt(),
    };
    return {
        id: pluginId, version: '1', name: '动态实体', createState, captureSnapshot,
        getOperationTools: operationTools,
        getExternalTools: world => [forgeTool(dynamicState(world)!, resolvedForgeOptions)],
        getPromptGroups: role => (role === 'setup'
            ? [...dynamicEntitiesSetupPromptGroups]
            : [...dynamicEntitiesBattlePromptGroups]),
        contributeWorldView(_, { blueprints }, view) {
            const { units, skills, equipments, items } = blueprints;
            if (!units.size && !skills.size && !equipments.size && !items.size) return;
            view.blueprints = {
                units: Array.from(units.values(), unitSummary), skills: Array.from(skills.values(), skillSummary),
                equipments: Array.from(equipments.values(), equipmentSummary), items: Array.from(items.values(), itemSummary),
            };
        },
        serializeClientState(_, { removedUnits, blueprints }) {
            const { units, skills, equipments, items } = blueprints;
            return { removedUnitIds: removedUnits.map(entry => entry.unit.id),
                blueprintCounts: { units: units.size, skills: skills.size, equipments: equipments.size, items: items.size } };
        },
        onFormatBattleRecord({ removedUnits, changesLog }, { unitNames, appendixLines }) {
            for (const { unit } of removedUnits) unitNames.set(unit.id, unit.name);
            if (changesLog.length) appendixLines.push('战中变动', ...changesLog);
        },
    };
}
