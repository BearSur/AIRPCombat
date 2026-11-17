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
        const count = this.#counters[type];
        if (count === Number.MAX_SAFE_INTEGER) {
            throw new Error('ID 计数已达到上限：' + type);
        }
        const nextCount = count + 1;
        this.#counters[type] = nextCount;
        return type + '_' + nextCount;
    }

    // 返回副本，外部修改快照不会改变生成器；JSON.stringify 也使用此方法。
    toJSON(): IdCounters {
        return { ...this.#counters };
    }

    // 恢复到操作前的计数，撤销失败操作已经分配的 ID。
    restore(counters: IdCounters): void {
        const next: IdCounters = {
            unit: counters.unit,
            skill: counters.skill,
            item: counters.item,
            equipment: counters.equipment,
            buff: counters.buff,
        };
        for (const count of Object.values(next)) {
            if (!Number.isSafeInteger(count) || count < 0) {
                throw new Error('ID 计数必须是非负安全整数');
            }
        }
        this.#counters = next;
    }
}
