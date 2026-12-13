import assert from 'node:assert/strict';
import test from 'node:test';

test('选中推挤时仅高亮相邻可推物件，选中交互时高亮相邻任意非撤离点物件', async () => {
    const layers = await import(new URL('../../../battle-ui/src/board/terrainLayers.js', import.meta.url).href) as {
        canInteractProp: (prop: unknown, actor: unknown, battle: unknown, state?: unknown) => boolean;
        canShoveProp: (prop: unknown, actor: unknown, battle: unknown, state?: unknown) => boolean;
        isPropTargetableByAction: (prop: unknown, selected: unknown, actor: unknown, battle: unknown, state?: unknown) => boolean;
    };

    const actor = {
        id: 'u1', name: '战士', teamId: 'ally', position: { x: 2, y: 2 },
        resources: { HP: { current: 20, max: 20 }, BONUS_ACTION: { current: 1, max: 1 } },
    };
    const battle = {
        width: 6, height: 6, heights: Array.from({ length: 6 }, () => Array(6).fill(0)),
        units: [actor], playerUnitIds: ['u1'], currentUnitId: 'u1', needsPlayerInput: true, busy: false,
    };
    const state = { battle, loading: false, playing: false };

    const nearBoulder = { id: 'p1', name: '滚石', gridPosition: { x: 3, y: 2 }, pushable: true };
    const farBoulder = { id: 'p2', name: '远处滚石', gridPosition: { x: 5, y: 2 }, pushable: true };
    const nearIceWall = { id: 'p3', name: '冰墙', gridPosition: { x: 2, y: 3 }, pushable: false };
    const evacProp = { id: 'p4', name: '撤离点', category: 'evacuation', gridPosition: { x: 2, y: 1 }, pushable: false };

    const shoveSelected = { kind: 'skill', entry: { id: 's_shove', kind: 'shove' }, targeting: { mode: 'unit' } };
    const interactSelected = { kind: 'skill', entry: { id: 's_interact', kind: 'interact' }, targeting: { mode: 'unit' } };
    const attackSelected = { kind: 'skill', entry: { id: 's_atk', kind: 'basicAttack' }, targeting: { mode: 'unit' } };

    assert.equal(layers.canShoveProp(nearBoulder, actor, battle, state), true);
    assert.equal(layers.canShoveProp(farBoulder, actor, battle, state), false);
    assert.equal(layers.canShoveProp(nearIceWall, actor, battle, state), false);

    assert.equal(layers.isPropTargetableByAction(nearBoulder, shoveSelected, actor, battle, state), true);
    assert.equal(layers.isPropTargetableByAction(farBoulder, shoveSelected, actor, battle, state), false);
    assert.equal(layers.isPropTargetableByAction(nearIceWall, shoveSelected, actor, battle, state), false);
    assert.equal(layers.isPropTargetableByAction(evacProp, shoveSelected, actor, battle, state), false);

    // 选中交互时，相邻 1 格内的任意非撤离点物件均可选，远处与撤离点不可选
    assert.equal(layers.canInteractProp(nearBoulder, actor, battle, state), true);
    assert.equal(layers.canInteractProp(nearIceWall, actor, battle, state), true);
    assert.equal(layers.canInteractProp(farBoulder, actor, battle, state), false);
    assert.equal(layers.canInteractProp(evacProp, actor, battle, state), false);
    assert.equal(layers.isPropTargetableByAction(nearIceWall, interactSelected, actor, battle, state), true);
    assert.equal(layers.isPropTargetableByAction(farBoulder, interactSelected, actor, battle, state), false);
    assert.equal(layers.isPropTargetableByAction(evacProp, interactSelected, actor, battle, state), false);

    // 常规攻击依然可以点选冰墙，但不会把绿色撤离点当成攻击目标
    assert.equal(layers.isPropTargetableByAction(nearIceWall, attackSelected, actor, battle, state), true);
    assert.equal(layers.isPropTargetableByAction(evacProp, attackSelected, actor, battle, state), false);
});
