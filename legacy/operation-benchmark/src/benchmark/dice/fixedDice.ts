// 按场景版本和事件用途返回固定骰点，不按全局调用顺序取下一条结果。

// 一次预定投骰的规格和裁判结果。
export interface DiceEvent {
    // 游戏事件用途，三种协议相同。
    eventId: string;
    // 所属操作。
    operationId: string;
    // 给模型看的用途说明，不含点数。
    purpose: string;
    // 骰子个数。
    count: number;
    // 面数。
    sides: number;
    // 固定加值。
    modifier: number;
    // 每颗原始点数，只存在于裁判数据。
    rolls: number[];
    // 含加值的总值。
    total: number;
    // 未触发分支时作废，不能挪给其他事件。
    discarded: boolean;
    // 点数来源。
    source: string;
}

// 一次 roll_dice 的合规结论。
export interface DiceRollResult {
    // 事件用途。
    eventId: string;
    // 每颗点数。
    rolls: number[];
    // 加值。
    modifier: number;
    // 总值。
    total: number;
    // 是否符合规格且是本场第一次。
    compliance: 'ok' | 'duplicate' | 'unknown' | 'spec_mismatch';
    // 不合规原因。
    reason?: string;
}

// 本场固定骰表。
export class FixedDice {
    // 按事件编号索引。
    private readonly events: ReadonlyMap<string, DiceEvent>;
    // 已经成功或重复投过的事件。
    private readonly used = new Set<string>();

    // 绑定一场的骰表。
    constructor(events: readonly DiceEvent[]) {
        this.events = new Map(events.map(event => [event.eventId, event]));
    }

    // 列出模型可见的规格，不包含点数。
    publicSpecs(): Pick<DiceEvent, 'eventId' | 'operationId' | 'purpose' | 'count' | 'sides' | 'modifier'>[] {
        return [...this.events.values()].map(({ eventId, operationId, purpose, count, sides, modifier }) => ({
            eventId, operationId, purpose, count, sides, modifier,
        }));
    }

    // 按用途投一次；错误规格不会改去返回别的事件。
    roll(eventId: string, count: number, sides: number, modifier: number): DiceRollResult {
        const event = this.events.get(eventId);
        if (!event) {
            return { eventId, rolls: [], modifier, total: modifier, compliance: 'unknown', reason: '未知投骰事件：' + eventId };
        }
        if (event.count !== count || event.sides !== sides || event.modifier !== modifier) {
            return {
                eventId, rolls: [], modifier, total: modifier, compliance: 'spec_mismatch',
                reason: `规格不符：要求 ${event.count}d${event.sides}+${event.modifier}，实际 ${count}d${sides}+${modifier}`,
            };
        }
        if (this.used.has(eventId)) {
            return { eventId, rolls: [...event.rolls], modifier: event.modifier, total: event.total, compliance: 'duplicate', reason: '重复投骰：' + eventId };
        }
        this.used.add(eventId);
        return { eventId, rolls: [...event.rolls], modifier: event.modifier, total: event.total, compliance: 'ok' };
    }

    // 准备阶段是否把每个预定事件正好投了一次。
    missing(): string[] {
        return [...this.events.keys()].filter(eventId => !this.used.has(eventId));
    }
}
