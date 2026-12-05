// 动态技能图标的几何工具：所有图形先离散成多边形，便于统一变换、适配画布。
export const rad = d => d * Math.PI / 180;
const fmt = n => (Math.round(n * 100) / 100).toString();

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const polar = (o, a, r) => [o[0] + Math.cos(rad(a)) * r, o[1] + Math.sin(rad(a)) * r];

const area = pts => pts.reduce((s, p, i) => {
  const q = pts[(i + 1) % pts.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;

/** 统一为正向绕序；hole=true 时反向，用于 nonzero 下挖洞。 */
export const orient = (pts, hole = false) => ((area(pts) > 0) !== hole ? pts : [...pts].reverse());

export function circle(c, r, n = 28, start = 0) {
  return Array.from({ length: n }, (_, i) => polar(c, start + i * 360 / n, r));
}

/** 不规则团块：半径随机起伏。 */
export function blob(c, r, n, jitter, rand) {
  return Array.from({ length: n }, (_, i) => polar(c, i * 360 / n + (rand() - .5) * 360 / n * .5, r * (1 - jitter / 2 + rand() * jitter)));
}

/** 沿角度方向的楔形条：w0 为根部宽度，w1 为末端宽度（0 即尖头）。 */
export function wedge(o, a, r0, r1, w0, w1 = 0) {
  const n = [-Math.sin(rad(a)), Math.cos(rad(a))];
  const b = polar(o, a, r0), t = polar(o, a, r1);
  const side = (p, w, k) => [p[0] + n[0] * w / 2 * k, p[1] + n[1] * w / 2 * k];
  return w1 > 0
    ? [side(b, w0, 1), side(t, w1, 1), side(t, w1, -1), side(b, w0, -1)]
    : [side(b, w0, 1), t, side(b, w0, -1)];
}

/** 菱形碎片/飞片：根部细、腰部最宽、末端尖。 */
export function kite(o, a, r0, r1, w, waist = .68) {
  const n = [-Math.sin(rad(a)), Math.cos(rad(a))];
  const b = polar(o, a, r0), m = polar(o, a, r0 + (r1 - r0) * waist), t = polar(o, a, r1);
  return [b, [m[0] + n[0] * w / 2, m[1] + n[1] * w / 2], t, [m[0] - n[0] * w / 2, m[1] - n[1] * w / 2]];
}

/** 两点之间的锥形胶囊（两端圆头，半径可不同）。 */
export function capsule(p, q, w0, w1 = w0, n = 10) {
  const a = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
  const out = [];
  for (let i = 0; i <= n; i++) out.push(polar(q, a - 90 + i * 180 / n, w1 / 2));
  for (let i = 0; i <= n; i++) out.push(polar(p, a + 90 + i * 180 / n, w0 / 2));
  return out;
}

/** 折线肢体：每段一个胶囊，宽度沿折线线性插值。 */
export function limb(points, w0, w1 = w0) {
  return points.slice(1).map((q, i) => {
    const k0 = i / (points.length - 1), k1 = (i + 1) / (points.length - 1);
    return capsule(points[i], q, w0 + (w1 - w0) * k0, w0 + (w1 - w0) * k1);
  });
}

/** 弧形拖尾：圆心 c、半径 R，从 a0 扫到 a1；厚度从 a0 端的 t0 渐变到 a1 端的 t1，向圆心内侧生长。 */
export function arcTrail(c, R, a0, a1, t0, t1, n = 24, ease = 1.4) {
  const outer = [], inner = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n, a = a0 + (a1 - a0) * s;
    const t = t1 + (t0 - t1) * Math.pow(1 - s, ease);
    outer.push(polar(c, a, R));
    inner.push(polar(c, a, R - t));
  }
  return [...outer, ...inner.reverse()];
}

/** 月牙冲击波：两端尖、中间最厚。 */
export function crescent(c, R, a0, a1, T, n = 24) {
  const outer = [], inner = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n, a = a0 + (a1 - a0) * s;
    outer.push(polar(c, a, R));
    inner.push(polar(c, a, R - T * Math.sin(Math.PI * s)));
  }
  return [...outer, ...inner.reverse()];
}

/** 二次贝塞尔中心线 + 对称变宽，用于弓臂、弩臂这类弯曲实心件。 */
export function bentBand(p0, p1, p2, wFn, n = 24) {
  const L = [], R = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
    const y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
    const dx = 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
    const dy = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
    const len = Math.hypot(dx, dy) || 1, w = wFn(t) / 2;
    L.push([x - dy / len * w, y + dx / len * w]);
    R.push([x + dy / len * w, y - dx / len * w]);
  }
  return [...L, ...R.reverse()];
}

export function roundRect(x, y, w, h, r, n = 5) {
  const pts = [];
  const corner = (cx, cy, a0) => { for (let i = 0; i <= n; i++) pts.push(polar([cx, cy], a0 + i * 90 / n, r)); };
  corner(x + w - r, y + r, -90);
  corner(x + w - r, y + h - r, 0);
  corner(x + r, y + h - r, 90);
  corner(x + r, y + r, 180);
  return pts;
}

/** 四角星光。 */
export function sparkle(c, r, waist = .28, rot = 0) {
  const pts = [];
  for (let i = 0; i < 8; i++) pts.push(polar(c, rot - 90 + i * 45, i % 2 ? r * waist : r));
  return pts;
}

/** 顶点扰动：让规整的楔块产生崩角与不对称。 */
export function jitter(pts, amt, rand) {
  return pts.map(([x, y]) => [x + (rand() - .5) * 2 * amt, y + (rand() - .5) * 2 * amt]);
}

/** 不对称飞片：两侧腰宽不同，末端偏斜。 */
export function shard(o, a, r0, r1, wl, wr, waist = .7, skew = 0) {
  const n = [-Math.sin(rad(a)), Math.cos(rad(a))];
  const b = polar(o, a, r0), m = polar(o, a, r0 + (r1 - r0) * waist), t = polar(o, a + skew, r1);
  return [b, [m[0] + n[0] * wl, m[1] + n[1] * wl], t, [m[0] - n[0] * wr, m[1] - n[1] * wr]];
}

/** 扫掠抹痕：绕枢轴 c 从 a0（刀刃位置）扫到 a1（尾端），外缘半径 R0→R1，内缘从 rIn 收拢到外缘。 */
export function smear(c, a0, a1, R0, R1, rIn, ease = 1.6, n = 32) {
  const outer = [], inner = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n, a = a0 + (a1 - a0) * s, R = R0 + (R1 - R0) * s;
    outer.push(polar(c, a, R));
    inner.push(polar(c, a, rIn + (R - rIn) * Math.pow(s, 1 / ease)));
  }
  return [...outer, ...inner.reverse()];
}

export function transform(pts, { tx = 0, ty = 0, rot = 0, s = 1, sx = s, sy = s } = {}) {
  const c = Math.cos(rad(rot)), sn = Math.sin(rad(rot));
  return pts.map(([x, y]) => [tx + (x * sx) * c - (y * sy) * sn, ty + (x * sx) * sn + (y * sy) * c]);
}

export const toD = contours => contours.map(pts => 'M' + pts.map(p => fmt(p[0]) + ' ' + fmt(p[1])).join('L') + 'Z').join('');
export const lineD = lines => lines.map(pts => 'M' + pts.map(p => fmt(p[0]) + ' ' + fmt(p[1])).join('L')).join('');

/**
 * 图标描述：layers = [{ g: 'core'|'fx', shapes: [pts...], holes: [pts...], cuts: [{ pts, w, closed }] }]
 * 统一把所有点适配到 size 画布内（保持比例、居中），返回可序列化结果。
 */
export function finalize(icon, { size = 48, margin = 2.5 } = {}) {
  let k = 1, ox = 0, oy = 0;
  if (!icon.bleed) {
    const all = icon.layers.flatMap(l => [...l.shapes, ...(l.holes ?? [])]).flat();
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    k = Math.min((size - margin * 2) / (maxX - minX), (size - margin * 2) / (maxY - minY));
    ox = (size - (maxX - minX) * k) / 2 - minX * k;
    oy = (size - (maxY - minY) * k) / 2 - minY * k;
  }
  const map = pts => pts.map(([x, y]) => [ox + x * k, oy + y * k]);
  return {
    key: icon.key, label: icon.label, old: icon.old, note: icon.note, tinyFx: icon.tinyFx || undefined, bleed: icon.bleed || undefined,
    origin: map([icon.origin ?? [0, 0]])[0].map(v => Math.round(v * 10) / 10),
    layers: icon.layers.map(l => ({
      g: l.g,
      d: toD([...l.shapes.map(s => map(orient(s))), ...(l.holes ?? []).map(h => map(orient(h, true)))]),
      cuts: l.cuts?.length ? l.cuts.map(c => ({
        d: c.closed || c.fill ? toD([map(c.pts)]) : lineD([map(c.pts)]), w: Math.round((c.w ?? 0) * k * 100) / 100,
        fill: c.fill || undefined,
      })) : undefined,
    })),
  };
}
