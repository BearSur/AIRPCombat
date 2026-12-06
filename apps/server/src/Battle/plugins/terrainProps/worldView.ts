import type { MapProp, SurfaceEffect, TerrainPropsState } from './types.js';

export function serializeEntity(entity: MapProp | SurfaceEffect, includeHidden = true) {
    const { hiddenRules, ...rest } = entity;
    return structuredClone({
        ...rest,
        ...('gridPosition' in entity && { pushable: entity.pushable ?? false }),
        effect: Object.fromEntries(entity.effect),
        specialRules: Object.fromEntries(entity.specialRules),
        ...(includeHidden && hiddenRules.size > 0 && { hiddenRules: Object.fromEntries(hiddenRules) }),
    });
}

export function serializeClientState(state: TerrainPropsState) {
    return {
        surfaceEffects: state.surfaceEffects.map(entity => serializeEntity(entity, false)),
        props: state.props.map(entity => serializeEntity(entity, false)),
    };
}

export function contributeWorldView(state: TerrainPropsState, view: Record<string, unknown>) {
    if (state.surfaceEffects.length) view.surfaceEffects = state.surfaceEffects.map(entity => serializeEntity(entity, true));
    if (state.props.length) view.props = state.props.map(entity => serializeEntity(entity, true));
}
