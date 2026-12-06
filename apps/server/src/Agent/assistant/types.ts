import type { Agent, AgentMessage, AgentTool } from '@earendil-works/pi-agent-core';
import type { BattlePhase } from '../../Battle/BattleState.js';
import type { Encounter } from '../../Battle/encounters/Encounter.js';
import type { BattleSpeech } from '../decisionAi/types.js';
import type { ReactionPolicy } from '../reactionPolicies.js';

export interface AssistantChatMessage {
    id: string;
    role: 'user' | 'assistant' | 'system_notice';
    text: string;
    round: number;
    usedGodMode?: boolean;
    createdAt: number;
}

export interface AssistantBattleStatus {
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    needsPlayerInput: boolean;
    busy: boolean;
    narration: readonly string[];
    speeches: readonly BattleSpeech[];
}

export interface AssistantCommandResult {
    ok: boolean;
    summary: string;
    addedNarrations?: readonly string[];
}

export type AssistantGodCommandResult = AssistantCommandResult;
export interface AssistantUnitControlResult { ok: boolean; summary: string }
export type AssistantReactionPolicyResult = AssistantUnitControlResult;

export interface AssistantRollbackSummary {
    round: number;
    title: string;
}

export interface AssistantAgentLike {
    state: { tools: AgentTool[]; messages: AgentMessage[]; errorMessage?: string };
    toolExecution: Agent['toolExecution'];
    prompt(input: string): Promise<void>;
    abort(): void;
    waitForIdle?(): Promise<void>;
    clearAllQueues?(): void;
}

export interface AssistantHost {
    encounter: Pick<Encounter, 'world' | 'playerUnitIds'>;
    getBattleStatus(): AssistantBattleStatus;
    createAgent(systemPrompt: string, tools: AgentTool[]): AssistantAgentLike;
    runPlayerCommand(instruction: string, endTurn: boolean, signal: AbortSignal): Promise<AssistantCommandResult>;
    runGodCommand(instruction: string, signal: AbortSignal): Promise<AssistantGodCommandResult>;
    setUnitControl(unitIds: string[], enabled: boolean): AssistantUnitControlResult | Promise<AssistantUnitControlResult>;
    setReactionPolicy(unitId: string, reactionId: string, policy: ReactionPolicy): AssistantReactionPolicyResult | Promise<AssistantReactionPolicyResult>;
    onMessagesChange?(messages: AssistantChatMessage[]): void;
}

export interface AssistantSessionOptions {
    systemPrompt?: string;
    timeoutMs?: number;
    maxCommandsPerMessage?: number;
    maxConsecutiveCommandErrors?: number;
}

export interface AssistantChatResult {
    text: string;
    usedGodMode: boolean;
}
