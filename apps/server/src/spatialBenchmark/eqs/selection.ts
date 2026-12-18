import type { EqsQuery } from '../../Agent/prompts/eqs.js';
import type { Candidate } from './search.js';

type Preference = NonNullable<EqsQuery['orderBy']>[number];

function value(c: Candidate, key: Preference): number {
    switch (key) {
        case 'move': return c.moveCost;
        case 'height': return -c.groundHeight;
        case 'farther': return -c.distances![0]!;
        case 'closer': return c.distances![0]!;
        case 'castDistance': return c.shot!.castDistance;
        case 'enemies': return -c.shot!.hitEnemyIds.length;
        case 'allies': return -c.shot!.hitAllyIds.length;
        case 'delay': return -(c.approach!.moveCost ?? Infinity);
    }
}

function outcome(c: Candidate) {
    return JSON.stringify([
        c.hazards, c.opportunityAttackers, c.shot?.hitEnemyIds, c.shot?.hitAllyIds,
        c.shot?.hitSelf, c.shot?.coveredPropIds, c.approach, c.shove?.endPos,
    ]);
}

// 只在完整验证后压缩输出。保留排序首选，优先展示不同风险、不同受影响对象的方案。
export function selectCandidates(candidates: Candidate[], query: EqsQuery) {
    const limit = query.limit ?? 4;
    const order: Preference[] = [...(query.orderBy ?? []), 'move'];
    candidates.sort((a, b) => {
        for (const key of order) {
            const diff = value(a, key) - value(b, key);
            if (diff) return diff;
        }
        return a.moveTo.y - b.moveTo.y || a.moveTo.x - b.moveTo.x;
    });
    const picked = new Set<Candidate>();
    const outcomes = new Set<string>();
    const positions = new Set<string>();
    function add(c: Candidate) {
        if (picked.size >= limit) return;
        picked.add(c);
        outcomes.add(outcome(c));
        positions.add(JSON.stringify(c.moveTo));
    }
    if (candidates[0]) add(candidates[0]);
    if (query.risk === 'compare') {
        const safe = candidates.find(c => !c.hazards.length && !c.opportunityAttackers.length);
        if (safe) add(safe);
    }
    for (const c of candidates) {
        if (picked.size === limit) break;
        if (!outcomes.has(outcome(c))) add(c);
    }
    for (const c of candidates) {
        if (picked.size === limit) break;
        if (!positions.has(JSON.stringify(c.moveTo))) add(c);
    }
    return [...picked];
}
