import assert from 'node:assert/strict';
import test from 'node:test';

test('变身态单位在底栏头像勋章展示变身光环与角标，未变身时不展示', async () => {
    const dock = await import(new URL('../../../battle-ui/src/hud/dock.js', import.meta.url).href) as {
        renderMedal: (unit: unknown, isInspecting?: boolean) => string;
    };

    const baseUnit = {
        id: 'u1', name: '德鲁伊', teamId: 'ally', level: 4,
        portraitUrl: 'https://portraits.superdogg.workers.dev/token2/portraits/test/druid.webp#framing=full',
        resources: { HP: { current: 24, max: 24 }, SHIELD: { current: 0, max: 0 } },
    };

    const normalHtml = dock.renderMedal(baseUnit, false);
    assert.ok(!normalHtml.includes('morph-medal-badge'));
    assert.ok(!normalHtml.includes('medal-frame transformed'));

    const transformedHtml = dock.renderMedal({ ...baseUnit, transformed: true }, false);
    assert.ok(transformedHtml.includes('morph-medal-badge'));
    assert.ok(transformedHtml.includes('medal-frame transformed'));
    assert.ok(transformedHtml.includes('变身'));
});
