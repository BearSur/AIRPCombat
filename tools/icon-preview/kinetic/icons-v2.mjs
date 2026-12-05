// 张力版（V2）：不再自动留边，直接在 48 画布上构图，允许出框裁切。
// 手法：主体与特效连成一体、特效切进主体、集中线、透视放大前端、不规则碎片分级。
import {
  rng, polar, rad, circle, blob, wedge, kite, capsule, crescent, bentBand,
  roundRect, sparkle, transform, jitter, shard, smear,
} from './geometry.mjs';

const T = (shapes, opts) => shapes.map(s => transform(s, opts));
const arcLine = (c, r, a0, a1, n = 16) => Array.from({ length: n + 1 }, (_, i) => polar(c, a0 + (a1 - a0) * i / n, r));

function slash() {
  const P = [4, 46], A = -42;
  const nrm = [-Math.sin(rad(A)), Math.cos(rad(A))];
  const at = (r, off = 0) => { const p = polar(P, A, r); return [p[0] + nrm[0] * off, p[1] + nrm[1] * off]; };
  // 刀身略向挥动后方弯曲，越近刀尖越细。
  const L = [], R = [], edge = [];
  for (let i = 0; i <= 20; i++) {
    const r = 10 + 50 * i / 20, k = (r - 10) / 56;
    const w = 3.3 * (1 - Math.pow(k, 2.2)) + .45, bend = -2.4 * Math.sin(Math.PI * k);
    L.push(at(r, bend - w)); R.push(at(r, bend + w)); edge.push(at(r + 1, bend - w - 1.1));
  }
  const blade = [...L, at(67, -.6), ...R.reverse()];
  const guard = [at(7.4, -8.8), at(10.6, -7.6), at(10.6, 7.6), at(7.4, 8.8)];
  const grip = [at(-2, -1.9), at(7.6, -1.9), at(7.6, 1.9), at(-2, 1.9)];
  const pommel = circle(at(-4.4), 3.1, 16);
  const sweep = smear(P, -45, -100, 60, 46, 27, 1.5);
  const C = at(36);
  const flash = { pts: sparkle(C, 8, .16, A), fill: true };
  const streaks = [[35, -50, -82], [44, -50, -94], [52, -54, -100]].map(([r, a0, a1]) => ({ pts: arcLine(P, r, a0, a1), w: 1.3 }));
  const shards = [
    [-18, 6, 16, 1.4, 1], [6, 5, 25, 2.4, 1.6], [30, 6, 14, 1.2, 1.5], [52, 5, 21, 1.9, 1.4], [76, 6, 12, 1, 1],
  ].map(([a, r0, r1, wl, wr]) => shard(C, a, r0, r1, wl, wr, .62, 2));
  const r = rng(31);
  const frags = [
    blob(polar(C, 20, 22), 3, 5, .5, r), blob(polar(C, -6, 19.5), 1.6, 4, .5, r), blob(polar(C, 62, 20), 1.8, 4, .5, r),
    circle(polar(C, 40, 28), .9, 8), circle(polar(C, -26, 24), .8, 8), circle(polar(C, 86, 26), .7, 8),
  ];
  return {
    key: 'slash', label: '斩击', bleed: true, origin: C, note: '刀身与抹痕连成一整块，刀尖出框，砍中处镂空迸裂',
    layers: [
      { g: 'core', shapes: [blade, guard, grip, pommel], cuts: [flash] },
      { g: 'fx', shapes: [sweep], cuts: [flash, ...streaks, { pts: edge, w: 1.6 }] },
      { g: 'fx', shapes: [...shards, ...frags] },
    ],
  };
}

function punch() {
  const F = [27, 20], tr = { rot: -12, tx: F[0], ty: F[1], s: .86 };
  // 正面拳：四根指节在上缘鼓起，拇指横压在下方，前臂向左下急剧收窄。
  const fist = [[-15.6, -8.6]];
  [-9, -10.6, -10, -8.4].forEach((cy, i) => {
    const cx = -15 + 7.5 * i + 3.75;
    for (let k = 0; k <= 8; k++) fist.push(polar([cx, cy], 180 + k * 22.5, 3.75));
  });
  fist.push([15.6, -8], [15.8, 4], [14, 9.2], [8, 11.6], [-9, 11.6], [-14.6, 9.2], [-15.8, 3]);
  const forearm = [[-9.6, 10], [8.6, 11.2], [-6.4, 32], [-17, 28]];
  const thumb = capsule([-16.4, 6.2], [3.6, 3.4], 6.2, 5.2);
  const cuts = [
    ...[-7.5, 0, 7.5].map(x => ({ pts: transform([[x, -12], [x, 4]], tr), w: 1.5 })),
    { pts: transform(thumb, tr), w: 1.9, closed: true },
    { pts: transform([[-12, 11.2], [10.4, 12]], tr), w: 1.7 },
  ];
  const r = rng(41);
  const lines = [];
  for (let a = -180; a < 180; a += 13) {
    const aa = a + (r() - .5) * 6;
    if ((aa > 88 && aa < 172) || (aa > -84 && aa < 22)) continue;
    lines.push(wedge(F, aa, 46, 23 + r() * 6, 1.8 + r() * 2.6));
  }
  const rings = [crescent(F, 27.5, -80, 18, 4.4), crescent(F, 34, -72, 10, 3.2)];
  const shards = [shard(F, -40, 36, 46, 1.6, 1.2, .5), shard(F, -8, 37, 44, 1.2, 1, .5), shard(F, -66, 35, 43, 1.1, 1.3, .5)];
  return {
    key: 'punch', label: '重拳', bleed: true, origin: F, note: '拳头冲向镜头：指节放大、前臂急收，集中线锁定拳面',
    layers: [
      { g: 'core', shapes: T([fist, forearm], tr), cuts },
      { g: 'core', shapes: T([thumb], tr) },
      { g: 'fx', shapes: [...lines, ...rings, ...shards] },
    ],
  };
}

function bow() {
  const N = [6, 42], tr = { rot: -40, tx: N[0], ty: N[1] };
  const sh = pts => pts.map(([x, y]) => [x + 17, y]);
  const limbs = bentBand([-1, -23], [23, 0], [-1, 23], t => .9 + 2.6 * Math.sin(Math.PI * t));
  const tips = [kite([-1, -23], -160, -.5, 4.2, 1.9, .4), kite([-1, 23], 160, -.5, 4.2, 1.9, .4)];
  const grip = roundRect(9, -3.9, 4.8, 7.8, 1.3);
  const strings = [capsule([-1, -23], [-17, 0], 1.05), capsule([-17, 0], [-1, 23], 1.05)];
  const shaft = roundRect(-17, -.95, 45, 1.9, .6);
  const head = [[25.6, -5.4], [39.5, 0], [25.6, 5.4], [28.4, 0]];
  const fl = [[-17, -.95], [-9.6, -.95], [-12.4, -5.4], [-18.6, -5.6]];
  const H = [39.5, 0];
  const stress = [
    kite([-1, -23], -118, 2.2, 8, 1.5), kite([-1, -23], -92, 2.6, 6, 1.1),
    kite([-1, 23], 118, 2.2, 8, 1.5), kite([-1, 23], 92, 2.6, 6, 1.1),
    wedge([-19.5, 0], 180, 0, 6.5, 1.8), wedge([-19, -3.2], 196, 0, 4.5, 1.2), wedge([-19, 3.2], 164, 0, 4.5, 1.2),
  ];
  const flare = [-62, -34, -12, 12, 34, 62].map((a, i) => kite(H, a, 3, i % 2 ? 7 : 10.5, 1.8, .4));
  return {
    key: 'bow', label: '射箭', bleed: true, origin: transform([sh([H])[0]], tr)[0], note: '满弦蓄力：弓臂深弯、弦成 V 字，箭头放大并出框',
    layers: [
      { g: 'core', shapes: T([limbs, ...tips, grip, ...strings, shaft, head, fl, fl.map(([x, y]) => [x, -y])].map(sh), tr) },
      { g: 'fx', shapes: T([...stress, ...flare, sparkle(H, 5.5, .2, 0)].map(sh), tr) },
    ],
  };
}

function bomb() {
  const O = [3, 47], r = rng(57);
  const core = blob(O, 12.5, 14, .3, r);
  const angles = [-102, -91, -80, -69, -58, -47, -36, -25, -14, -3, 8];
  const rays = [];
  angles.forEach((a0, i) => {
    const a = a0 + (r() - .5) * 5;
    const bias = 1 - Math.min(1, Math.abs(a + 46) / 60);
    const r0 = 8 + r() * 4, r1 = 27 + bias * 28 + r() * 8;
    const wl = 1.4 + r() * 2.6, wr = 1.2 + r() * 2.2, waist = .7 + r() * .14, skew = (r() - .5) * 3;
    if (i % 4 === 2) {
      rays.push(shard(O, a, r0, r1 * .55, wl, wr, waist, skew), shard(O, a, r1 * .64, r1, wl * .8, wr * .8, .45, skew));
    } else rays.push(jitter(shard(O, a, r0, r1, wl, wr, waist, skew), .35, r));
  });
  const cuts = [];
  for (let i = 0; i < angles.length - 1; i++) {
    const m = (angles[i] + angles[i + 1]) / 2;
    cuts.push({ pts: [polar(O, m, 5 + r() * 3), polar(O, m + (r() - .5) * 6, 11), polar(O, m, 17)], w: 1.3 });
  }
  const frags = [
    blob(polar(O, -59, 35), 3.3, 5, .5, r), blob(polar(O, -31, 29), 2, 4, .5, r), blob(polar(O, -84, 31), 1.8, 4, .5, r),
    ...[[-74, 44, 1], [-42, 46, .9], [-18, 38, 1.1], [-96, 40, .8], [-8, 26, .8], [-64, 22, .9], [-22, 20, .7]]
      .map(([a, d, s]) => circle(polar(O, a, d), s, 8)),
  ];
  return {
    key: 'bomb', label: '爆炸', bleed: true, origin: O, note: '起爆点在框外左下，射线粗细悬殊、长者出框，并切开核心',
    layers: [{ g: 'core', shapes: [core], cuts }, { g: 'fx', shapes: [...rays, ...frags] }],
  };
}

export const KINETIC_V2 = [slash, punch, bow, bomb];
