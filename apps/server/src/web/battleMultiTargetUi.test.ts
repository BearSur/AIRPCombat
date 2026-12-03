import assert from 'node:assert/strict';
import test from 'node:test';

test('可重复多目标点满上限后再点已选目标清空该目标计数并保留其他目标', async () => {
    const stateMod = await import(new URL('../../../battle-ui/src/state.js', import.meta.url).href) as {
        ui: Record<string, any>;
    };
    const dock = await import(new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href) as {
        pickMultiTarget: (
            target: { kind: 'unit'; unitId: string } | { kind: 'cell'; x: number; y: number },
            targeting: { maxTargets: number; allowDuplicate: boolean },
        ) => void;
    };

    const prevTargets = [...stateMod.ui.multiTargets];
    try {
        stateMod.ui.multiTargets = [];
        const magicMissile = { maxTargets: 3, allowDuplicate: true };
        const a = { kind: 'unit' as const, unitId: 'u_a' };
        const b = { kind: 'unit' as const, unitId: 'u_b' };
        const c = { kind: 'unit' as const, unitId: 'u_c' };

        // 0,0 -> 1,0 -> 1,1 -> 1,2（满额）
        dock.pickMultiTarget(a, magicMissile);
        dock.pickMultiTarget(b, magicMissile);
        dock.pickMultiTarget(b, magicMissile);
        assert.deepEqual(stateMod.ui.multiTargets.map((t: { unitId: string }) => t.unitId), ['u_a', 'u_b', 'u_b']);

        // 满额时点未选目标 C：不误改已分配目标
        dock.pickMultiTarget(c, magicMissile);
        assert.deepEqual(stateMod.ui.multiTargets.map((t: { unitId: string }) => t.unitId), ['u_a', 'u_b', 'u_b']);

        // 满额时再点 B：清空 B 的全部次数，保留 A -> 1,0
        dock.pickMultiTarget(b, magicMissile);
        assert.deepEqual(stateMod.ui.multiTargets.map((t: { unitId: string }) => t.unitId), ['u_a']);

        // 继续点 A 两次填满 3,0，再点 A 全部清空 -> 0,0
        dock.pickMultiTarget(a, magicMissile);
        dock.pickMultiTarget(a, magicMissile);
        assert.equal(stateMod.ui.multiTargets.length, 3);
        dock.pickMultiTarget(a, magicMissile);
        assert.deepEqual(stateMod.ui.multiTargets, []);

        // 不可重复多目标保持原有单选切换行为
        const unique = { maxTargets: 2, allowDuplicate: false };
        dock.pickMultiTarget(a, unique);
        dock.pickMultiTarget(b, unique);
        dock.pickMultiTarget(a, unique);
        assert.deepEqual(stateMod.ui.multiTargets.map((t: { unitId: string }) => t.unitId), ['u_b']);
    } finally {
        stateMod.ui.multiTargets = prevTargets;
    }
});
