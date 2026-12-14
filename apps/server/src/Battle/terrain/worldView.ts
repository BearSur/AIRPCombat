import type { MapProp, SurfaceEffect, TerrainState } from './types.js';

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

export function serializeTerrainClientState(state: TerrainState) {
    return {
        surfaceEffects: state.surfaceEffects.map(entity => serializeEntity(entity, false)),
        props: state.props.map(entity => serializeEntity(entity, false)),
    };
}
