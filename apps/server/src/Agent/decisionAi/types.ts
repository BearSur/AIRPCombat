import type { Agent, AgentEvent, AgentTool } from '@earendil-works/pi-agent-core';
import type { BattlePhase } from '../../Battle/BattleState.js';
import type { DecisionAgentSpec, Encounter } from '../../Battle/encounters/Encounter.js';
import type { BattleAgent } from '../BattleSession.js';

export type SpeechTone = 'normal' | 'taunt' | 'command' | 'threat' | 'react' | 'whisper';

export interface BattleSpeech {
    id: string;
    agentId?: string;
    unitId: string;
    unitName: string;
    text: string;
    tone: SpeechTone;
    targetUnitId?: string;
    round: number;
}

export interface DecisionAiCommandResult {
    ok: boolean;
    error?: string;
    narrations: string[];
    round: number;
    phase: BattlePhase;
    currentUnitId: string | null;
    unitStillActing: boolean;
    remainingResources?: Record<string, { current: number; max: number }>;
    unitPosition?: { x: number; y: number };
    battleFinished: boolean;
}

export interface DecisionPlayerAgent extends Pick<BattleAgent,
    'state' | 'toolExecution' | 'prompt' | 'abort' | 'waitForIdle' | 'clearAllQueues'> {
    finishTurn?: Agent['finishTurn'];
    subscribe?(listener: (event: AgentEvent) => void): () => void;
}

export type DecisionAgentFactory = (systemPrompt: string, tools: AgentTool[], spec: DecisionAgentSpec) => DecisionPlayerAgent;

export interface DecisionAgentManagerOptions {
    encounter: Encounter;
    specs?: readonly DecisionAgentSpec[];
    agentFactory: DecisionAgentFactory;
    buildSystemPrompt?: (encounter: Encounter, spec: DecisionAgentSpec) => string;
    maxCommandsPerTurn?: number;
    maxSpeechesPerTurn?: number;
    turnTimeoutMs?: number;
    reactionTimeoutMs?: number;
    maxConsecutiveCommandErrors?: number;
    onSpeech?: (speech: BattleSpeech) => void;
    onAgentCreated?: (agent: DecisionPlayerAgent, spec: DecisionAgentSpec) => void;
}

export interface DecisionReactionParams {
    targetUnitIds: readonly string[];
    event: string;
    allNarrations: readonly string[];
    allSpeeches: readonly BattleSpeech[];
    signal?: AbortSignal;
}

export interface DecisionReactionOutcome {
    agentId: string;
    agentName: string;
    unitIds: string[];
    speeches: BattleSpeech[];
    attitude?: string;
    timedOut: boolean;
    error?: string;
}

export interface DecisionReactionBatchParams {
    unitIds: readonly string[];
    activeUnitIds: readonly string[];
    event: string;
    allNarrations: readonly string[];
    allSpeeches: readonly BattleSpeech[];
    signal?: AbortSignal;
}

export interface DecisionReactionBatchResult {
    reactions: DecisionReactionOutcome[];
    skipped?: { unitId: string; reason: string }[];
}

export interface DecisionTurnParams {
    unitId: string;
    allNarrations: readonly string[];
    allSpeeches: readonly BattleSpeech[];
    executeCommand(instruction: string, allowedUnitIds: readonly string[], signal: AbortSignal): Promise<DecisionAiCommandResult>;
    signal?: AbortSignal;
}

export interface DecisionTurnOutcome {
    fallbackEnded: boolean;
    timedOut: boolean;
    error?: string;
}

export interface DecisionAgentSnapshot {
    initialized: boolean;
    messages: unknown[];
    lastSeenNarrationIndex: number;
    lastNarrations: string[];
    lastSeenSpeechIndex: number;
    lastSeenSpeechId?: string;
}

export interface DecisionAgentManagerSnapshot {
    instances: { spec: DecisionAgentSpec; state: DecisionAgentSnapshot }[];
}
