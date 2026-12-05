// 动态技能图标原稿。坐标系各自独立，finalize 会统一适配到 48 画布。
// 构图约定：能量起点在左下，运动方向朝右上；主体实心，动势用楔形、飞片与拖尾表达。
import {
  rng, polar, circle, blob, wedge, kite, capsule, limb, arcTrail, crescent, bentBand,
  roundRect, sparkle, transform,
} from './geometry.mjs';

const T = (shapes, opts) => shapes.map(s => transform(s, opts));

function swordParts(len = 32) {
  return {
    shapes: [
      circle([-11.6, 0], 2.7, 16),
      roundRect(-10, -1.7, 7.6, 3.4, 1),
      [[-3, -6.8], [-1.2, -8.2], [-0.2, -6.4], [-0.2, 6.4], [-1.2, 8.2], [-3, 6.8]],
      [[0.6, -2.9], [len - 6, -2.3], [len, 0], [len - 6, 2.3], [0.6, 2.9]],
    ],
    holes: [[[2.6, -0.55], [len - 10, -0.35], [len - 10, 0.35], [2.6, 0.55]]],
  };
}

function bomb() {
  const r = rng(11), o = [0, 0];
  const core = blob(o, 6.8, 11, .38, r);
  const angles = [-104, -90, -76, -62, -49, -36, -23, -10, 3, 16];
  const rays = [];
  angles.forEach((a0, i) => {
    const a = a0 + (r() - .5) * 4;
    const len = 26 + (1 - Math.min(1, Math.abs(a + 45) / 62)) * 15 + (r() - .5) * 5;
    const r0 = 5 + r() * 3, w = 2.3 + r() * 1.3;
    if (i % 3 === 1) {
      rays.push(kite(o, a, r0, len * .58, w * .9, .78), kite(o, a, len * .66, len, w * .85, .45));
    } else rays.push(kite(o, a, r0, len, w, .8));
  });
  const frags = [];
  for (let i = 0; i < angles.length - 1; i += 2) {
    const a = (angles[i] + angles[i + 1]) / 2 + (r() - .5) * 3;
    const d = 15 + r() * 16, sz = 2.5 - (d - 15) / 16 * 1.3;
    frags.push(blob(polar(o, a, d), sz, 4, .55, r));
  }
  [[-9, 4, 1.7], [-5, 8.5, 1.2], [-11.5, -2.5, 1], [2.5, 9.5, 1.1], [-13, 6, .8]]
    .forEach(([x, y, s]) => frags.push(circle([x, y], s, 8)));
  return {
    key: 'bomb', label: '爆炸', old: 'bomb', origin: o, tinyFx: true, note: '对标原图：偏心起爆、楔形放射、断裂飞片',
    layers: [{ g: 'core', shapes: [core] }, { g: 'fx', shapes: [...rays, ...frags] }],
  };
}

function slash() {
  const o = [0, 0], rot = -45, sw = swordParts(32);
  const tip = polar(o, rot, 32);
  const trails = [
    arcTrail(o, 37, -57, -104, 3.4, 0),
    arcTrail(o, 31.6, -57, -96, 2.8, 0),
    arcTrail(o, 26.4, -58, -86, 2.2, 0),
  ];
  const sparks = [
    kite(tip, -12, 2.5, 10, 1.9), kite(tip, 16, 2.5, 8, 1.7), kite(tip, 42, 2.5, 6.5, 1.5),
    blob(polar(tip, 3, 10.5), 1.1, 4, .5, rng(3)), blob(polar(tip, 30, 9), .9, 4, .5, rng(5)),
  ];
  return {
    key: 'slash', label: '斩击', old: 'sword', origin: o, note: '剑身下劈，三道弧形残影由粗到尖',
    layers: [
      { g: 'core', shapes: T(sw.shapes, { rot }), holes: T(sw.holes, { rot }) },
      { g: 'fx', shapes: [...trails, ...sparks] },
    ],
  };
}

function thrust() {
  const rot = -32, len = 30, sw = swordParts(len);
  const lines = [
    wedge([14, -6.6], 180, 0, 18, 2.3), wedge([10, 6.6], 180, 0, 20, 2.5),
    wedge([6, -11], 180, 0, 12, 1.6), wedge([2, 11], 180, 0, 13, 1.6),
  ];
  const c = [len + 2.2, 0];
  const burst = [-78, -52, -26, 0, 26, 52, 78].map((a, i) => kite(c, a, 2.6, i % 2 ? 7.5 : 11, i === 3 ? 2.6 : 2.1, .4));
  const shards = [blob([len + 9, -9], 1.2, 4, .5, rng(8)), blob([len + 10, 8], 1, 4, .5, rng(9))];
  return {
    key: 'thrust', label: '突刺', old: 'dagger', origin: [-12, 0], note: '平行速度线推进，剑尖处炸开冲击',
    layers: [
      { g: 'core', shapes: T(sw.shapes, { rot }), holes: T(sw.holes, { rot }) },
      { g: 'fx', shapes: T([...lines, ...burst, ...shards], { rot }) },
    ],
  };
}

function bow() {
  const rot = -40;
  const limbs = bentBand([-6, -19], [11, 0], [-6, 19], t => .8 + 1.7 * Math.sin(Math.PI * t));
  const tips = [kite([-6, -19], -150, -.6, 3.2, 1.6, .4), kite([-6, 19], 150, -.6, 3.2, 1.6, .4)];
  const grip = roundRect(1.6, -3.4, 3.8, 6.8, 1.1);
  const string = capsule([-6, -19], [-6, 19], .8);
  const echo = [capsule([-9, -12], [-9, 12], .7), capsule([-11.6, -7], [-11.6, 7], .6)];
  const shaft = roundRect(12, -.8, 23, 1.6, .5);
  const head = [[34, -3.6], [41.5, 0], [34, 3.6], [35.4, 0]];
  const fl = [[12, -.8], [17, -.8], [14.4, -4.4], [9.6, -4.6]];
  const fl2 = fl.map(([x, y]) => [x, -y]);
  const trails = [
    wedge([9, 0], 180, 0, 2.6, 1.4), wedge([21, -5.2], 180, 0, 12, 1.7), wedge([21, 5.2], 180, 0, 12, 1.7),
    wedge([17, -10], 180, 0, 7, 1.2), wedge([17, 10], 180, 0, 7, 1.2),
  ];
  return {
    key: 'bow', label: '射箭', old: 'bow', origin: [-3, 0], note: '弓弦刚放，残影震颤；箭矢带速度线飞出',
    layers: [
      { g: 'core', shapes: T([limbs, ...tips, grip, string, shaft, head, fl, fl2], { rot }) },
      { g: 'fx', shapes: T([...echo, ...trails], { rot }) },
    ],
  };
}

function crossbow() {
  const rot = -40;
  const stock = [[-22, -4.2], [-18, -4.7], [-8, -2.5], [15, -2.1], [17, 0], [15, 2.1], [-8, 2.5], [-18, 4.7], [-22, 4.2], [-23, 0]];
  const groove = roundRect(-5, -.5, 18, 1, .4);
  const prod = bentBand([3.5, -18.5], [14, 0], [3.5, 18.5], t => 1 + 2.7 * Math.sin(Math.PI * t));
  const bracket = roundRect(9.6, -3.4, 4.4, 6.8, 1);
  const strings = [capsule([3.5, -18.5], [11, 0], .85), capsule([11, 0], [3.5, 18.5], .85)];
  const shaft = roundRect(22, -1, 13, 2, .6);
  const head = [[34, -3.1], [40.5, 0], [34, 3.1]];
  const fin = [[22, -1], [25.6, -1], [23.6, -3.6], [21, -3.6]];
  const trails = [
    wedge([21, 0], 180, 0, 3.4, 1.8), wedge([29, -5.6], 180, 0, 11, 1.7), wedge([29, 5.6], 180, 0, 11, 1.7),
    wedge([25, -10], 180, 0, 7, 1.2), wedge([25, 10], 180, 0, 7, 1.2),
  ];
  const twang = [kite([3.5, -18.5], -150, 1.5, 6, 1.3), kite([3.5, 18.5], 150, 1.5, 6, 1.3)];
  return {
    key: 'crossbow', label: '弩射', old: 'arrow', origin: [-22, 0], note: '弩臂回弹，粗短弩矢直线高速射出',
    layers: [
      { g: 'core', shapes: T([stock, prod, bracket, ...strings, shaft, head, fin, fin.map(([x, y]) => [x, -y])], { rot }), holes: T([groove], { rot }) },
      { g: 'fx', shapes: T([...trails, ...twang], { rot }) },
    ],
  };
}

function punch() {
  const rot = -18;
  // 🤜 式侧面拳：四节指背在前缘鼓起成拳峰，拇指斜压在下方两指上。
  const h = 4.4, ys = [-9, -4.6, -.2, 4.2], fronts = [10.8, 11.8, 11.4, 10];
  const block = [[-7.4, -7.6], [-5.4, -9.4], [3, -9.6]];
  ys.forEach((y, i) => {
    for (let k = 0; k <= 8; k++) block.push(polar([fronts[i] - h / 2, y + h / 2], -90 + k * 22.5, h / 2));
  });
  block.push([3, 8.9], [-5.4, 8.7], [-7.4, 7]);
  const forearm = [[-8.8, -6.6], [-15, -6.2], [-15, 6.2], [-8.8, 6.6]];
  const folds = [-4.6, -.2, 4.2].map(y => [[3.6, y], [13, y]]);
  const thumb = capsule([-5, 5.4], [7.2, 1.4], 4.4, 3.8);
  const strips = [wedge([-16.6, -4], 180, 0, 10, 3), wedge([-16.6, .2], 180, 0, 14, 3.4), wedge([-16.6, 4.4], 180, 0, 9, 2.8)];
  const c = [15.4, -.6];
  const burst = [-72, -46, -22, 0, 22, 46, 72].map((a, i) => kite(c, a, 2.6, i % 2 ? 7.5 : 11, i === 3 ? 2.6 : 2.2, .38));
  const shards = [blob(polar(c, -60, 13), 1.3, 4, .5, rng(4)), blob(polar(c, 34, 12.5), 1.1, 4, .5, rng(6))];
  return {
    key: 'punch', label: '重拳', old: 'bash', origin: [-14, 0], note: '握拳前冲，前臂化作速度条，拳面炸开',
    layers: [
      {
        g: 'core', shapes: T([block, forearm], { rot }),
        cuts: [{ pts: transform(thumb, { rot }), w: 1.7, closed: true }, ...folds.map(f => ({ pts: transform(f, { rot }), w: 1.1 })), { pts: transform([[3.4, -9.6], [3.4, 9]], { rot }), w: 1.1 }],
      },
      { g: 'core', shapes: T([thumb], { rot }) },
      { g: 'fx', shapes: T([...strips, ...burst, ...shards], { rot }) },
    ],
  };
}

function boots() {
  const rot = -10;
  const boot = [[-5, -15.5], [3.2, -15.5], [3.4, -5], [5.6, -2.6], [12.5, -.6], [15.2, 1.5], [15.4, 4.6], [-6, 4.6], [-6.2, -3]];
  const cuff = roundRect(-6.4, -19.6, 10.4, 3.1, .8);
  const sole = [[-6.6, 5.6], [15.8, 5.6], [15.2, 8.2], [2.6, 8.2], [1.6, 7.1], [-2.6, 7.1], [-3.6, 8.2], [-6.4, 8.2]];
  const strips = [
    wedge([-8.5, -13], 180, 0, 11, 3), wedge([-8.5, -7], 180, 0, 17, 3.6),
    wedge([-8.5, -1], 180, 0, 13, 3.2), wedge([-9.5, 4.2], 180, 0, 8, 2.4),
  ];
  const dust = [circle([-10.5, 9], 2.1, 12), circle([-14.6, 8], 1.5, 10), circle([-18, 9.2], 1, 8)];
  return {
    key: 'boots', label: '移动', old: 'boots', origin: [-8, 0], note: '靴子前倾蹬地，身后拖出速度条与扬尘',
    layers: [
      { g: 'core', shapes: T([boot, cuff, sole], { rot }), cuts: [{ pts: transform([[-6.4, -4], [3.6, -5.4]], { rot }), w: 1.1 }] },
      { g: 'fx', shapes: T([...strips, ...dust], { rot }) },
    ],
  };
}

function shove() {
  const hr = -14;
  const palm = roundRect(-6.5, -1.5, 13, 10, 3.2);
  const fingers = [[-4.6, -9.6], [-1.55, -11.6], [1.55, -11], [4.6, -8.6]].map(([x, top]) => capsule([x, 1], [x, top], 2.55, 2.45));
  const thumb = capsule([-5.6, 5.2], [-11, -.6], 3.7, 3.1);
  const handT = { rot: hr, tx: 0, ty: 0 };
  const c = [3, 1.5];
  const waves = [crescent(c, 15.5, -40, 40, 3), crescent(c, 21, -36, 36, 2.5), crescent(c, 26.5, -32, 32, 2)];
  const lines = [wedge([-14, -4], 180, 0, 9, 2.2), wedge([-15, 2.4], 180, 0, 12, 2.6), wedge([-14, 8.6], 180, 0, 8, 1.9)];
  return {
    key: 'shove', label: '推开', old: 'hand', origin: [-6, 2], note: '掌心推出，一圈圈月牙冲击波向前扩散',
    layers: [
      { g: 'core', shapes: T([palm, ...fingers], handT), cuts: [{ pts: transform(thumb, handT), w: 1.3, closed: true }] },
      { g: 'core', shapes: T([thumb], handT) },
      { g: 'fx', shapes: [...waves, ...lines] },
    ],
  };
}

function jump() {
  const figure = [
    circle([31, 8.4], 3.5, 20),
    ...limb([[29.4, 13.6], [23.6, 23.4]], 5.8, 4.8),
    ...limb([[28.6, 15], [33.6, 18.4], [37.8, 14]], 2.7, 2.3),
    ...limb([[27.6, 15.6], [21.6, 17.4], [17.6, 13.6]], 2.7, 2.3),
    ...limb([[24, 23.4], [30.2, 27.4], [28.2, 34]], 3.6, 2.8),
    ...limb([[23, 24], [17, 29], [11, 32.4]], 3.6, 2.8),
  ];
  const trails = [
    bentBand([3, 46], [5, 34], [13, 27], t => .2 + 2.6 * t),
    bentBand([9, 47], [12, 39], [18, 34], t => .2 + 2 * t),
  ];
  const ground = [kite([-2, 47.5], 0, 0, 20, 1.5, .45)];
  const dust = [circle([1.5, 44], 1.6, 10), circle([-1.5, 45.2], 1.1, 8), circle([6.5, 45.4], .9, 8)];
  return {
    key: 'jump', label: '跳跃', old: 'jump', origin: [4, 46], note: '人影腾空前跃，起跳点扬尘、弧线拖尾',
    layers: [{ g: 'core', shapes: figure }, { g: 'fx', shapes: [...trails, ...ground, ...dust] }],
  };
}

function shieldShape(k = 1, cy = -1) {
  const pts = [];
  const q = (p0, p1, p2, n = 12) => {
    for (let i = 0; i < n; i++) {
      const t = i / n, u = 1 - t;
      pts.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
    }
  };
  q([-12, -13], [0, -16], [12, -13]);
  q([12, -13], [12.6, 5], [0, 16]);
  q([0, 16], [-12.6, 5], [-12, -13]);
  return pts.map(([x, y]) => [x * k, cy + (y - cy) * k]);
}

function shield() {
  const rot = -8;
  const c = [9.6, -12.4];
  const crack = [[9.6, -12.4], [5.8, -7.4], [7.2, -4.4], [2.6, .6], [3.6, 3.4]];
  const burst = [-124, -100, -76, -52, -28, -4, 20].map((a, i) => kite(c, a, 3.2, i % 2 ? 9 : 13.5, 2.4, .62));
  const shards = [blob(polar(c, -88, 17), 1.4, 4, .5, rng(12)), blob(polar(c, -40, 17.5), 1.2, 4, .5, rng(13)), blob(polar(c, 8, 15.5), 1, 4, .5, rng(14))];
  return {
    key: 'shield', label: '防御', old: 'shield', origin: c, note: '重击砸在盾缘，碎屑被弹开、盾面崩出裂纹',
    layers: [
      {
        g: 'core', shapes: T([shieldShape(1), shieldShape(.72)], { rot }), holes: T([shieldShape(.84)], { rot }),
        cuts: [{ pts: transform(crack, { rot }), w: 1.5 }],
      },
      { g: 'fx', shapes: T([...burst, ...shards], { rot }) },
    ],
  };
}

function bolt() {
  const main = [[41, 2], [27, 17.5], [32.5, 18.5], [20, 30.5], [24.5, 31.2], [13.5, 40], [18.2, 32.6], [13.2, 32], [23.5, 22], [18, 21], [31, 2]];
  const c = [13.5, 41];
  const burst = [-160, -138, -116, -64, -42, -20].map((a, i) => kite(c, a, 3.2, i % 2 ? 7 : 10, 2.1, .4));
  const cracks = [wedge([c[0] - 1, c[1] + 1], 180, 0, 12, 1.8), wedge([c[0] + 1, c[1] + 1], 0, 0, 15, 1.8), wedge([c[0], c[1] + 1.6], 160, 2, 9, 1.2), wedge([c[0], c[1] + 1.6], 18, 2, 10, 1.2)];
  const shards = [blob([4, 30], 1.2, 4, .5, rng(21)), blob([25, 36], 1.1, 4, .5, rng(22)), blob([6, 37], .8, 4, .5, rng(23))];
  return {
    key: 'bolt', label: '雷击', old: 'bolt', origin: c, note: '闪电劈落，落点向上炸开、地面裂开',
    layers: [{ g: 'core', shapes: [main] }, { g: 'fx', shapes: [...burst, ...cracks, ...shards] }],
  };
}

function heal() {
  const cx = 18, cy = 29, a = 9.4, t = 3.7;
  const cross = [[cx - t, cy - a], [cx + t, cy - a], [cx + t, cy - t], [cx + a, cy - t], [cx + a, cy + t], [cx + t, cy + t], [cx + t, cy + a], [cx - t, cy + a], [cx - t, cy + t], [cx - a, cy + t], [cx - a, cy - t], [cx - t, cy - t]];
  const rays = [-135, -45, 45, 135].map(d => kite([cx, cy], d, 9.5, 15.5, 2.3, .5));
  const rise = [kite([30, 24], -90, 0, 11, 2.6, .8), kite([35, 30], -90, 0, 15, 2.9, .82), kite([24.5, 15], -90, 0, 7, 2, .78)];
  const sparks = [sparkle([36, 9.5], 4.4), sparkle([27, 4.6], 2.7), sparkle([42, 19], 2.3)];
  return {
    key: 'heal', label: '治疗', old: 'heal', origin: [cx, cy], note: '十字迸出光芒，光点与光柱向上涌出',
    layers: [{ g: 'core', shapes: [cross] }, { g: 'fx', shapes: [...rays, ...rise, ...sparks] }],
  };
}

export const KINETIC_ICONS = [slash, thrust, bow, crossbow, punch, bomb, boots, shove, jump, shield, bolt, heal];
