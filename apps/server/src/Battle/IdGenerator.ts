export type EntityType = string;
export type IdCounters = Record<EntityType, number> & typeof coreCounters;

const coreCounters = { unit: 0, skill: 0, item: 0, equipment: 0, buff: 0 };

function validatePrefix(prefix: string): void {
    if (typeof prefix !== 'string' || !/^[a-z][a-z0-9_]*$/.test(prefix)) {
        throw new Error('无效的 ID 前缀：' + prefix);
    }
}

export class IdGenerator {
    #counters = new Map<string, number>();

    constructor(counters: Partial<IdCounters> = {}) {
        const initial: IdCounters = { ...coreCounters };
        for (const [prefix, count] of Object.entries(counters)) {
            validatePrefix(prefix);
            if (count !== undefined) initial[prefix] = count;
        }
        this.restore(initial);
    }

    next(prefix: EntityType): string {
        validatePrefix(prefix);
        const count = (this.#counters.get(prefix) ?? 0) + 1;
        if (!Number.isSafeInteger(count)) throw new Error('ID 计数已达到上限：' + prefix);
        this.#counters.set(prefix, count);
        return prefix + '_' + count;
    }

    toJSON(): IdCounters {
        return { ...coreCounters, ...Object.fromEntries(this.#counters) };
    }

    // 所有前缀校验成功后再替换计数，丢弃快照之后创建的前缀。
    restore(counters: IdCounters): void {
        const entries = Object.entries(counters);
        for (const prefix of Object.keys(coreCounters)) {
            if (!Object.hasOwn(counters, prefix)) throw new Error('缺少核心 ID 计数：' + prefix);
        }
        for (const [prefix, count] of entries) {
            validatePrefix(prefix);
            if (!Number.isSafeInteger(count) || count < 0) throw new Error('ID 计数必须是非负安全整数');
        }
        this.#counters = new Map(entries);
    }
}
