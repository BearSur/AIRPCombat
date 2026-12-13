import type { Unit } from '../Unit/Unit.js';
import { evaluateTerrainMoveStep } from '../terrain/state.js';
import type { StepHazard } from '../terrain/types.js';
import { getCellHeight, gridDistance3D121 } from './radiusHelper.js';
import type { GridCoord2D } from './radiusHelper.js';
import type { World } from './World.js';

export interface MovePathPreview {
    reachable: boolean;
    moveCost: number;
    diagonalStepsAdded: number;
    endDiagonalSteps: number;
    path: GridCoord2D[];
    hazards: Array<GridCoord2D & { items: StepHazard[] }>;
    opportunityAttackers: Array<{ unitId: string; unitName: string; triggerFrom: GridCoord2D }>;
}

interface PathNode {
    position: GridCoord2D;
    cost: number;
    diagonals: number;
    steps: number;
    previous?: PathNode;
    hazards: StepHazard[];
}

// 同 MOVE 时优先较短的路径，避免一次斜步与两次直步同价时出现多余拐点。
function cheaper(a: PathNode, b: PathNode): boolean {
    return a.cost < b.cost || (a.cost === b.cost && a.steps < b.steps);
}

class Frontier {
    private nodes: PathNode[] = [];

    push(node: PathNode): void {
        let index = this.nodes.push(node) - 1;
        while (index > 0) {
            const parent = Math.floor((index - 1) / 2);
            if (!cheaper(node, this.nodes[parent]!)) break;
            this.nodes[index] = this.nodes[parent]!;
            index = parent;
        }
        this.nodes[index] = node;
    }

    pop(): PathNode | undefined {
        const first = this.nodes[0];
        const last = this.nodes.pop();
        if (!last || !this.nodes.length) return first;
        let index = 0;
        while (index * 2 + 1 < this.nodes.length) {
            let child = index * 2 + 1;
            const right = this.nodes[child + 1];
            if (right && cheaper(right, this.nodes[child]!)) child++;
            if (!cheaper(this.nodes[child]!, last)) break;
            this.nodes[index] = this.nodes[child]!;
            index = child;
        }
        this.nodes[index] = last;
        return first;
    }
}

function cellKey({ x, y }: GridCoord2D): string {
    return x + ',' + y;
}

function nodeKey(node: PathNode): string {
    return cellKey(node.position) + ',' + node.diagonals % 2;
}

// 仅检查最终路径离开威胁范围的边，危险及借机均不影响寻路权重。
function collectAttackers(world: World, mover: Unit, path: GridCoord2D[]) {
    const attackers: MovePathPreview['opportunityAttackers'] = [];
    const raised = (point: GridCoord2D) => ({ ...point, height: getCellHeight(world.battleMap, point.x, point.y) });
    const positions = path.map(raised);
    const controlled = new Set(['眩晕', '冻结', '睡眠', '石化', '昏迷', '强控']);
    for (const enemy of world.units) {
        if (enemy.teamId === mover.teamId || (enemy.resources.HP?.current ?? 0) <= 0) continue;
        if (enemy.buffInstance.some(buff => buff.remainingRounds !== 0 && controlled.has(buff.name))) continue;
        const enemyPosition = raised(enemy.gridPosition);
        for (let i = 1; i < positions.length; i++) {
            if (gridDistance3D121(enemyPosition, positions[i - 1]!) === 1 &&
                gridDistance3D121(enemyPosition, positions[i]!) > 1) {
                attackers.push({ unitId: enemy.id, unitName: enemy.name, triggerFrom: path[i - 1]! });
                break;
            }
        }
    }
    return attackers;
}

export function findFastestPath(world: World, unit: Unit, destination: GridCoord2D, from: GridCoord2D = unit.gridPosition): MovePathPreview {
    const startDiagonals = world.battleState.turnDiagonalSteps?.[unit.id] ?? 0;
    const unreachable: MovePathPreview = {
        reachable: false, moveCost: Infinity, diagonalStepsAdded: 0, endDiagonalSteps: startDiagonals,
        path: [], hazards: [], opportunityAttackers: [],
    };
    const map = world.battleMap;
    function onMap({ x, y }: GridCoord2D) {
        return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
    }
    if (!onMap(destination) || !onMap(from)) return unreachable;
    const occupied = new Set(world.units.filter(other => other.id !== unit.id && (other.resources.HP?.current ?? 0) > 0)
        .map(other => cellKey(other.gridPosition)));
    function passableStep(from: GridCoord2D, to: GridCoord2D) {
        if (!onMap(to) || occupied.has(cellKey(to))) return;
        const rise = getCellHeight(map, to.x, to.y) - getCellHeight(map, from.x, from.y);
        if (Math.abs(rise) > 1) return;
        const rule = evaluateTerrainMoveStep(world.terrain, to);
        if (!rule.blocked) return { extra: rule.extraMoveCost + Number(rise > 0), hazards: rule.hazards };
    }

    const start: PathNode = { position: { x: from.x, y: from.y }, cost: 0, diagonals: startDiagonals, steps: 0, hazards: [] };
    const best = new Map([[nodeKey(start), start]]);
    const frontier = new Frontier();
    frontier.push(start);
    for (let node = frontier.pop(); node; node = frontier.pop()) {
        if (best.get(nodeKey(node)) !== node) continue;
        const from = node.position;
        if (from.x === destination.x && from.y === destination.y) {
            const path: GridCoord2D[] = [];
            const hazards: MovePathPreview['hazards'] = [];
            for (let step: PathNode | undefined = node; step; step = step.previous) {
                path.push(step.position);
                if (step.hazards.length) hazards.push({ ...step.position, items: step.hazards });
            }
            path.reverse();
            return {
                reachable: true, moveCost: node.cost, diagonalStepsAdded: node.diagonals - startDiagonals,
                endDiagonalSteps: node.diagonals, path, hazards: hazards.reverse(),
                opportunityAttackers: collectAttackers(world, unit, path),
            };
        }
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (!dx && !dy) continue;
                const to = { x: from.x + dx, y: from.y + dy };
                const step = passableStep(from, to);
                if (!step) continue;
                const diagonal = dx !== 0 && dy !== 0;
                if (diagonal && !passableStep(from, { x: to.x, y: from.y }) &&
                    !passableStep(from, { x: from.x, y: to.y })) continue;
                const next: PathNode = {
                    position: to, cost: node.cost + 1 + (diagonal ? node.diagonals % 2 : 0) + step.extra,
                    diagonals: node.diagonals + Number(diagonal), steps: node.steps + 1,
                    previous: node, hazards: step.hazards,
                };
                const key = nodeKey(next);
                const previous = best.get(key);
                if (previous && !cheaper(next, previous)) continue;
                best.set(key, next);
                frontier.push(next);
            }
        }
    }
    return unreachable;
}
