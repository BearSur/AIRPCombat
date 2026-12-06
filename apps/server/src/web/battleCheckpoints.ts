import type { BattleSessionSnapshot } from '../Agent/BattleSession.js';
import type { WorldSnapshot } from '../Battle/World/WorldSnapshot.js';
import type { BattleNarration } from './battleActivity.js';

export interface CheckpointUnitSummary {
    id: string;
    name: string;
    teamId: string;
    hp: number;
    maxHp: number;
}

export interface CheckpointSummary {
    id: string;
    seq: number;
    round: number;
    actorId: string | null;
    actorName: string;
    title: string;
    actionLabel: string;
    narration: string;
    isAnchor: boolean;
    pinned: boolean;
    hasHazardSurface: boolean;
    units: CheckpointUnitSummary[];
}

type CheckpointDetails = Omit<CheckpointSummary, 'id' | 'seq' | 'pinned'>;

interface CheckpointState<TExtras> {
    world: WorldSnapshot;
    session: BattleSessionSnapshot;
    narrations: BattleNarration[];
    logCursor?: number;
    extras?: TExtras;
}

interface BattleCheckpoint<TExtras> extends CheckpointState<TExtras> {
    summary: CheckpointSummary;
}

export class BattleCheckpointStore<TExtras = Record<string, unknown>> {
    private readonly records: BattleCheckpoint<TExtras>[] = [];
    // 序号随分支重排，ID 不复用，旧客户端不能命中新分支的同序号节点。
    private nextId = 0;

    get empty(): boolean { return this.records.length === 0; }

    record(details: CheckpointDetails, state: CheckpointState<TExtras>): void {
        if (details.isAnchor !== this.empty) throw new Error('首个检查点必须是唯一的开战锚点');
        const summary = { ...details, seq: this.records.length, id: String(this.nextId++), pinned: false };
        this.records.push({ ...state, summary });
    }

    get(checkpointId: string) {
        return this.records.find(record => record.summary.id === checkpointId);
    }

    togglePin(checkpointId: string): boolean {
        const record = this.get(checkpointId);
        if (!record) return false;
        record.summary = { ...record.summary, pinned: !record.summary.pinned };
        return true;
    }

    rollbackTo(checkpointId: string) {
        const record = this.get(checkpointId);
        if (record) {
            record.world.restore();
            this.records.length = record.summary.seq + 1;
        }
        return record;
    }

    listSummaries(): CheckpointSummary[] {
        return this.records.map(({ summary }) => ({ ...summary, units: summary.units.map(unit => ({ ...unit })) }));
    }

    clear(): void {
        this.records.length = 0;
    }
}
