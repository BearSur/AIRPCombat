import { dynamicState } from '../dynamicEntities/state.js';
import { removeTool } from '../dynamicEntities/tools.js';
import { appendDepartureRecord, evacuatedIds } from '../dynamicEntities/summaries.js';
import { terrainState } from './state.js';
import type { BattlePlugin, StepHazard } from '../types.js';
import type { ResolvedModBundle } from '../../mods/types.js';
import { getCellHeight, gridDistance3D121, type GridCoord2D } from '../../World/radiusHelper.js';
import { terrainPropsPromptGroups } from '../../../Agent/prompts/definitions/terrainPropsPromptGroups.js';
import { resolveCatalog } from './catalog.js';
import { cellKey, captureSnapshot, tickDuration } from './state.js';
import { pluginId, type MapProp, type TerrainPropsState } from './types.js';
import { operationTools, previewTool } from './tools.js';
import { contributeWorldView, serializeClientState } from './worldView.js';

export class PropActionError extends Error {}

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
    const terrainId = state.terrainByCell.get(cellKey(to)) ?? 'normal';
    const terrain = state.terrains[terrainId]!;
    const hazards: StepHazard[] = [];
    if (terrainId !== 'normal' || terrain.hazardLabel) {
        hazards.push({ kind: 'terrain', label: terrain.hazardLabel ?? terrain.name, detail: terrain.rules });
    }
    let blocked = !terrain.passable;
    let difficultCost = terrainId === 'difficult' ? terrain.extraMoveCost ?? 0 : 0;
    let otherCost = terrainId === 'difficult' ? 0 : terrain.extraMoveCost ?? 0;
    for (const surface of state.surfaceEffects) {
        if (!surface.cells.some(cell => cell.x === to.x && cell.y === to.y)) continue;
        const preset = state.surfacePresets[surface.type]!;
        const cost = preset.extraMoveCost ?? 0;
        if (surface.type === 'rubble' || surface.type === 'web') difficultCost = Math.max(difficultCost, cost);
        else otherCost += cost;
        hazards.push({ kind: 'surface', label: preset.hazardLabel ?? surface.name, detail: surface.description });
    }
    for (const prop of state.props) {
        if (prop.gridPosition.x !== to.x || prop.gridPosition.y !== to.y) continue;
        if (prop.blocksMovement) blocked = true;
        else hazards.push({ kind: 'prop', label: prop.hazardLabel ?? prop.name, detail: describeProp(prop) });
    }
    return { blocked, extraMoveCost: difficultCost + otherCost, hazards };
}

export function createTerrainPropsPlugin(bundle: ResolvedModBundle): BattlePlugin<TerrainPropsState> {
    const catalog = resolveCatalog(bundle);
    return {
        id: pluginId, version: '1', name: '地形与物件',
        createState: () => ({ ...catalog, terrainByCell: new Map(), surfaceEffects: [], props: [], departures: { removedUnits: [], changesLog: [] } }),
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
        serializeCatalog: (_, state) => ({ terrains: state.terrains, surfaceEffects: state.surfacePresets, propPresets: state.propPresets }),
        serializeClientState: (_, state) => ({ ...serializeClientState(state), ...evacuatedIds(state.departures) }),
        parsePlayerAction(raw) {
            if (!raw || typeof raw !== 'object' || !('kind' in raw) || raw.kind !== 'interact') return null;
            if (!('propId' in raw) || typeof raw.propId !== 'string' || !raw.propId.trim()) return null;
            return { kind: 'pluginAction', pluginId, action: 'interact', payload: { propId: raw.propId } };
        },
        handlePlayerAction(state, { world, actorUnit, action, payload }) {
            if (action !== 'interact') throw new PropActionError('不支持的物件操作');
            const prop = state.props.find(entry => entry.id === payload?.propId);
            if (!prop?.interactive) throw new PropActionError('物件不存在或不可交互');
            const raised = (cell: GridCoord2D) => ({ ...cell, height: getCellHeight(world.battleMap, cell.x, cell.y) });
            if (gridDistance3D121(raised(actorUnit.gridPosition), raised(prop.gridPosition)) > 1) {
                throw new PropActionError('只能与相邻 1 格内的物件交互');
            }
            return `${actorUnit.name}（${actorUnit.id}）对${describeProp(prop)}执行「${prop.interactLabel ?? '交互'}」，请按物件规则结算。`;
        },
    };
}
