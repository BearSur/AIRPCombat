import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { AiCallRecord } from '../Agent/telemetry/aiMetrics.js';
import type { BattlePhase } from '../Battle/BattleState.js';
import type { BuffCategory, BuffSourceType } from '../Battle/Unit/BuffInstance.js';
import type { Resource } from '../Battle/Unit/Resource.js';
import type { BasicSkillKind, SkillCostSpec } from '../Battle/Unit/skill.js';
import type { ActionTargeting } from '../Battle/Unit/targeting.js';
import type { Stats } from '../Battle/Unit/Unit.js';
import type { MapPropSeed, SurfaceSeed } from '../Battle/World/mapCatalogSchema.js';
import type { GridCoord2D } from '../Battle/World/radiusHelper.js';
import type { World } from '../Battle/World/World.js';

export type ProblemCategory =
    | 'path'
    | 'positioning'
    | 'aoe'
    | 'tactical_control'
    | 'multi_constraint'
    | 'macro_placement'
    | 'reading'
    | 'distribution'
    | 'connectivity'
    | 'coordination'
    | 'mobility'
    | 'diagnostic'
    | 'scale_control'
    | 'stress_test';

export type AnswerKind = 'point' | 'point_pair' | 'path' | 'action_path' | 'point_set';

export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'extreme';
export type ScaleLevel = 'small' | 'medium' | 'large';
export type NoiseLevel = 'low' | 'medium' | 'high';

export type ClaimField =
    | 'moveCost'
    | 'worstPursuitCost'
    | 'guardCost'
    | 'scoutCost'
    | 'remainingMove'
    | 'groundHeight'
    | 'hazards'
    | 'opportunityAttackers'
    | 'hitEnemyIds'
    | 'hitAllyIds'
    | 'coveredPropNames'
    | 'fallDamageDice';

export interface BenchmarkSkillSeed {
    id: string;
    name: string;
    type?: string;
    kind?: BasicSkillKind;
    description: string;
    target?: string;
    range: string;
    cost?: string;
    costSpec?: SkillCostSpec;
    targeting?: ActionTargeting;
    effect?: Record<string, string>;
    specialRules?: Record<string, string>;
    cooldownRounds?: number;
    remainingCooldown?: number;
    maxUses?: number;
    remainingUses?: number;
}

export interface BenchmarkEquipmentSeed {
    id: string;
    name: string;
    type: string;
    slot: string;
    description: string;
    isEquipped?: boolean;
    effect?: Record<string, string>;
    specialRules?: Record<string, string>;
}

export interface BenchmarkItemSeed {
    id: string;
    name: string;
    description: string;
    count?: number;
    targeting?: ActionTargeting;
    effect?: Record<string, string>;
    specialRules?: Record<string, string>;
}

export interface BenchmarkBuffSeed {
    id: string;
    name: string;
    description: string;
    sourceId?: string;
    remainingRounds: number | null;
    effect?: Record<string, string>;
    specialRules?: Record<string, string>;
    stacks?: number;
    maxStacks?: number;
    category?: BuffCategory;
    sourceType?: BuffSourceType;
}

export interface BenchmarkUnitSeed {
    id: string;
    name: string;
    teamId: string;
    controller?: 'player' | 'agent';
    level?: number;
    gridPosition: GridCoord2D;
    stats: Stats;
    resources: Record<string, Resource>;
    skills?: BenchmarkSkillSeed[];
    items?: BenchmarkItemSeed[];
    equipments?: BenchmarkEquipmentSeed[];
    buffs?: BenchmarkBuffSeed[];
}

export interface ElevationCell {
    x: number;
    y: number;
    height: number;
}

export interface BattleSceneSeed {
    /** 若指定 mapId，则直接复用 maps.json 中的真实地图高度与（可选）默认地形；否则使用自定义宽高与高度。 */
    map:
        | {
            mapId: string;
            includeCatalogTerrain?: boolean;
            extraElevations?: ElevationCell[];
        }
        | {
            width: number;
            height: number;
            elevations?: ElevationCell[];
        };
    surfaces?: SurfaceSeed[];
    props?: MapPropSeed[];
    units: BenchmarkUnitSeed[];
    battleState: {
        phase?: BattlePhase;
        round: number;
        turnOrder: string[];
        turnIndex: number | null;
        turnDiagonalSteps?: Record<string, number>;
    };
    /** 留空时输出全局 compact world state；指定时复用阵营观察者可见性。 */
    viewerTeamId?: string;
    /** 可选覆盖 get_world_state 高度切片 padding（默认沿用引擎常量 6）。 */
    heightPadding?: number;
}

/** 连续剧本每轮开始前由脚本确定的状态变更，不受上轮模型答错影响。 */
export interface WorldStateDelta {
    narration: string;
    moveUnits?: Array<{
        unitId: string;
        to: GridCoord2D;
        resetDiagonalSteps?: boolean;
        setDiagonalSteps?: number;
    }>;
    patchResources?: Array<{
        unitId: string;
        values: Record<string, number>;
    }>;
    addBuffs?: Array<{
        unitId: string;
        buff: BenchmarkBuffSeed;
    }>;
    removeBuffNames?: Array<{
        unitId: string;
        buffName: string;
    }>;
    addSurfaces?: SurfaceSeed[];
    removeSurfaceNames?: string[];
    spawnProps?: MapPropSeed[];
    moveProps?: Array<{ propName: string; to: GridCoord2D }>;
    removePropNames?: string[];
    setElevations?: ElevationCell[];
    battleStatePatch?: {
        round?: number;
        turnOrder?: string[];
        turnIndex?: number | null;
        turnDiagonalSteps?: Record<string, number>;
    };
}

export interface PathStepInput {
    x: number;
    y: number;
    moveType?: 'walk' | 'jump';
}

export interface PointPairAnswer {
    moveTo: GridCoord2D;
    target: GridCoord2D;
}

export interface PathAnswer {
    steps: PathStepInput[];
}

export interface ActionPathAnswer extends PathAnswer {
    actionIndex: number;
    target: GridCoord2D;
}

export type SpatialAnswer =
    | GridCoord2D
    | PointPairAnswer
    | ActionPathAnswer
    | PathAnswer
    | GridCoord2D[]
    | null;

export interface ModelSpatialClaims {
    moveCost?: number;
    worstPursuitCost?: number;
    guardCost?: number;
    scoutCost?: number;
    remainingMove?: number;
    groundHeight?: number;
    hazards?: string[];
    opportunityAttackers?: string[];
    hitEnemyIds?: string[];
    hitAllyIds?: string[];
    coveredPropNames?: string[];
    fallDamageDice?: number;
}

export interface ModelSpatialResponse {
    solvable: boolean;
    answer: SpatialAnswer;
    reasoning: string;
    claims?: ModelSpatialClaims;
}

export interface ClaimCheckItem {
    field: ClaimField;
    expected: unknown;
    actual: unknown;
    matched: boolean;
}

export interface GroundTruthVisual {
    legalCells?: GridCoord2D[];
    optimalCells?: GridCoord2D[];
    optimalPath?: PathStepInput[];
    optimalPairs?: PointPairAnswer[];
}

export interface GroundTruthSummary {
    solvable: boolean;
    legalCount: number;
    optimalCount: number;
    /** 便于验题与离线 dry-run 的典型最优解样本（无解时为 null）。 */
    sampleOptimalAnswer: SpatialAnswer;
    /** 面向人类核验的最优解简要说明（如最优代价、命中数、代表坐标）。 */
    summaryText: string;
    /** 供离线 dry-run 使用的标准事实字段。 */
    sampleOptimalClaims?: ModelSpatialClaims;
    /** 供可视化查看器叠图使用的合法区/最优解几何信息。 */
    visual?: GroundTruthVisual;
}

export interface AnswerGradeOutcome {
    /** 最终是否命中（0/1 制核心判定：无解题答 null=true；有解题满足硬约束且命中最优解=true）。 */
    passed: boolean;
    /** 是否满足硬约束（无解题正确拒答时也为 true）。 */
    hardValid: boolean;
    /** 有解题下是否命中最优解；无解题正确拒答时为 true。 */
    optimalHit: boolean;
    /** 失败或未命中的显式原因。 */
    reasons: string[];
    /** 事实核验（防蒙中）明细，独立记录，不掺入复杂公式。 */
    claimChecks: ClaimCheckItem[];
    /** 事实核验一致率（无要求核验项时为 null）。 */
    claimAccuracy: number | null;
    /** 路径题或点题附带的引擎实测细节，便于报告复盘。 */
    diagnostics?: Record<string, unknown>;
}

/**
 * 题目判分器接口：不靠死板 DSL 束缚出题，
 * 题目可复用 spatialSolver 现成 helper，也可直接写强类型 TS 判定逻辑。
 */
export interface CaseEvaluator {
    solve(world: World): GroundTruthSummary;
    evaluate(
        world: World,
        response: ModelSpatialResponse,
        groundTruth: GroundTruthSummary,
    ): AnswerGradeOutcome;
}

export interface SpatialTaskSpec {
    id: string;
    title: string;
    category: ProblemCategory;
    subType: string;
    difficulty: DifficultyLevel;
    actorId?: string;
    question: string;
    answerKind: AnswerKind;
    expectSolvable: boolean;
    requiredClaims?: readonly ClaimField[];
    sourceLogRef?: string;
    evaluator: CaseEvaluator;
}

export interface SpatialCase extends SpatialTaskSpec {
    scale: {
        mapSize: ScaleLevel;
        noiseLevel: NoiseLevel;
    };
    scene: BattleSceneSeed;
}

export interface ScenarioTurn {
    turnIndex: number;
    deltaBeforeTurn?: WorldStateDelta;
    task: SpatialTaskSpec;
}

export interface ContinuousScenario {
    id: string;
    title: string;
    description: string;
    sourceLogRef?: string;
    scale: {
        mapSize: ScaleLevel;
        noiseLevel: NoiseLevel;
    };
    initialScene: BattleSceneSeed;
    turns: ScenarioTurn[];
}

export interface MapRepresentationRenderOptions {
    viewerTeamId?: string;
    padding?: number;
}

/** 地图表征扩展接口：V1 实现 compact_world_state，后续可扩展二维符号图、逐格属性等。 */
export interface MapRepresentation {
    readonly id: string;
    readonly description: string;
    render(world: World, options: MapRepresentationRenderOptions): string;
}

/** 辅助工具 / EQS 扩展接口：V1 默认 none，可扩展现行引擎工具与不同深度的 EQS。 */
export interface AssistProfile {
    readonly id: string;
    readonly description: string;
    readonly hasTools: boolean;
    createTools(world: World, viewerTeamId?: string): AgentTool[];
}

export interface TokenUsageSummary {
    calls: number;
    failedCalls: number;
    inputTokens: number;
    uncachedInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
    durationMs: number;
}

export interface GradedCaseResult {
    taskIndex?: number;
    callLogFile?: string;
    kind: 'standalone' | 'continuous_turn';
    caseId: string;
    scenarioId?: string;
    turnIndex?: number;
    title: string;
    category: ProblemCategory;
    subType: string;
    difficulty: DifficultyLevel;
    answerKind: AnswerKind;
    expectSolvable: boolean;
    representationId: string;
    assistId: string;
    model: string;
    parseOk: boolean;
    parseError?: string;
    passed: boolean;
    hardValid: boolean;
    optimalHit: boolean;
    reasons: string[];
    claimChecks: ClaimCheckItem[];
    claimAccuracy: number | null;
    groundTruthSummary: string;
    /** 模型本次作答产生的原生思考链块（例如 DeepSeek thinking / reasoning_content）。 */
    thinking: string[];
    rawReply: string;
    parsedResponse?: ModelSpatialResponse;
    /** 原始地图表征的 UTF-8 字节数，与工具往返后的上下文长度分开。 */
    worldStateBytes?: number;
    contextBytes: number;
    usage: TokenUsageSummary;
    toolCalls: Array<{ toolName: string; args: unknown }>;
    callRecords?: AiCallRecord[];
}

export interface TurnDecayBucket {
    turnIndex: number;
    total: number;
    passed: number;
    hardValid: number;
    passRate: number;
    hardValidRate: number;
    avgContextBytes: number;
    avgInputTokens: number;
    avgDurationMs: number;
}

export interface CategoryStatsBucket {
    category: ProblemCategory;
    total: number;
    passed: number;
    hardValid: number;
    passRate: number;
    hardValidRate: number;
    avgTokens: number;
    avgDurationMs: number;
}

export interface BenchmarkRunSummary {
    concurrency?: number;
    elapsedMs?: number;
    runId: string;
    createdAt: string;
    mode: 'dry-run' | 'live';
    model: string;
    thinkingLevel: string;
    representationId: string;
    assistId: string;
    totalTasks: number;
    parseOkCount: number;
    passedCount: number;
    hardValidCount: number;
    passRate: number;
    hardValidRate: number;
    solvableTotal: number;
    solvablePassed: number;
    solvableHardValid: number;
    solvableFalseNegative: number;
    unsolvableTotal: number;
    unsolvablePassed: number;
    unsolvableFalsePositive: number;
    avgClaimAccuracy: number | null;
    totalTokens: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalReasoningTokens: number;
    totalDurationMs: number;
    avgDurationMs: number;
    spatialPassed: number;
    spatialTotal: number;
    byCategory: CategoryStatsBucket[];
    continuousDecayByTurn: TurnDecayBucket[];
}
