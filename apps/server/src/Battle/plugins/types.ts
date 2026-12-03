import type { ResolvedModBundle } from '../mods/types.js';
import type { PromptGroup } from '../../Agent/prompts/buildAgentPrompt.js';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { Unit } from '../Unit/Unit.js';
import type { World } from '../World/World.js';
import type { GridCoord2D } from '../World/radiusHelper.js';

export type RestoreAction = () => void;
export interface StepHazard {
    kind: string;
    label: string;
    detail?: string;
}
export interface StepRuleContribution {
    blocked?: boolean;
    extraMoveCost?: number;
    hazards?: StepHazard[];
}
export interface TurnStartHookInput {
    world: World;
    unitId: string;
    isDelayed: boolean;
    extras: Record<string, unknown>;
}
export interface RoundEndHookInput {
    world: World;
    round: number;
    extras: Record<string, unknown>;
}
export interface UnitMovedHookInput {
    world: World;
    unitId: string;
    from: GridCoord2D;
    to: GridCoord2D;
    style: string;
    path?: GridCoord2D[];
}
export interface MoveStepHookInput {
    world: World;
    unit: Unit;
    from: GridCoord2D;
    to: GridCoord2D;
}
export interface BattleRecordHookInput {
    unitNames: Map<string, string>;
    appendixLines: string[];
}
export interface PluginExternalTool {
    tool: AgentTool;
    activityLabel?: string | ((args: unknown) => string);
}
export interface PluginOperationTool extends PluginExternalTool {
    isActionEffect?: boolean | ((args: unknown) => boolean);
}
export interface PluginPlayerAction {
    kind: 'pluginAction';
    pluginId: string;
    action: string;
    payload?: Record<string, unknown>;
}

export interface BattlePlugin<TState = unknown> {
    readonly id: string;
    readonly version: string;
    readonly name?: string;
    readonly description?: string;
    applyModBundle?(state: TState, bundle: ResolvedModBundle): void;
    getPromptGroups?(role: 'setup' | 'battle'): PromptGroup[];
    parsePlayerAction?(rawAction: unknown): PluginPlayerAction | null;
    handlePlayerAction?(state: TState, input: { world: World; actorUnit: Unit; action: string; payload?: Record<string, unknown> }): string;
    createState?(world: World): TState;
    captureSnapshot?(state: TState): RestoreAction;
    onTurnStart?(state: TState, input: TurnStartHookInput): void;
    onRoundEnd?(state: TState, input: RoundEndHookInput): void;
    onUnitMoved?(state: TState, input: UnitMovedHookInput): void;
    evaluateMoveStep?(state: TState, input: MoveStepHookInput): StepRuleContribution | void;
    getExternalTools?(world: World): PluginExternalTool[];
    getOperationTools?(world: World): PluginOperationTool[];
    contributeWorldView?(world: World, state: TState, view: Record<string, unknown>): void;
    serializeCatalog?(world: World, state: TState): unknown;
    serializeClientState?(world: World, state: TState): unknown;
    onFormatBattleRecord?(state: TState, input: BattleRecordHookInput): void;
}
