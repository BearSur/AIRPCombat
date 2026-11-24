export type EntityType = 'unit' | 'skill' | 'item' | 'equipment' | 'buff';

// 保存每种实体最后使用的序号，供存档恢复时继续分配。
export type IdCounters = Record<EntityType, number>;

// 每场战斗使用一个实例，ID 只保证在该场战斗内唯一。
export class IdGenerator {
    #counters: IdCounters;

    constructor(counters: Partial<IdCounters> = {}) {
        this.#counters = {
            unit: counters.unit ?? 0,
            skill: counters.skill ?? 0,
            item: counters.item ?? 0,
            equipment: counters.equipment ?? 0,
            buff: counters.buff ?? 0,
        };

        for (const count of Object.values(this.#counters)) {
            if (!Number.isSafeInteger(count) || count < 0) {
                throw new Error('ID 计数必须是非负安全整数');
            }
        }
    }

    next(type: EntityType): string {
        const previousCount = this.#counters[type];
        if (previousCount === Number.MAX_SAFE_INTEGER) {
            throw new Error('ID 计数已达到上限：' + type);
        }
        const nextCount = previousCount + 1;
        this.#counters[type] = nextCount;
        return type + '_' + nextCount;
    }

    // 返回副本，外部修改快照不会改变生成器；JSON.stringify 也使用此方法。
    toJSON(): IdCounters {
        return { ...this.#counters };
    }

    // 原地恢复全部计数；先校验并复制，失败时不改变当前计数。
    restore(counters: IdCounters): void {
        for (const type of ['unit', 'skill', 'item', 'equipment', 'buff'] as const) {
            const requestedCount = counters[type];
            if (!Number.isSafeInteger(requestedCount) || requestedCount < 0) {
                throw new Error('ID 计数必须是非负安全整数');
            }
        }
        this.#counters = { ...counters };
    }
}
