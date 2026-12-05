import { dynamicState } from '../dynamicEntities/state.js';
import { removeTool } from '../dynamicEntities/tools.js';
import { appendDepartureRecord, evacuatedIds } from '../dynamicEntities/summaries.js';
import type { BattlePlugin, StepHazard } from '../types.js';
import type { GridCoord2D } from '../../World/radiusHelper.js';
import { terrainPropsPromptGroups } from '../../../Agent/prompts/definitions/terrainPropsPromptGroups.js';
import { propIconCatalog } from '../../content/propIconCatalog.js';
import { captureSnapshot, terrainState, tickDuration } from './state.js';
import { pluginId, type MapProp, type TerrainPropsState } from './types.js';
import { operationTools, previewTool } from './tools.js';
import { contributeWorldView, serializeClientState } from './worldView.js';

export function describeProp(prop: MapProp) {
    const { x, y } = prop.gridPosition;
    const hp = prop.hp ? `HP ${prop.hp.current}/${prop.hp.max}` : '无耐久值';
    const rules = [prop.description, ...prop.effect.values(), ...prop.specialRules.values()];
    if (prop.blocksMovement) rules.push('阻挡移动');
    if (prop.blocksLineOfSight) rules.push('阻挡视线');
    if (prop.hazardLabel) rules.push(prop.hazardLabel);
    return `${prop.name}（${prop.id}，位置 (${x}, ${y})，${hp}）。${rules.filter(Boolean).join('，')}`;
}

function evaluateStep(state: TerrainPropsState, to: GridCoord2D) {
    const hazards: StepHazard[] = [];
    let blocked = false;
    let extraMoveCost = 0;
    for (const surface of state.surfaceEffects) {
        if (!surface.cells.some(cell => cell.x === to.x && cell.y === to.y)) continue;
        if (surface.passable === false) blocked = true;
        extraMoveCost += surface.extraMoveCost ?? 0;
        if (!surface.fromMap || surface.hazardLabel || surface.extraMoveCost) {
            hazards.push({ kind: 'surface', label: surface.hazardLabel ?? surface.name, detail: surface.description });
        }
    }
    for (const prop of state.props) {
        if (prop.gridPosition.x !== to.x || prop.gridPosition.y !== to.y) continue;
        if (prop.blocksMovement) blocked = true;
        else hazards.push({ kind: 'prop', label: prop.hazardLabel ?? prop.name, detail: describeProp(prop) });
    }
    return { blocked, extraMoveCost, hazards };
}

export function createTerrainPropsPlugin(): BattlePlugin<TerrainPropsState> {
    return {
        id: pluginId, version: '1', name: '地形与物件',
        createState: () => ({ surfaceEffects: [], props: [], departures: { removedUnits: [], changesLog: [] } }),
        captureSnapshot,
        evaluateMoveStep: (state, { to }) => evaluateStep(state, to),
        onTurnStart(state, { unitId, isDelayed, extras }) {
            if (!isDelayed) tickDuration(state, source => source === unitId, extras);
        },
        onRoundEnd(state, { world, extras }) {
            const living = new Set(world.units.filter(unit => (unit.resources.HP?.current ?? 0) > 0).map(unit => unit.id));
            tickDuration(state, source => !source || !living.has(source), extras);
        },
        getExternalTools: previewTool,
        getOperationTools(world) {
            const tools = operationTools(world);
            return dynamicState(world) ? tools : [...tools, removeTool(world, terrainState(world)!.departures, true)];
        },
        onFormatBattleRecord: (state, record) => appendDepartureRecord(state.departures, record),
        getPromptGroups: role => (role === 'battle' ? [...terrainPropsPromptGroups] : []),
        contributeWorldView: (_, state, view) => contributeWorldView(state, view),
        serializeCatalog: () => ({ propIcons: propIconCatalog }),
        serializeClientState: (_, state) => ({ ...serializeClientState(state), ...evacuatedIds(state.departures) }),
    };
}
