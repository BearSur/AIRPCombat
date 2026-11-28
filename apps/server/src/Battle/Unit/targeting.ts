export type ActionTargeting =
    | { readonly mode: 'unit' }
    | { readonly mode: 'cell' }
    | { readonly mode: 'area'; readonly radius: number }
    | { readonly mode: 'self'; readonly radius?: number }
    | { readonly mode: 'any' };

export const DEFAULT_ACTION_TARGETING: ActionTargeting = { mode: 'any' };

export function resolveActionTargeting(targeting?: ActionTargeting): ActionTargeting {
    return targeting ?? DEFAULT_ACTION_TARGETING;
}
