import type { AgentTool } from '@earendil-works/pi-agent-core';
import { findFastestPath } from '../../Battle/World/pathfinding.js';
import type { World } from '../../Battle/World/World.js';
import { isOpposingUnit } from './observerVisibility.js';
import { findUnit, jsonResult, readObject, readString, stringParameter } from './toolHelpers.js';

export class PreviewMovePathTool implements AgentTool {
    name = 'preview_move_path';
    label = '预查移动路径';
    description = '查询最快步行路径、MOVE 代价、当前剩余 MOVE、沿途危险和潜在借机者。';
    parameters = {
        type: 'object', additionalProperties: false, required: ['unitId', 'x', 'y'],
        properties: { unitId: stringParameter, x: { type: 'integer' }, y: { type: 'integer' } },
    };

    constructor(private readonly world: World, private readonly viewerTeamId?: string) {}

    async execute(_callId: string, params: unknown) {
        const { unitId, x, y } = readObject(params, ['unitId', 'x', 'y']);
        const unit = findUnit(this.world, readString(unitId, 'unitId'));
        if (isOpposingUnit(unit, this.viewerTeamId)) throw new Error('仅可预查己方单位的移动路径');
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
            throw new Error('目标坐标必须是整数');
        }
        const remainingMove = unit.resources.MOVE?.current ?? 0;
        const blocked = (blockedReason: string) => jsonResult({
            reachable: false, withinCurrentMove: false, moveCost: null, remainingMove, blockedReason,
            path: [], hazards: [], opportunityAttackers: [],
        });
        if ((unit.resources.HP?.current ?? 0) <= 0) return blocked('单位已倒下');
        if (!this.world.battleMap.grids[y]?.[x]) return blocked('目标格超出地图范围');
        if (this.world.units.some(other => other !== unit && (other.resources.HP?.current ?? 0) > 0
            && other.gridPosition.x === x && other.gridPosition.y === y)) return blocked('目标格被存活单位占用');
        const preview = findFastestPath(this.world, unit, { x, y });
        if (!preview.reachable) return blocked('无可达步行路径');
        return jsonResult({ ...preview, withinCurrentMove: preview.moveCost <= remainingMove, remainingMove, blockedReason: null });
    }
}
