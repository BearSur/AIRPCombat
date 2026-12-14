export { collectAreaTerrainFacts } from './areaQuery.js';
export {
    captureTerrainSnapshot,
    createTerrainState,
    describeProp,
    evaluateTerrainMoveStep,
    loadMapSeeds,
    tickTerrainDuration,
    tickTerrainOnRoundEnd,
    tickTerrainOnTurnStart,
} from './state.js';
export { createPreviewMovePathTool, createTerrainOperationTools } from './tools.js';
export { isEvacuationPoint } from './types.js';
export type { MapProp, MapPropSeed, StepHazard, StepRuleContribution, SurfaceEffect, SurfaceSeed, TerrainExpiry, TerrainState } from './types.js';
export { serializeEntity, serializeTerrainClientState } from './worldView.js';
export { previewMovePaths, setSurfaceEffect, removeSurfaceEffect, spawnProps, updateProp, removeProps } from './operations.js';
