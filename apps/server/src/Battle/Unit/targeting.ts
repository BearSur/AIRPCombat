export const areaShapes = ['circle', 'ring', 'line', 'cone', 'sector'] as const;
export type AreaShape = typeof areaShapes[number];
export const selfAreaShapes = ['circle', 'ring'] as const;
export type SelfAreaShape = typeof selfAreaShapes[number];
export const areaOrigins = ['self', 'target'] as const;
export type AreaOrigin = typeof areaOrigins[number];

export type ActionTargeting =
    | { readonly mode: 'unit' }
    | { readonly mode: 'cell' }
    | {
        readonly mode: 'area';
        readonly radius: number;
        readonly shape?: AreaShape;
        readonly innerRadius?: number;
        readonly width?: number;
        readonly angleDegrees?: number;
        readonly origin?: AreaOrigin;
    }
    | {
        readonly mode: 'self';
        readonly radius?: number;
        readonly shape?: SelfAreaShape;
        readonly innerRadius?: number;
    }
    | { readonly mode: 'any' };

export const DEFAULT_ACTION_TARGETING: ActionTargeting = { mode: 'any' };

export function resolveActionTargeting(targeting?: ActionTargeting): ActionTargeting {
    return targeting ?? DEFAULT_ACTION_TARGETING;
}

export function isDirectionalTargeting(targeting?: ActionTargeting): boolean {
    if (targeting?.mode !== 'area') return false;
    return targeting.shape === 'line' || targeting.shape === 'cone' || targeting.shape === 'sector';
}
