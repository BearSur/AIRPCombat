import { compile } from '@earendil-works/pi-schema';
import { tacticParameters, type EqsQuery } from '../../Agent/prompts/eqs.js';
import type { World } from '../../Battle/World/World.js';
import { search } from './search.js';

const schema = compile(tacticParameters);

function expand(input: unknown): EqsQuery {
    if (!schema.check(input)) throw new Error('预设参数错误：' + JSON.stringify(schema.errors(input)));
    const { unitId, intent } = input;
    switch (intent.kind) {
        case 'close':
            return { unitId, distances: [{ to: intent.targetId, max: intent.within }] };
        case 'retreat':
            return { unitId, distances: [{ to: intent.enemyId, min: intent.atLeast }], orderBy: ['farther', 'move'] };
        case 'guard':
        case 'kite':
            return {
                unitId,
                ...(intent.kind === 'kite' && { distances: [{ to: intent.enemyId, max: intent.myRange }] }),
                approach: {
                    enemyId: intent.enemyId, targetId: intent.kind === 'guard' ? intent.protectId : unitId,
                    range: intent.range, budget: intent.budget, require: 'blocked',
                },
            };
        case 'blast':
            return {
                unitId, area: { shape: 'circle', range: intent.range, radius: intent.radius,
                    include: [intent.targetId], avoidAllies: true },
                orderBy: ['enemies', 'move'],
            };
    }
}

export function runTactic(world: World, input: unknown, viewerTeamId?: string) {
    const query = expand(input);
    return { query, result: search(world, query, viewerTeamId) };
}
