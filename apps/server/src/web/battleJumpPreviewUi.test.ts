import assert from 'node:assert/strict';
import test from 'node:test';

test('跳跃本地预判支持抛物线、高墙/障碍/预算截断、坠伤与起跳借机，且中间格不显示浮字', async () => {
    const targeting = await import(new URL('../../../battle-ui/src/targeting.js', import.meta.url).href) as {
        resolveJumpPreview: (actor: unknown, targetCell: { x: number; y: number }, battle: unknown) => {
            reachable: boolean;
            canConfirm: boolean;
            clipped: boolean;
            destCell: { x: number; y: number };
            blockedAt: { x: number; y: number } | null;
            moveCost: number;
            climbCost: number;
            fallDamageDice: number;
            landingTerrainNames: string[];
            landingDangerLabels: string[];
            takeoffOpportunityAttackers: string[];
            hasDanger: boolean;
        };
    };
    const overlay = await import(new URL('../../../battle-ui/src/board/overlay.js', import.meta.url).href) as {
        buildJumpPreviewShapes: (
            board: { width: number; height: number; tiles: Array<{ renderLevel: number }> },
            scene: { heightScale: number; turn: number; project: (x: number, y: number, z: number) => [number, number, number] },
            actor: unknown,
            targetCell: { x: number; y: number },
            battle: unknown,
        ) => string[];
    };

    const actor = {
        id: 'u1', name: '战士', teamId: 'ally', position: { x: 1, y: 1 },
        resources: { HP: { current: 20, max: 20 }, MOVE: { current: 4, max: 6 }, BONUS_ACTION: { current: 1, max: 1 } },
        buffs: [],
    };
    const enemy = {
        id: 'u2', name: '守卫', teamId: 'enemy', position: { x: 1, y: 0 },
        resources: { HP: { current: 20, max: 20 } },
        buffs: [],
    };
    const heights = [
        [0, 3, 0, 0, 0, 0, 0], // (1,0)与起点同高3，使守卫在3D相邻1格内
        [0, 3, 0, 4, 0, 0, 0], // (1,1)高3，(2,1)平地，(3,1)高4挡墙，(4,1)平地
        [0, 3, 0, 0, 0, 0, 0], // (1,2)高3，(4,2)平地（高差3 -> 1d3坠伤）
        [0, 0, 0, 0, 0, 0, 0],
    ];
    const battle = {
        width: 7,
        height: 4,
        heights,
        units: [actor, enemy],
        catalog: { 'builtin.terrain-props': { propIcons: [] } },
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [
                    { id: 'map_chasm', name: '裂谷', fromMap: true, passable: false, cells: [{ x: 2, y: 2 }] },
                    { id: 's_mid', name: '中间火海', hazardLabel: '火焰灼烧', cells: [{ x: 3, y: 2 }] },
                    { id: 's_end', name: '落点火海', hazardLabel: '火焰灼烧', cells: [{ x: 4, y: 2 }] },
                ],
                props: [
                    { id: 'wall', name: '冰墙', gridPosition: { x: 3, y: 3 }, blocksMovement: true, blocksLineOfSight: true },
                ],
            },
        },
    };

    // 1. 跳向 (5, 1) 被 (3, 1) 高度 4 挡住 -> 截断到挡墙前最远合法落点 (2, 1)
    const blocked = targeting.resolveJumpPreview(actor, { x: 5, y: 1 }, battle);
    assert.equal(blocked.reachable, true);
    assert.equal(blocked.clipped, true);
    assert.deepEqual(blocked.destCell, { x: 2, y: 1 });
    assert.deepEqual(blocked.blockedAt, { x: 3, y: 1 });
    assert.equal(blocked.moveCost, 1);

    // 2. 飞跃中间裂谷 (2,2) 与中间火海 (3,2) 落在 (4,2)：
    // 平面 dx=3, dy=1 -> 1-2-1 距离 3 <= MOVE 4；高差 3 -> 坠伤 1d3；落点含落点火海；离开相邻敌方触发起跳借机
    const leap = targeting.resolveJumpPreview(actor, { x: 4, y: 2 }, battle);
    assert.equal(leap.reachable, true);
    assert.equal(leap.clipped, false);
    assert.deepEqual(leap.destCell, { x: 4, y: 2 });
    assert.equal(leap.moveCost, 3);
    assert.equal(leap.fallDamageDice, 1);
    assert.ok(leap.landingTerrainNames.includes('落点火海'));
    assert.ok(!leap.landingTerrainNames.includes('中间火海'));
    assert.ok(leap.landingDangerLabels.includes('坠伤 1d3'));
    assert.deepEqual(leap.takeoffOpportunityAttackers, ['守卫']);

    // 3. 抛物线 SVG 渲染包含抛物线、起跳借机、落点坠伤，但不渲染中间格火海浮字
    const board = {
        width: 7,
        height: 4,
        tiles: heights.flat().map(renderLevel => ({ renderLevel })),
    };
    const scene = {
        heightScale: 0.5,
        turn: 0,
        project: (x: number, y: number, z: number): [number, number, number] => [x * 50, y * 50 - z * 20, 50],
    };
    const shapes = overlay.buildJumpPreviewShapes(board, scene, actor, { x: 4, y: 2 }, battle);
    const svg = shapes.join('\n');
    assert.ok(svg.includes('jump-preview-arc'));
    assert.ok(svg.includes('起跳借机'));
    assert.ok(svg.includes('落点火海'));
    assert.ok(svg.includes('坠伤 1d3'));
    assert.ok(!svg.includes('中间火海'));

    // 4. 退级取消优先清 pendingJumpCell
    const sel = await import(new URL('../../../battle-ui/src/selection.js', import.meta.url).href) as {
        stepCancelSelection: (state: any) => string;
    };
    const state = {
        battle,
        selectedAction: { kind: 'skill', id: 'jump_1' },
        pendingJumpCell: { x: 4, y: 2 },
        pendingMoveCell: null,
        selectedMapCell: null,
    };
    assert.equal(sel.stepCancelSelection(state), 'clearedJumpPreview');
    assert.equal(state.pendingJumpCell, null);

    // 5. blocksLineOfSight 地表（如洞穴岩壁）在 0 高度下也能阻挡直线穿墙跳跃并截断落点
    const caveBattle = {
        ...battle,
        heights: Array.from({ length: 4 }, () => Array(7).fill(0)),
        extensions: {
            'builtin.terrain-props': {
                surfaceEffects: [
                    { id: 'cave_wall', name: '实心岩壁', fromMap: true, passable: false, blocksLineOfSight: true, cells: [{ x: 3, y: 1 }] },
                ],
                props: [],
            },
        },
    };
    const caveJump = targeting.resolveJumpPreview(actor, { x: 5, y: 1 }, caveBattle);
    assert.equal(caveJump.reachable, true);
    assert.equal(caveJump.clipped, true);
    assert.deepEqual(caveJump.destCell, { x: 2, y: 1 });
    assert.deepEqual(caveJump.blockedAt, { x: 3, y: 1 });
});
