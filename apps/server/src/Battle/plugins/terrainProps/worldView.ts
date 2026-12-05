import type { MapProp, SurfaceEffect, TerrainPropsState } from './types.js';

export function serializeEntity(entity: MapProp | SurfaceEffect) {
    return structuredClone({
        ...entity,
        ...('gridPosition' in entity && { pushable: entity.pushable ?? false }),
        effect: Object.fromEntries(entity.effect), specialRules: Object.fromEntries(entity.specialRules),
    });
}

export function serializeClientState(state: TerrainPropsState) {
    return { surfaceEffects: state.surfaceEffects.map(serializeEntity), props: state.props.map(serializeEntity) };
}

export function contributeWorldView(state: TerrainPropsState, view: Record<string, unknown>) {
    if (state.surfaceEffects.length) view.surfaceEffects = state.surfaceEffects.map(serializeEntity);
    if (state.props.length) view.props = state.props.map(serializeEntity);
}
