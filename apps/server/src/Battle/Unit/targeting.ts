export const areaShapes = ['circle', 'ring', 'line', 'cone', 'sector'] as const;
export type AreaShape = typeof areaShapes[number];
export const selfAreaShapes = ['circle', 'ring'] as const;
export type SelfAreaShape = typeof selfAreaShapes[number];
export const areaOrigins = ['self', 'target'] as const;
export type AreaOrigin = typeof areaOrigins[number];

type DiscreteTargeting = {
    readonly maxTargets?: number;
    readonly allowDuplicate?: boolean;
};

export type ActionTargeting =
    | ({ readonly mode: 'unit' } & DiscreteTargeting)
    | ({ readonly mode: 'cell' } & DiscreteTargeting)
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

export function getMaxTargets(targeting: ActionTargeting): number {
    return targeting.mode === 'unit' || targeting.mode === 'cell' ? targeting.maxTargets ?? 1 : 1;
}

export function isDirectionalTargeting(targeting?: ActionTargeting): boolean {
    if (targeting?.mode !== 'area') return false;
    return targeting.shape === 'line' || targeting.shape === 'cone' || targeting.shape === 'sector';
}
