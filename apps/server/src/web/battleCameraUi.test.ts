import assert from 'node:assert/strict';
import test from 'node:test';

type CameraModule = {
    DEFAULT_CAMERA: { yaw: number; pitch: number; panX: number; panY: number; zoom: number };
    HEIGHT_PER_LEVEL: number;
    toRenderLevel: (level: number) => number;
    viewProjection: (
        board: { width: number; height: number; distance: number },
        yaw: number,
        pitch: number,
        strength: number,
        pivot: [number, number, number],
    ) => {
        project: (x: number, y: number, z: number) => [number, number, number, number];
        unproject: (h: number, v: number, d: number) => [number, number, number];
    };
    buildSceneCamera: (
        board: {
            width: number;
            height: number;
            distance: number;
            floorLevel: number;
            maxLevel: number;
            tiles: { x: number; y: number; renderLevel: number }[];
        },
        freeCamera: { yaw: number; pitch: number; panX: number; panY: number; zoom: number; focusX: number; focusY: number; focusZ: number },
        progress: number,
        screenWidth: number,
        screenHeight: number,
    ) => {
        heightScale: number;
        textureOpacity: number;
        lightStrength: number;
        fogStrength: number;
        project: (x: number, y: number, z: number) => [number, number, number, number];
    };
    pickTerrain: (
        board: {
            width: number;
            height: number;
            distance: number;
            floorLevel: number;
            maxLevel: number;
            tiles: { x: number; y: number; renderLevel: number }[];
        },
        x: number,
        y: number,
        scene: unknown,
    ) => { x: number; y: number; renderLevel: number } | null;
    moveCameraFocus: (
        board: { width: number; height: number; tiles: { x: number; y: number; renderLevel: number }[] },
        freeCamera: { focusX: number; focusY: number; focusZ: number },
        rightCells: number,
        forwardCells: number,
        effectiveYaw?: number,
        zBlend?: number,
    ) => void;
    panScreenDeltaToFocus: (
        board: { width: number; height: number; tiles: { x: number; y: number; renderLevel: number }[] },
        freeCamera: { yaw: number; pitch: number; focusX: number; focusY: number; focusZ: number },
        dxPx: number,
        dyPx: number,
        scene: unknown,
        zBlend?: number,
    ) => boolean;
    absorbPanIntoFocus: (
        board: { width: number; height: number; tiles: { x: number; y: number; renderLevel: number }[] },
        freeCamera: { yaw: number; pitch: number; panX: number; panY: number; focusX: number; focusY: number; focusZ: number },
        scene: unknown,
        zBlend?: number,
    ) => boolean;
};

function makeBoard(width: number, height: number, heightAt: (x: number, y: number) => number, toRenderLevel: (n: number) => number) {
    const tiles: { x: number; y: number; renderLevel: number }[] = [];
    let floorLevel = 0;
    let maxLevel = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const rl = toRenderLevel(heightAt(x, y));
            floorLevel = Math.min(floorLevel, rl);
            maxLevel = Math.max(maxLevel, rl);
            tiles.push({ x, y, renderLevel: rl });
        }
    }
    const span = Math.hypot(width, height);
    const distance = Math.max(span * 1.08, Math.hypot(span / 2, Math.max(-floorLevel, maxLevel) * 0.5) * 1.55);
    return { width, height, distance, floorLevel, maxLevel, tiles };
}

test('3D 相机投影与反投影对任意 Z 轴焦点精确可逆，且旋转时焦点固定不动', async () => {
    const cam = await import(new URL('../../../battle-ui/src/board/camera.js', import.meta.url).href) as CameraModule;
    assert.equal(cam.toRenderLevel(1000), 10);
    assert.equal(cam.toRenderLevel(-1000), -10);

    const board = makeBoard(20, 20, (x, y) => (x === 12 && y === 8 ? 6 : 0), cam.toRenderLevel);
    const pivot: [number, number, number] = [12.5, 8.5, 6 * cam.HEIGHT_PER_LEVEL];

    // 无论怎么旋转 yaw / pitch，位于 Z 轴焦点上的高台格始终投在屏幕 (0, 0) 中心
    for (const yaw of [0, 0.75, 1.8, -2.1]) {
        for (const pitch of [0.3, 0.95, 1.35]) {
            const vp = cam.viewProjection(board, yaw, pitch, 1, pivot);
            const [hx, vy, scale] = vp.project(pivot[0], pivot[1], pivot[2]);
            assert.ok(Math.abs(hx) < 1e-9);
            assert.ok(Math.abs(vy) < 1e-9);
            assert.ok(Math.abs(scale - 1) < 1e-9);

            // 反投影验证
            const sample: [number, number, number] = [3.2, 17.4, 2.5];
            const [sh, sv] = vp.project(sample[0], sample[1], sample[2]);
            const cosY = Math.cos(yaw);
            const sinY = Math.sin(yaw);
            const cosP = Math.cos(pitch);
            const sinP = Math.sin(pitch);
            const dx = sample[0] - pivot[0];
            const dy = sample[1] - pivot[1];
            const dz = sample[2] - pivot[2];
            const along = dx * sinY + dy * cosY;
            const depth = along * sinP + dz * cosP;
            const back = vp.unproject(sh, sv, depth);
            assert.ok(Math.abs(back[0] - sample[0]) < 1e-7);
            assert.ok(Math.abs(back[1] - sample[1]) < 1e-7);
            assert.ok(Math.abs(back[2] - sample[2]) < 1e-7);
        }
    }
});

test('3D 射线拾取准确命中高台格，且 2D/3D 过渡参数符合定稿规格', async () => {
    const cam = await import(new URL('../../../battle-ui/src/board/camera.js', import.meta.url).href) as CameraModule;
    const board = makeBoard(16, 16, (x, y) => (x >= 7 && x <= 9 && y >= 6 && y <= 8 ? 4 : 0), cam.toRenderLevel);
    const free = { ...cam.DEFAULT_CAMERA, focusX: 8.5, focusY: 7.5, focusZ: 4 };

    const topScene = cam.buildSceneCamera(board, { ...free }, 0, 1280, 720);
    assert.equal(topScene.textureOpacity, 1);
    assert.equal(topScene.heightScale, 0);
    assert.equal(topScene.lightStrength, 0);
    assert.equal(topScene.fogStrength, 0);

    const raisedScene = cam.buildSceneCamera(board, { ...free }, 1, 1280, 720);
    assert.equal(raisedScene.textureOpacity, 0);
    assert.equal(raisedScene.heightScale, 0.5);
    assert.equal(raisedScene.lightStrength, 1);
    assert.equal(raisedScene.fogStrength, 1);

    // 焦点高台格 (8, 7, z=4) 应投影在默认屏幕锚点 (640, 720*0.47) 并被射线精准拾取
    const [sx, sy] = raisedScene.project(8.5, 7.5, 4 * raisedScene.heightScale);
    assert.ok(Math.abs(sx - 640) < 1e-6);
    assert.ok(Math.abs(sy - 720 * 0.47) < 1e-6);
    const picked = cam.pickTerrain(board, sx, sy, raisedScene);
    assert.ok(picked);
    assert.equal(picked.x, 8);
    assert.equal(picked.y, 7);
    assert.equal(picked.renderLevel, 4);
});

test('WASD 与平移直接驱动真实世界焦点 (focusX, focusY, focusZ)，且旋转中心随视点移动', async () => {
    const cam = await import(new URL('../../../battle-ui/src/board/camera.js', import.meta.url).href) as CameraModule;
    const board = makeBoard(16, 16, (x, y) => (x >= 10 ? 3 : 0), cam.toRenderLevel);

    // 1. 俯视 (yaw=0)：W 向前 (-Y)，D 向右 (+X)，并自动跟上高台地面高度 focusZ
    const free2d = { ...cam.DEFAULT_CAMERA, focusX: 8, focusY: 8, focusZ: 0 };
    cam.moveCameraFocus(board, free2d, 3, 2, 0, 1);
    assert.ok(Math.abs(free2d.focusX - 11) < 1e-9);
    assert.ok(Math.abs(free2d.focusY - 6) < 1e-9);
    assert.equal(free2d.focusZ, 3);

    // 2. 旋转 90° (yaw = π/2)：向右应沿 -Y，向前应沿 -X，且不会越出地图边界
    const free3d = { ...cam.DEFAULT_CAMERA, yaw: Math.PI / 2, focusX: 8, focusY: 8, focusZ: 0 };
    cam.moveCameraFocus(board, free3d, 2, 0, Math.PI / 2, 1);
    assert.ok(Math.abs(free3d.focusX - 8) < 1e-9);
    assert.ok(Math.abs(free3d.focusY - 6) < 1e-9);
    cam.moveCameraFocus(board, free3d, 0, 20, Math.PI / 2, 1);
    assert.equal(free3d.focusX, 0);

    // 3. absorbPanIntoFocus 将残余屏幕平移无跳变地吸收进真实焦点，确保旋转中心锁在屏幕中央
    const freePan = { ...cam.DEFAULT_CAMERA, yaw: 0, pitch: 0, panX: 50, panY: 0, focusX: 8, focusY: 8, focusZ: 0 };
    const beforeScene = cam.buildSceneCamera(board, { ...freePan }, 0, 1000, 700);
    const scale = (beforeScene as unknown as { screen: [number, number, number] }).screen[2];
    const [worldCenterX] = beforeScene.project(8 - 50 / scale, 8, 0);
    assert.ok(Math.abs(worldCenterX - 500) < 1e-6);

    assert.equal(cam.absorbPanIntoFocus(board, freePan, beforeScene, 1), true);
    assert.equal(freePan.panX, 0);
    assert.equal(freePan.panY, 0);
    assert.ok(Math.abs(freePan.focusX - (8 - 50 / scale)) < 1e-6);
});
