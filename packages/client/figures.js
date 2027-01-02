// The shapes creatures stand as when they have no model file (#2111): stylised low-poly figures made in code, in the manner of the pawns and the trees. Pure: a spec
// (bodyplans.js) and a size go in, a Builder of coloured triangles comes out, drawn by render-three.js as a pawn is, in one draw call.
//
// A figure is made for a Medium creature (girth 1: its base 1.2 across) and scaled by `girth`, so it stands on the same disc, under the same name and inside the same
// tapped body as a pawn. It faces +z. Nothing of it reaches further than REACH from its middle or higher than TOP (tested), nor costs more than BUDGET triangles.
// The view is from above and a creature is some 50 pixels tall: heads, horns, wings and weapons are drawn too big on purpose.
import { Builder, girth, hexToRgb } from './three-build.js';
import { HEX } from './shared/grid.js';
import { COLOURS, figureOf } from './bodyplans.js';
export { figureOf };

export const BUDGET = 1000, REACH = 0.95, TOP = 1.9;
const RGB = Object.fromEntries(Object.entries(COLOURS).map(([k, v]) => [k, hexToRgb(v)]));
export const colourOf = (name) => RGB[name] ?? RGB.brown;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), dim = (c, f) => c.map((v) => Math.min(1, v * f));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const V = (x, y, z) => [x, y, z];
// The same thing on the left and on the right: fn(-1), fn(1).
const both = (fn) => { fn(-1); fn(1); };

// The few solids the figures are made of. Every face is turned outward by its solid's own middle, so nothing depends on the order its corners are given in.
class Clay {
  constructor(b) { this.b = b; }
  // Lit a little from above by its own paint (darker toward the ground), which holds a small figure together on a busy floor.
  #tri(a, b, c, col, lit) { this.b.tri(a, b, c, lit ? col : (p) => { const f = 0.78 + 0.26 * Math.min(1, Math.max(0, p[1] / 1.3)); return [col[0] * f, col[1] * f, col[2] * f, 1]; }); }
  face(pts, mid, col, lit = false) {
    for (let i = 1; i + 1 < pts.length; i++) {
      const a = pts[0], b = pts[i], c = pts[i + 1], n = cross(sub(b, a), sub(c, a)); if (dot(n, n) < 1e-12) continue;
      if (dot(n, sub(a, mid)) < 0) this.#tri(a, c, b, col, lit); else this.#tri(a, b, c, col, lit);
    }
  }
  // A thin thing seen from both sides: a wing's skin, a fin, a flag.
  sheet(pts, col, back = col) { for (let i = 1; i + 1 < pts.length; i++) { this.#tri(pts[0], pts[i], pts[i + 1], col); this.#tri(pts[0], pts[i + 1], pts[i], back); } }
  // A round body: r is one radius or [x, y, z]; `under` colours the faces that look down.
  ball(c, r, col, { n = 8, m = 5, under = null, lit = false, cut = 0 } = {}) {
    const R = Array.isArray(r) ? r : [r, r, r], ring = [];
    for (let j = 0; j <= m; j++) { const t = Math.PI * (j / m) * (1 - cut), y = Math.cos(t), s = Math.sin(t); ring.push([...Array(n)].map((_, i) => { const a = ((i + 0.5) * 2 * Math.PI) / n; return V(c[0] + R[0] * s * Math.sin(a), c[1] + R[1] * y, c[2] + R[2] * s * Math.cos(a)); })); }
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const k = (i + 1) % n; this.face([ring[j][i], ring[j][k], ring[j + 1][k], ring[j + 1][i]], c, under && (j + 0.5) / m > 0.6 ? under : col, lit); }
  }
  // A limb, a neck, a tail: rings along a path, each its own radius (one number, or [across, up]). `under` colours the belly side.
  tube(path, rad, col, { n = 6, under = null, lit = false, ends = true } = {}) {
    const rings = path.map((p, i) => {
      const t = unit(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)])), side = Math.abs(t[1]) > 0.96 ? [1, 0, 0] : unit(cross([0, 1, 0], t)), up = cross(t, side), r = Array.isArray(rad[i]) ? rad[i] : [rad[i], rad[i]];
      return [...Array(n)].map((_, k) => { const a = ((k + 0.5) * 2 * Math.PI) / n; return add(p, add(mul(side, r[0] * Math.cos(a)), mul(up, r[1] * Math.sin(a)))); });
    });
    for (let i = 0; i + 1 < path.length; i++) { const mid = mul(add(path[i], path[i + 1]), 0.5); for (let k = 0; k < n; k++) { const j = (k + 1) % n, low = under && Math.sin(((k + 1) * 2 * Math.PI) / n) < -0.4; this.face([rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]], mid, low ? under : col, lit); } }
    if (ends) for (const [i, o] of [[0, 1], [path.length - 1, path.length - 2]]) this.face(rings[i], path[o], col, lit);
  }
  spike(from, to, r, col, { n = 4, lit = false } = {}) { this.tube([from, to], [r, 0.001], col, { n, lit, ends: false }); }
  // A block with its top drawn in or out by `taper`, turned by `yaw`.
  block(c, h, col, { taper = 1, yaw = 0, lit = false } = {}) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw), p = (sx, sy, sz) => { const k = sy > 0 ? taper : 1, x = sx * h[0] * k, z = sz * h[2] * k; return V(c[0] + x * cs + z * sn, c[1] + sy * h[1], c[2] - x * sn + z * cs); };
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]], lo = q.map(([x, z]) => p(x, -1, z)), hi = q.map(([x, z]) => p(x, 1, z));
    this.face(hi, c, col, lit); this.face(lo, c, col, lit);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.face([lo[i], lo[j], hi[j], hi[i]], c, col, lit); }
  }
  // Two eyes on a head at `c`: `w` apart, facing forward and a little up so the view from above finds them.
  eyes(c, w, r, col, lit = true) { both((s) => this.ball(V(c[0] + s * w, c[1], c[2]), r, col, { n: 4, m: 2, lit })); }
}

const DARK = [0.09, 0.08, 0.1], WHITE = [0.95, 0.95, 0.9], METAL = RGB.silver, WOOD = RGB.bark;
const eyeOf = (o) => (o.glow ? RGB[o.glow] : DARK);

// ---------- wings ----------
// A skin wing of three fingers, raised and half open: root at the shoulder, `span` out, `y` its height there.
function skinWing(k, s, root, span, rise, col, bone, back = 0.62) {
  const w = V(root[0] + s * span * 0.5, root[1] + rise, root[2] + 0.02), tips = [V(s * span, root[1] + rise * 0.42, root[2] + 0.06), V(s * span * 0.93, root[1] + rise * 0.02, root[2] - back * 0.55), V(s * span * 0.6, root[1] - rise * 0.1, root[2] - back)], foot = V(root[0] * 0.6, root[1] - 0.03, root[2] - back * 0.62);
  const dip = (a, b, t = 0.24) => add(mul(add(a, b), 0.5), mul(sub(w, mul(add(a, b), 0.5)), t)), pts = [tips[0], dip(tips[0], tips[1]), tips[1], dip(tips[1], tips[2]), tips[2], dip(tips[2], foot), foot];
  for (let i = 0; i + 1 < pts.length; i++) k.sheet([w, pts[i], pts[i + 1]], i % 2 ? dim(col, 0.9) : col, dim(col, 0.72));
  k.sheet([w, foot, root], col, dim(col, 0.72));
  k.tube([root, w], [0.055, 0.045], bone, { n: 4 });
  for (const t of tips) k.spike(w, t, 0.038, bone, { n: 3 });
  k.spike(w, add(w, V(s * 0.03, 0.13, 0.05)), 0.03, WHITE, { n: 3 });
}
// A feathered wing: a thick leading edge and overlapping quills, out and back.
function plumeWing(k, s, root, span, rise, col, tip, n = 5, back = 0.55) {
  const w = V(root[0] + s * span * 0.45, root[1] + rise, root[2] + 0.04), end = V(s * span, root[1] + rise * 0.75, root[2] - 0.04);
  k.tube([root, w, end], [0.07, 0.065, 0.03], col, { n: 4 });
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), from = t < 0.5 ? add(root, mul(sub(w, root), t * 2)) : add(w, mul(sub(end, w), t * 2 - 1)), t2 = (i + 1.15) / (n - 1), next = t2 < 0.5 ? add(root, mul(sub(w, root), t2 * 2)) : add(w, mul(sub(end, w), Math.min(1, t2 * 2 - 1)));
    const len = back * (0.75 + 0.35 * t), out = V(s * span * 0.16 * t, -rise * 0.35 - 0.05 * (i % 2), -len), a = add(from, out), b = add(next, mul(out, 0.94));
    b[0] = Math.max(-REACH * 0.98, Math.min(REACH * 0.98, b[0])); a[0] = Math.max(-REACH * 0.98, Math.min(REACH * 0.98, a[0]));
    const mid = (p, q) => add(p, mul(sub(q, p), 0.6));
    k.sheet([from, next, mid(next, b), mid(from, a)], i % 2 ? dim(col, 0.9) : col, dim(col, 0.75));
    k.sheet([mid(from, a), mid(next, b), b, a], i % 2 ? dim(tip, 0.9) : tip, dim(tip, 0.75));
  }
}

// ---------- heads and gear ----------
function horns(k, c, w, len, col, { back = 0.3, r = 0.045 } = {}) { both((s) => { const m = V(c[0] + s * (w + len * 0.45), c[1] + len * 0.35, c[2] - back * len * 0.4); k.tube([V(c[0] + s * w, c[1], c[2]), m], [r, r * 0.8], col, { n: 4 }); k.spike(m, V(m[0] + s * len * 0.05, m[1] + len * 0.6, m[2] + 0.02), r * 0.8, col); }); }
// What a hand holds, the hand at `h`. Blades are pale, so they read against any floor.
// It leans out and a little back from the hand, so from above its whole length shows and not its point; `lean` -1 is the left hand's.
function weapon(k, kind, h, { size = 1, glow = null, lean = 1 } = {}) {
  const at = (x, y, z) => V(h[0] + lean * (x + y * 0.36) * size, h[1] + (y * 0.9 - x * 0.3) * size, h[2] + (z - y * 0.24) * size), steel = glow ?? METAL;
  if (kind === 'sword' || kind === 'greatsword') {
    const L = kind === 'sword' ? 0.62 : 0.95, w = kind === 'sword' ? 0.05 : 0.07;
    k.tube([at(0, 0.1, 0.03), at(0, 0.1 + L * 0.75, 0.12 + L * 0.2)], [[w * size, 0.02], [w * size, 0.02]], steel, { n: 4, lit: !!glow }); k.spike(at(0, 0.1 + L * 0.75, 0.12 + L * 0.2), at(0, 0.1 + L, 0.13 + L * 0.28), w * size, steel, { lit: !!glow });
    k.block(at(0, 0.08, 0.03), [0.13 * size, 0.025 * size, 0.035 * size], RGB.gold); k.tube([at(0, -0.09, -0.02), at(0, 0.08, 0.03)], [0.03 * size, 0.03 * size], RGB.umber, { n: 4 });
  } else if (kind === 'axe') {
    k.tube([at(0, -0.3, -0.06), at(0, 0.72, 0.14)], [0.03 * size, 0.035 * size], WOOD, { n: 4 });
    both((s) => k.face([at(0, 0.68, 0.13 + s * 0.02), at(0, 0.78, 0.15 + s * 0.27), at(0, 0.36, 0.08 + s * 0.27), at(0, 0.48, 0.1 + s * 0.02)], at(9, 0, 0), steel)); both((s) => k.face([at(0, 0.68, 0.13 + s * 0.02), at(0, 0.78, 0.15 + s * 0.27), at(0, 0.36, 0.08 + s * 0.27), at(0, 0.48, 0.1 + s * 0.02)], at(-9, 0, 0), steel));
  } else if (kind === 'mace' || kind === 'club') {
    const big = kind === 'club'; k.tube([at(0, -0.12, -0.03), at(0, 0.34, 0.1), at(0, big ? 0.72 : 0.5, big ? 0.2 : 0.14)], big ? [0.04 * size, 0.08 * size, 0.13 * size] : [0.03 * size, 0.03 * size, 0.03 * size], WOOD, { n: 5 });
    if (big) for (let i = 0; i < 3; i++) { const a = i * 2.1; k.spike(at(0.08 * Math.cos(a), 0.6, 0.17 + 0.08 * Math.sin(a)), at(0.2 * Math.cos(a), 0.64, 0.18 + 0.2 * Math.sin(a)), 0.035 * size, METAL, { n: 3 }); } else { k.ball(at(0, 0.54, 0.15), 0.12 * size, steel, { n: 6, m: 3 }); }
  } else if (kind === 'spear') { k.tube([at(0, -0.36, -0.12), at(0, 0.74, 0.12)], [0.026 * size, 0.026 * size], WOOD, { n: 4 }); k.tube([at(0, 0.72, 0.115), at(0, 0.82, 0.14)], [0.03 * size, 0.075 * size], steel, { n: 4 }); k.spike(at(0, 0.82, 0.14), at(0, 1.02, 0.18), 0.075 * size, steel); }
  else if (kind === 'staff') { k.tube([at(0, -0.36, -0.05), at(0, 0.72, 0.06)], [0.03 * size, 0.035 * size], WOOD, { n: 4 }); k.ball(at(0, 0.82, 0.07), 0.1 * size, glow ?? RGB.sky, { n: 6, m: 4, lit: true }); }
  else if (kind === 'bow') { const p = [at(0.02, -0.42, 0.02), at(0.02, -0.2, 0.2), at(0.02, 0.1, 0.26), at(0.02, 0.4, 0.2), at(0.02, 0.62, 0.02)]; k.tube(p, [0.015, 0.03, 0.035, 0.03, 0.015], WOOD, { n: 4 }); k.tube([p[0], p[4]], [0.008, 0.008], WHITE, { n: 3 }); }
  else if (kind === 'rock') k.ball(at(0.02, 0.16, 0.05), 0.22 * size, RGB.slate, { n: 6, m: 4 });
  else if (kind === 'daggers') { k.spike(at(0, 0.02, 0.04), at(0, 0.24, 0.3), 0.045 * size, steel); k.block(at(0, 0.02, 0.04), [0.07 * size, 0.02, 0.03], RGB.umber); }
}
function shield(k, c, r, col, boss, yaw = -0.25) {
  const n = 8, f = unit(V(Math.sin(yaw), 0.42, Math.cos(yaw))), side = unit(cross([0, 1, 0], f)), up = unit(cross(f, side)), rim = [...Array(n)].map((_, i) => { const a = ((i + 0.5) * 2 * Math.PI) / n; return add(c, add(mul(side, r * Math.cos(a)), mul(up, r * Math.sin(a)))); }), nose = add(c, mul(f, 0.09));
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; k.face([rim[i], rim[j], nose], sub(c, mul(f, 0.3)), i % 2 ? col : dim(col, 0.86)); }
  k.face(rim, nose, dim(col, 0.6)); k.ball(nose, r * 0.26, boss, { n: 6, m: 2 });
}

// ---------- one on two legs ----------
// The figure most plans dress: `w` how broad, `tall` where the shoulders are, `head` its size, `lean` how far it stoops, `arms` where the hands go.
function biped(k, o, p = {}) {
  const c = colourOf(o.c), c2 = colourOf(o.c2), { w = 1, hip = 0.5, sho = 1.02, head = 0.23, lean = 0, skin = RGB.skin, body = c, legs = dim(c2, 0.85), arm = body, thick = 1, stance = 0.15, reach = 0, robe = false, hand = skin } = p;
  const chest = V(0, sho - 0.1, lean * 0.6), neck = V(0, sho + 0.06, lean), hd = V(0, sho + 0.06 + head * 0.85, lean + 0.05);
  if (robe) k.tube([V(0, 0.13, 0), V(0, hip, 0), chest, neck], [0.36 * w, 0.23 * w, 0.24 * w, 0.1], body, { n: 8 });
  else {
    both((s) => { k.tube([V(s * stance * w, 0.17, 0.05), V(s * stance * w * 1.05, hip * 0.62, 0.04), V(s * 0.1 * w, hip + 0.05, 0)], [0.075 * thick, 0.085 * thick, 0.11 * thick], legs, { n: 5 }); k.block(V(s * stance * w, 0.17, 0.09), [0.085 * thick, 0.055, 0.14 * thick], p.shoe ?? dim(legs, 0.6)); });
    k.tube([V(0, hip - 0.05, 0), V(0, hip + 0.12, lean * 0.2), chest, neck], [[0.17 * w, 0.14 * w], [0.17 * w, 0.14 * w], [0.27 * w, 0.18 * w], 0.09], body, { n: 8 });
    if (p.belt) k.tube([V(0, hip + 0.01, 0), V(0, hip + 0.09, 0.005)], [[0.19 * w, 0.16 * w], [0.185 * w, 0.155 * w]], p.belt, { n: 8 });
  }
  const hands = {};
  both((s) => {
    const sh = V(s * 0.27 * w, sho - 0.05, lean * 0.7), up = p.guard && s > 0 ? 1 : 0, el = V(s * (0.39 * w + 0.02 + up * 0.05), sho - 0.3 + reach * 0.14 + up * 0.06, lean + 0.05 + reach * 0.12), hn = V(s * (0.36 * w + 0.03 + up * 0.17), sho - 0.38 + reach * 0.3 + up * 0.18, lean + 0.24 + reach * 0.24 - up * 0.02);
    k.tube([sh, el, hn], [0.085 * thick, 0.07 * thick, 0.06 * thick], arm, { n: 5 }); k.ball(hn, 0.075 * thick, hand, { n: 5, m: 3 }); hands[s] = hn;
    if (p.pads) k.ball(add(sh, V(s * 0.03, 0.05, 0)), [0.14 * thick, 0.1 * thick, 0.14 * thick], p.pads, { n: 6, m: 3 });
  });
  if (!p.noHead) k.ball(hd, [head, head * 1.05, head], skin, { n: 8, m: 5 });
  return { hd, head, hands, chest, sho, neck, w };
}
function cape(k, t, col, low = 0.2) { const z = t.neck[2] - 0.13, n = 4, top = [...Array(n + 1)].map((_, i) => V((i / n - 0.5) * 0.42 * t.w, t.sho + 0.03, z + 0.03)), bot = top.map((p, i) => V(p[0] * 1.9, low + (i % 2) * 0.05, z - 0.2 - 0.05 * (i % 2))); for (let i = 0; i < n; i++) k.sheet([top[i], top[i + 1], bot[i + 1], bot[i]], i % 2 ? col : dim(col, 0.88), dim(col, 0.7)); }
function hood(k, t, col) { const { hd, head: h } = t; k.ball(V(hd[0], hd[1] + 0.03, hd[2] - 0.05), [h * 1.2, h * 1.22, h * 1.15], col, { n: 8, m: 5, cut: 0.22 }); k.ball(V(hd[0], hd[1] - 0.01, hd[2] + h * 0.62), [h * 0.72, h * 0.72, h * 0.5], DARK, { n: 6, m: 4 }); k.spike(V(0, hd[1] + h * 0.7, hd[2] - h * 0.8), V(0, hd[1] + h * 0.6, hd[2] - h * 1.9), h * 0.6, col, { n: 5 }); }
function crown(k, t, col, r = 1) { const { hd, head: h } = t; for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; k.spike(V(hd[0] + Math.sin(a) * h * 0.72 * r, hd[1] + h * 0.55, hd[2] + Math.cos(a) * h * 0.72 * r), V(hd[0] + Math.sin(a) * h * 0.95 * r, hd[1] + h * 1.45, hd[2] + Math.cos(a) * h * 0.95 * r), h * 0.34, col, { n: 3 }); } }
function hairOf(k, t, col) { const { hd, head: h } = t; k.ball(V(hd[0], hd[1] + h * 0.18, hd[2] - h * 0.16), [h * 1.08, h * 1.02, h * 1.04], col, { n: 8, m: 4, cut: 0.42 }); }
function beard(k, t, col) { const { hd, head: h } = t; k.tube([V(0, hd[1] - h * 0.25, hd[2] + h * 0.75), V(0, hd[1] - h * 1.1, hd[2] + h * 0.85), V(0, hd[1] - h * 1.9, hd[2] + h * 0.7)], [[h * 0.75, h * 0.35], [h * 0.6, h * 0.35], 0.01], col, { n: 6 }); }
function helm(k, t, col, plume) {
  const { hd, head: h } = t; k.ball(V(hd[0], hd[1] + 0.02, hd[2] - 0.01), [h * 1.16, h * 1.18, h * 1.16], col, { n: 8, m: 5, cut: 0.32 }); k.tube([V(0, hd[1] - h * 0.02, hd[2]), V(0, hd[1] + h * 0.2, hd[2])], [h * 1.19, h * 1.2], dim(col, 0.72), { n: 8 }); k.block(V(0, hd[1] + h * 0.06, hd[2] + h * 1.1), [h * 0.5, h * 0.07, h * 0.06], DARK); k.block(V(0, hd[1] - h * 0.1, hd[2] + h * 1.13), [h * 0.1, h * 0.5, h * 0.1], dim(col, 1.1));
  if (plume) k.tube([V(0, hd[1] + h * 0.9, hd[2] + h * 0.7), V(0, hd[1] + h * 1.55, hd[2]), V(0, hd[1] + h * 0.9, hd[2] - h * 1.2), V(0, hd[1] + h * 0.1, hd[2] - h * 1.6)], [[0.03, 0.05], [0.045, 0.1], [0.045, 0.1], [0.02, 0.03]], plume, { n: 4 });
}
const hatOf = {
  brim: (k, { hd, head: h }, c, c2) => { k.tube([V(0, hd[1] + h * 0.5, hd[2]), V(0, hd[1] + h * 0.66, hd[2])], [h * 1.75, h * 1.65], c, { n: 9 }); k.tube([V(0, hd[1] + h * 0.6, hd[2]), V(0, hd[1] + h * 1.4, hd[2])], [h * 0.95, h * 0.75], c, { n: 8 }); k.spike(V(h * 0.7, hd[1] + h * 0.8, hd[2]), V(h * 1.5, hd[1] + h * 1.7, hd[2] - h), 0.05, c2); },
  point: (k, { hd, head: h }, c, c2) => { k.tube([V(0, hd[1] + h * 0.42, hd[2]), V(0, hd[1] + h * 0.6, hd[2])], [h * 1.8, h * 1.65], c, { n: 9 }); k.tube([V(0, hd[1] + h * 0.55, hd[2]), V(0, hd[1] + h * 0.8, hd[2])], [h * 1.02, h * 0.92], c2, { n: 8 }); k.tube([V(0, hd[1] + h * 0.8, hd[2]), V(0, hd[1] + h * 1.5, hd[2] - h * 0.15), V(h * 0.2, hd[1] + h * 1.95, hd[2] - h * 0.75)], [h * 0.9, h * 0.45, 0.005], c, { n: 7 }); },
  scarf: (k, t, c, c2) => { hairOf(k, t, c2); k.spike(V(0, t.hd[1] + 0.02, t.hd[2] - t.head), V(-0.1, t.hd[1] - 0.16, t.hd[2] - t.head * 1.9), 0.06, c2); },
  crown: (k, t, c, c2) => crown(k, t, RGB.gold),
};
function face(k, t, o, skin) {
  const { hd, head: h } = t;
  if (!o.blind) k.eyes(V(0, hd[1] + h * 0.1, hd[2] + h * 0.9), h * 0.42, h * (o.glow ? 0.24 : 0.18), eyeOf(o), !!o.glow);
  if (o.snout) k.tube([V(0, hd[1] - h * 0.2, hd[2] + h * 0.5), V(0, hd[1] - h * 0.32, hd[2] + h * 1.75)], [h * 0.62, h * 0.34], skin, { n: 6 });
  if (o.ears === 1) both((s) => k.spike(V(s * h * 0.75, hd[1] + h * 0.1, hd[2]), V(s * h * 2.2, hd[1] + h * 0.75, hd[2] - h * 0.5), h * 0.36, skin, { n: 4 }));
}

// ---------- the plans ----------
const plans = {
  dragon(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), belly = mix(c2, WHITE, 0.25), young = o.age === 'wyrmling' || o.kind === 'drake', old = o.age === 'ancient' || o.age === 'adult', two = o.kind === 'wyvern', hr = young ? 0.17 : 0.15, horn = o.c === 'black' || o.c === 'red' ? RGB.bone : dim(mix(c, WHITE, 0.55), 1);
    const nk = young ? 1.06 : 1.28, hd = V(0, nk + 0.05, 0.52);
    k.tube([V(0.42, 0.2, -0.76), V(0.5, 0.18, -0.52), V(0.3, 0.26, -0.44), V(0.06, 0.42, -0.36), V(0, 0.52, -0.12), V(0, 0.6, 0.14), V(0, 0.8, 0.34), V(0, nk - 0.14, 0.36), V(0, nk + 0.04, 0.42)], [0.015, 0.05, 0.085, 0.15, 0.24, 0.25, 0.16, 0.115, 0.13], c, { n: 7, under: belly });
    k.sheet([V(0.42, 0.24, -0.72), V(0.26, 0.22, -0.86), V(0.38, 0.2, -0.93), V(0.55, 0.22, -0.84)], c2);
    k.ball(hd, [hr, hr * 0.85, hr * 1.1], c, { n: 7, m: 4 });
    k.tube([V(0, hd[1] + 0.0, hd[2] + 0.06), V(0, hd[1] - 0.04, hd[2] + 0.22), V(0, hd[1] - 0.07, hd[2] + 0.36)], [[hr * 0.85, hr * 0.62], [hr * 0.62, hr * 0.5], [hr * 0.5, hr * 0.36]], c, { n: 6, under: belly });
    k.eyes(V(0, hd[1] + hr * 0.42, hd[2] + hr * 0.75), hr * 0.62, 0.042, o.glow ? RGB[o.glow] : RGB.yellow);
    both((s) => { k.tube([V(s * hr * 0.55, hd[1] + hr * 0.5, hd[2] - 0.03), V(s * hr * 1.1, hd[1] + hr * 1.3, hd[2] - 0.2)], [0.045, 0.035], horn, { n: 4 }); k.spike(V(s * hr * 1.1, hd[1] + hr * 1.3, hd[2] - 0.2), V(s * hr * 1.15, hd[1] + hr * (old ? 2.7 : 1.9), hd[2] - 0.34), 0.035, horn); if (old) k.spike(V(s * hr * 0.9, hd[1] - 0.02, hd[2] - 0.05), V(s * hr * 2, hd[1] + 0.02, hd[2] - 0.25), 0.04, horn, { n: 3 }); });
    for (const [y, z, h] of [[nk - 0.02, 0.28, 0.12], [nk - 0.25, 0.2, 0.13], [0.82, 0.12, 0.15], [0.8, -0.1, 0.13], [0.66, -0.28, 0.12]]) k.sheet([V(0, y - 0.05, z + 0.07), V(0, y + h, z - 0.08), V(0, y - 0.08, z - 0.08)], c2);
    const leg = (x, z, up, th) => both((s) => { k.tube([V(s * x, up, z), V(s * (x + 0.1), up * 0.55, z + 0.09), V(s * (x + 0.07), 0.2, z)], [th, th * 0.75, th * 0.55], c, { n: 5 }); k.block(V(s * (x + 0.08), 0.17, z + 0.07), [0.075, 0.045, 0.12], dim(c, 0.8)); });
    leg(0.17, -0.2, 0.48, 0.15); if (!two) leg(0.17, 0.24, 0.5, 0.115);
    both((s) => skinWing(k, s, V(s * 0.13, 0.76, 0.12), 0.93, young ? 0.42 : 0.62, c2 === c ? dim(c2, 0.8) : mix(c, c2, 0.55), dim(c, 0.8), 0.68));
    if (two) k.spike(V(0.42, 0.24, -0.78), V(0.36, 0.5, -0.82), 0.05, RGB.bone);
  },

  beast(k, o) { quadruped(k, o); },

  humanoid(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), skin = o.face ? RGB[o.face] : RGB.skin, armed = o.kind === 'armed', robed = o.kind === 'robed', low = o.low ? 0.84 : 1;
    const t = biped(k, o, { skin, w: (o.wide ? 1.25 : armed ? 1.12 : 1) * (o.low ? 1.02 : 1), sho: 1.02 * low, hip: 0.5 * low, head: o.low ? 0.26 : 0.215, robe: robed, body: o.bare ? skin : c, arm: o.bare ? skin : c, legs: armed ? dim(c2, 0.75) : dim(c2, 0.85), belt: robed ? null : o.bare ? c2 : RGB.umber, pads: armed ? c2 : null, thick: o.wide ? 1.15 : 1, guard: o.weapon !== 'none' && o.weapon !== 'daggers' });
    if (armed) k.tube([V(0, 0.66 * low, 0), V(0, 1.0 * low, 0.01)], [[0.2 * t.w, 0.17 * t.w], [0.285 * t.w, 0.2 * t.w]], c2, { n: 8 });
    if (robed) { k.sheet([V(-0.09, t.sho, 0.19), V(0.09, t.sho, 0.19), V(0.12, 0.2, 0.37), V(-0.12, 0.2, 0.37)], c2); k.tube([V(0, 0.5, 0), V(0, 0.57, 0)], [0.25, 0.25], c2, { n: 8 }); }
    if (o.cape) cape(k, t, dim(o.kind === 'armed' ? c : c2, 0.9));
    if (o.hood) hood(k, t, robed ? c : dim(c, 0.92)); else if (armed) { helm(k, t, c2, o.plume ? (o.c === 'crimson' ? RGB.gold : RGB.red) : null); face(k, t, { ...o, blind: !o.glow }, skin); } else { face(k, t, o, skin); if (hatOf[o.hat]) hatOf[o.hat](k, t, c, c2); else if (!o.fin && !o.snout && !o.blind && o.kind !== 'robed' && !(o.ears && !o.hair) && o.c2 !== 'silver') hairOf(k, t, o.hair ? RGB[o.hair] : RGB.umber); else if (robed) hairOf(k, t, RGB.umber); }
    if (o.hood && (o.ears || o.glow)) face(k, t, { ...o, blind: !o.glow }, skin); else if (o.hood) k.eyes(V(0, t.hd[1] + 0.01, t.hd[2] + t.head * 1.05), 0.075, 0.032, WHITE);
    if (o.beard) beard(k, t, o.beard === 1 ? WHITE : RGB[o.beard]);
    if (o.fin) k.sheet([V(0, t.hd[1] + 0.12, t.hd[2] + 0.14), V(0, t.hd[1] + 0.42, t.hd[2] - 0.12), V(0, t.sho, -0.26), V(0, t.sho, -0.1)], c2);
    if (o.tail) k.tube([V(0, 0.45, -0.1), V(0.05, 0.26, -0.34), V(0.16, 0.2, -0.6)], [0.085, 0.06, 0.01], skin, { n: 5 });
    if (o.weapon !== 'none') { weapon(k, o.weapon ?? 'sword', t.hands[1], { glow: o.weapon === 'staff' ? mix(c2, WHITE, 0.3) : null }); if (o.weapon === 'daggers') weapon(k, 'daggers', t.hands[-1], { lean: -1 }); }
    if (o.shield) shield(k, add(t.hands[-1], V(-0.05, 0.06, 0.07)), 0.24, c, c2);
  },

  undead(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), glow = { ...o, glow: o.glow ?? 'red' };
    if (o.kind === 'bones') {       // ribs with daylight between them, a big skull, dark sockets
      const t = biped(k, o, { skin: c, body: c, legs: c, hand: c, w: 0.92, thick: 0.7, head: 0.22, noHead: true, lean: 0.04, shoe: c, guard: 1 });
      void t.chest;
      for (let i = 0; i < 3; i++) k.tube([V(0, 0.7 + i * 0.11, 0.03), V(0, 0.745 + i * 0.11, 0.035)], [[0.24 + i * 0.03, 0.19], [0.24 + i * 0.03, 0.19]], i % 2 ? dim(c, 0.8) : c, { n: 8 });
      k.ball(t.hd, [0.215, 0.22, 0.23], c, { n: 8, m: 5 }); k.block(V(0, t.hd[1] - 0.19, t.hd[2] + 0.1), [0.13, 0.06, 0.12], dim(c, 0.9));
      k.eyes(V(0, t.hd[1] + 0.02, t.hd[2] + 0.2), 0.1, 0.075, DARK); k.eyes(V(0, t.hd[1] + 0.02, t.hd[2] + 0.26), 0.1, 0.03, RGB[glow.glow]);
      if (o.armour) { both((s) => k.ball(V(s * 0.28, 1.02, 0.02), [0.16, 0.12, 0.15], c2, { n: 6, m: 3 })); helm(k, t, c2); }
      weapon(k, o.weapon ?? 'sword', t.hands[1]); if (o.shield) shield(k, add(t.hands[-1], V(-0.05, 0.06, 0.07)), 0.23, c2, METAL);
      return;
    }
    if (o.kind === 'robed') {
      const t = biped(k, o, { robe: true, skin: o.face ? mix(RGB.white, RGB.skin, 0.2) : RGB.bone, hand: RGB.bone, head: 0.24, sho: 1.06, guard: !!o.weapon });
      k.sheet([V(-0.08, t.sho, 0.2), V(0.08, t.sho, 0.2), V(0.12, 0.18, 0.38), V(-0.12, 0.18, 0.38)], c2);
      if (o.cape) { cape(k, t, c2, 0.16); both((s) => k.sheet([V(s * 0.05, t.sho - 0.02, -0.12), V(s * 0.38, t.sho + 0.3, -0.1), V(s * 0.3, t.sho - 0.05, 0.08)], c, c2)); hairOf(k, t, DARK); }
      if (!o.cape) k.eyes(V(0, t.hd[1] + 0.02, t.hd[2] + 0.19), 0.09, 0.07, DARK);
      if (o.crown) crown(k, t, RGB.gold);
      k.eyes(V(0, t.hd[1] + 0.02, t.hd[2] + 0.24), 0.09, 0.036, RGB[glow.glow]);
      if (o.weapon) weapon(k, o.weapon, t.hands[1], { glow: RGB[glow.glow] });
      return;
    }
    // A shambling one: stooped, both arms held out before it, one lower than the other.
    const ghoul = o.kind === 'ghoul', wrapped = o.kind === 'wrapped', t = biped(k, o, { skin: c, body: ghoul ? c : c2, arm: c, legs: ghoul ? c : dim(c2, 0.8), lean: ghoul ? 0.22 : 0.13, sho: ghoul ? 0.88 : 1, hip: ghoul ? 0.42 : 0.5, reach: 1, w: o.big ? 1.3 : ghoul ? 0.95 : 1.05, thick: o.big ? 1.3 : ghoul ? 0.8 : 1, head: 0.24, belt: wrapped ? null : RGB.umber, shoe: c });
    if (ghoul) { for (const s of [-1, 1]) for (const d of [-0.05, 0, 0.05]) k.spike(add(t.hands[s], V(d, 0, 0.04)), add(t.hands[s], V(d * 2, -0.05, 0.2)), 0.025, RGB.bone, { n: 3 }); k.block(V(0, t.hd[1] - 0.13, t.hd[2] + 0.2), [0.11, 0.05, 0.05], DARK); both((s) => k.spike(V(s * 0.18, t.hd[1] + 0.05, t.hd[2]), V(s * 0.36, t.hd[1] + 0.2, t.hd[2] - 0.12), 0.06, c)); }
    else if (wrapped) { for (let i = 0; i < 5; i++) k.tube([V(-0.01, 0.55 + i * 0.12, 0.02 + i * 0.02), V(0.01, 0.6 + i * 0.12, 0.02 + i * 0.02)], [[0.23 + i * 0.022, 0.19], [0.23 + i * 0.022, 0.19]], i % 2 ? c2 : c, { n: 8 }); k.tube([V(0, t.hd[1] + 0.09, t.hd[2]), V(0, t.hd[1] + 0.15, t.hd[2])], [0.245, 0.235], c2, { n: 8 }); k.block(V(0, t.hd[1] + 0.02, t.hd[2] + 0.2), [0.16, 0.05, 0.05], DARK); k.sheet([add(t.hands[1], V(0, 0, 0)), add(t.hands[1], V(0.05, -0.34, 0.02)), add(t.hands[1], V(-0.05, -0.3, 0))], c2); if (o.crown) crown(k, t, RGB.gold); }
    else { k.sheet([V(-0.2, 0.52, 0.15), V(0.2, 0.52, 0.15), V(0.16, 0.24, 0.2), V(0.02, 0.36, 0.2), V(-0.12, 0.2, 0.2)], c2); k.ball(V(0.09, t.hd[1] + 0.12, t.hd[2] - 0.03), [0.18, 0.14, 0.2], RGB.umber, { n: 6, m: 3 }); k.block(V(0, t.hd[1] - 0.12, t.hd[2] + 0.2), [0.1, 0.045, 0.05], DARK); k.ball(V(-0.13, t.sho - 0.12, t.chest[2] + 0.13), 0.09, RGB.blood, { n: 5, m: 3 }); }
    k.eyes(V(0, t.hd[1] + 0.04, t.hd[2] + 0.22), 0.1, 0.05, wrapped ? RGB.yellow : ghoul ? RGB.yellow : WHITE);
  },

  ooze(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'cube') {       // a block of jelly with what it has swallowed in it: bones and a sword seen through a paler front
      const h = 0.52; k.block(V(0, 0.13 + h, 0), [h, h, h], mix(c, c2, 0.25), { taper: 0.94 });
      const lip = mix(c, WHITE, 0.55); both((s) => { k.tube([V(s * h, 0.16, h), V(s * h * 0.94, 0.13 + 2 * h, h * 0.94)], [0.035, 0.035], lip, { n: 4 }); k.tube([V(s * h * 0.94, 0.13 + 2 * h, -h * 0.94), V(s * h * 0.94, 0.13 + 2 * h, h * 0.94)], [0.035, 0.035], lip, { n: 4 }); }); for (const z of [-1, 1]) k.tube([V(-h * 0.94, 0.13 + 2 * h, z * h * 0.94), V(h * 0.94, 0.13 + 2 * h, z * h * 0.94)], [0.035, 0.035], lip, { n: 4 });
      const y = 0.145 + 2 * h; k.ball(V(0.2, y, 0.12), [0.17, 0.05, 0.19], RGB.bone, { n: 7, m: 3 }); k.eyes(V(0.2, y + 0.045, 0.2), 0.065, 0.035, DARK); k.tube([V(-0.4, y, -0.1), V(-0.08, y, -0.36)], [0.035, 0.035], RGB.bone, { n: 4 }); for (const p of [V(-0.4, y, -0.1), V(-0.08, y, -0.36)]) k.ball(p, [0.06, 0.04, 0.06], RGB.bone, { n: 5, m: 2 });
      k.tube([V(-0.4, y, 0.42), V(0.02, y, 0.02)], [[0.05, 0.015], [0.05, 0.015]], METAL, { n: 4 }); k.tube([V(-0.03, y, -0.06), V(0.1, y, 0.07)], [0.03, 0.03], RGB.gold, { n: 4 });
      k.ball(V(-0.2, 0.7, h * 0.97), [0.15, 0.17, 0.04], RGB.bone, { n: 7, m: 4 }); k.eyes(V(-0.2, 0.72, h * 0.97 + 0.035), 0.06, 0.035, DARK); k.ball(V(0.28, 0.5, h * 0.98), [0.09, 0.09, 0.03], lip, { n: 6, m: 3 }); k.ball(V(0.12, 0.98, h * 0.96), [0.06, 0.06, 0.03], lip, { n: 6, m: 3 });
      return;
    }
    // A wet mound: lobes spreading over the floor, one or two arms of it rearing up, a pale shine on top.
    const wet = mix(c, WHITE, o.c === 'black' ? 0.35 : 0.5);
    k.ball(V(0, 0.2, 0), [0.52, 0.24, 0.5], dim(c, 0.86), { n: 11, m: 4 }); k.ball(V(-0.05, 0.4, -0.06), [0.42, 0.42, 0.4], c, { n: 9, m: 5 });
    for (const [x, z, r] of [[0.5, 0.3, 0.22], [-0.44, 0.36, 0.23], [0.36, -0.4, 0.2], [-0.45, -0.34, 0.2], [0.08, 0.55, 0.2]]) k.ball(V(x, 0.17, z), [r, r * 0.62, r], dim(c, 0.94), { n: 7, m: 3 });
    if (!o.face && !o.mouths) { k.tube([V(0.12, 0.5, 0.1), V(0.24, 0.88, 0.2), V(0.36, 1.1, 0.4), V(0.4, 1.02, 0.6)], [0.27, 0.17, 0.13, 0.1], c, { n: 7 }); k.ball(V(0.4, 1.0, 0.62), 0.14, c, { n: 7, m: 4 }); k.tube([V(-0.28, 0.45, 0.12), V(-0.45, 0.72, 0.3), V(-0.54, 0.72, 0.5)], [0.2, 0.11, 0.07], c, { n: 6 }); }
    for (const [x, y, z, r] of [[-0.18, 0.79, -0.02, 0.12], [0.02, 0.76, -0.2, 0.07], [-0.42, 0.31, 0.4, 0.06], [0.52, 0.31, 0.32, 0.06], [0.36, 0.31, -0.38, 0.05]]) k.ball(V(x, y, z), [r, r * 0.45, r], wet, { n: 6, m: 3, lit: true });
    if (o.face) { k.ball(V(0, 0.8, 0.1), [0.28, 0.3, 0.27], c, { n: 8, m: 5 }); k.eyes(V(0, 0.88, 0.32), 0.11, 0.055, DARK); k.ball(V(0, 0.7, 0.35), [0.1, 0.08, 0.05], c2, { n: 6, m: 3 }); both((s) => k.tube([V(s * 0.3, 0.5, 0.2), V(s * 0.5, 0.5, 0.45), V(s * 0.45, 0.34, 0.66)], [0.11, 0.08, 0.05], c, { n: 5 })); }
    if (o.mouths) for (const [x, y, z, r] of [[0.1, 0.62, 0.32, 0.16], [-0.42, 0.34, 0.42, 0.12], [0.5, 0.3, 0.5, 0.11], [0.3, 0.68, -0.05, 0.1]]) { k.ball(V(x, y, z), [r, r * 0.6, r * 0.7], c2, { n: 7, m: 3 }); for (const d of [-0.5, 0, 0.5]) k.spike(V(x + d * r, y + r * 0.5, z + r * 0.55), V(x + d * r, y + r * 0.1, z + r * 0.95), 0.03, WHITE, { n: 3 }); k.ball(V(x - r * 1.2, y + r * 1.1, z - r * 0.3), 0.075, WHITE, { n: 5, m: 3 }); k.ball(V(x - r * 1.2, y + r * 1.1 + 0.03, z - r * 0.3 + 0.05), 0.04, DARK, { n: 4, m: 2 }); }
  },

  giant(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), skin = o.c === 'umber' ? RGB.coal : c;
    const two = (o.heads ?? 1) > 1, t = biped(k, { ...o }, { skin, w: 1.5, thick: 1.5, sho: 1.12, hip: 0.5, head: 0.2, stance: 0.17, noHead: two, lean: 0.07, body: o.robe || o.armour ? c2 : skin, arm: skin, legs: o.robe ? dim(c2, 0.8) : skin, shoe: o.armour ? c2 : skin, belt: RGB.umber, pads: o.armour ? c2 : null, robe: false, guard: 1 });
    if (o.belly) k.ball(V(0, 0.72, 0.1), [0.3, 0.27, 0.27], skin, { n: 8, m: 5 });
    // A hide kilt and a strap: something worn, so a giant is not a big pawn.
    const hem = [...Array(8)].map((_, i) => ((i + 0.5) * Math.PI) / 4); for (let i = 0; i < 8; i++) { const a = hem[i], b = hem[(i + 1) % 8]; k.sheet([V(0.28 * Math.sin(a), 0.6, 0.23 * Math.cos(a)), V(0.28 * Math.sin(b), 0.6, 0.23 * Math.cos(b)), V(0.38 * Math.sin(b), o.robe ? 0.2 : 0.3 + 0.05 * (i % 2), 0.33 * Math.cos(b)), V(0.38 * Math.sin(a), o.robe ? 0.2 : 0.35 - 0.05 * (i % 2), 0.33 * Math.cos(a))], i % 2 ? c2 : dim(c2, 0.85)); }
    if (!o.armour && !o.robe) k.tube([V(-0.34, 1.12, 0.14), V(0, 0.92, 0.33), V(0.3, 0.66, 0.24)], [0.045, 0.05, 0.045], c2, { n: 4 });
    const heads = two ? [-0.2, 0.2] : [0];
    for (const x of heads) {
      const h = { ...t, hd: V(x, t.hd[1], t.hd[2] + 0.04), head: 0.2 };
      if (two) k.ball(h.hd, [0.18, 0.2, 0.19], skin, { n: 8, m: 5 });
      k.block(V(x, h.hd[1] - 0.09, h.hd[2] + 0.14), [0.13, 0.065, 0.08], dim(skin, 0.94)); k.ball(V(x, h.hd[1] + 0.0, h.hd[2] + 0.21), 0.05, dim(skin, 1.08), { n: 5, m: 3 });      // a heavy jaw and a nose
      k.block(V(x, h.hd[1] + 0.09, h.hd[2] + 0.16), [0.15, 0.03, 0.04], dim(skin, 0.7)); k.eyes(V(x, h.hd[1] + 0.045, h.hd[2] + 0.18), 0.085, 0.034, eyeOf(o), !!o.glow);
      if (o.beard) { k.tube([V(x, h.hd[1] - 0.06, h.hd[2] + 0.15), V(x, h.hd[1] - 0.26, h.hd[2] + 0.22), V(x, h.hd[1] - 0.46, h.hd[2] + 0.18)], [[0.17, 0.09], [0.14, 0.08], 0.01], RGB[o.beard], { n: 6, lit: o.beard === 'lava' }); }
      if (o.helm) { k.ball(V(x, h.hd[1] + 0.03, h.hd[2] - 0.01), [0.23, 0.23, 0.23], c2, { n: 8, m: 4, cut: 0.42 }); horns(k, V(x, h.hd[1] + 0.1, h.hd[2]), 0.19, 0.24, RGB.bone); }
      else if (o.horns) horns(k, V(x, h.hd[1] + 0.12, h.hd[2] + 0.06), 0.1, 0.26, RGB.bone); else if (o.weapon !== 'rock') k.ball(V(x, h.hd[1] + 0.05, h.hd[2] - 0.05), [0.215, 0.2, 0.2], o.beard ? RGB[o.beard] : RGB.umber, { n: 7, m: 4, cut: 0.4, lit: o.beard === 'lava' });
    }
    weapon(k, o.weapon, t.hands[1], { size: 0.86, glow: o.beard === 'lava' ? RGB.orange : null }); if (two) weapon(k, 'club', t.hands[-1], { size: 0.8, lean: -1 });
  },
};

// ---------- on four legs ----------
// What each kind of four-legged beast is made of: `h` the back's height, `len` half its length, `r` the body's thickness, `leg` the legs', `neck` how far the head is
// above and ahead of the shoulders, `head` its size, `snout` [length, width], the rest its marks.
const QUAD = {
  wolf: { h: 0.68, len: 0.4, r: [0.19, 0.2], leg: 0.065, neck: [0.24, 0.2], head: 0.18, snout: [0.22, 0.55], ear: 'point', tail: 'brush', chest: 1.25 },
  cat: { h: 0.62, len: 0.42, r: [0.17, 0.17], leg: 0.07, neck: [0.2, 0.2], head: 0.19, snout: [0.1, 0.6], ear: 'round', tail: 'long', chest: 1.15 },
  bear: { h: 0.72, len: 0.38, r: [0.28, 0.29], leg: 0.11, neck: [0.1, 0.26], head: 0.22, snout: [0.17, 0.55], ear: 'round', tail: 'stub', chest: 1.05 },
  boar: { h: 0.62, len: 0.38, r: [0.23, 0.26], leg: 0.06, neck: [-0.06, 0.25], head: 0.2, snout: [0.26, 0.6], ear: 'point', tail: 'stub', tusks: 1, ridge: 1, chest: 1.2 },
  rhino: { h: 0.74, len: 0.42, r: [0.29, 0.29], leg: 0.11, neck: [-0.12, 0.27], head: 0.2, snout: [0.28, 0.75], ear: 'point', tail: 'stub', nose: 1, chest: 1.05 },
  hippo: { h: 0.62, len: 0.42, r: [0.32, 0.3], leg: 0.11, neck: [-0.02, 0.27], head: 0.21, snout: [0.24, 1.05], ear: 'round', tail: 'stub', chest: 1 },
  elephant: { h: 0.98, len: 0.36, r: [0.33, 0.33], leg: 0.13, neck: [0.14, 0.27], head: 0.26, snout: null, ear: 'fan', tail: 'thin', trunk: 1, chest: 1 },
  horse: { h: 0.98, len: 0.4, r: [0.19, 0.21], leg: 0.06, neck: [0.42, 0.24], head: 0.13, snout: [0.28, 0.72], ear: 'point', tail: 'hair', hair: 1, chest: 1.1 },
  camel: { h: 1.0, len: 0.38, r: [0.2, 0.22], leg: 0.06, neck: [0.38, 0.32], head: 0.13, snout: [0.24, 0.72], ear: 'round', tail: 'thin', humps: 2, chest: 1.05, sag: 1 },
  deer: { h: 0.9, len: 0.34, r: [0.16, 0.18], leg: 0.048, neck: [0.4, 0.16], head: 0.13, snout: [0.2, 0.62], ear: 'point', tail: 'stub', antlers: 1, chest: 1.1 },
  goat: { h: 0.72, len: 0.34, r: [0.18, 0.2], leg: 0.052, neck: [0.3, 0.16], head: 0.14, snout: [0.2, 0.62], ear: 'flop', tail: 'stub', curl: 1, chest: 1.1, goatee: 1 },
  bull: { h: 0.8, len: 0.4, r: [0.27, 0.29], leg: 0.085, neck: [0.05, 0.24], head: 0.2, snout: [0.22, 0.75], ear: 'point', tail: 'thin', bullhorn: 1, chest: 1.2, plates: 1 },
  rat: { h: 0.46, len: 0.36, r: [0.24, 0.24], leg: 0.055, neck: [-0.02, 0.26], head: 0.18, snout: [0.24, 0.5], ear: 'dish', tail: 'whip', chest: 0.85 },
  weasel: { h: 0.4, len: 0.52, r: [0.14, 0.14], leg: 0.05, neck: [0.2, 0.18], head: 0.15, snout: [0.14, 0.55], ear: 'round', tail: 'brush', chest: 1 },
  croc: { h: 0.38, len: 0.42, r: [0.24, 0.16], leg: 0.075, neck: [0.0, 0.2], head: 0.17, snout: [0.36, 0.72], ear: null, tail: 'thick', splay: 1, scutes: 1, chest: 0.95 },
  ankylo: { h: 0.56, len: 0.38, r: [0.4, 0.3], leg: 0.1, neck: [-0.08, 0.28], head: 0.18, snout: [0.14, 0.85], ear: null, tail: 'club', splay: 0.5, dome: 1, chest: 1 },
  tricera: { h: 0.74, len: 0.36, r: [0.32, 0.31], leg: 0.11, neck: [-0.04, 0.27], head: 0.21, snout: [0.24, 0.6], ear: null, tail: 'thick', frill: 1, chest: 1 },
};
function quadruped(k, o) {
  const c = colourOf(o.c), c2 = colourOf(o.c2);
  if (o.kind === 'frog') return frog(k, o, c, c2); if (o.kind === 'lamia') return lamia(k, o, c, c2); if (o.kind === 'turtle') return turtle(k, o, c, c2);
  const q = QUAD[o.kind] ?? QUAD.wolf, [rx, ry] = q.r, L = q.len, y = q.h - ry, dark = dim(c, 0.72), bones = !!o.bones, under = o.stripes || o.kind === 'horse' || o.kind === 'elephant' ? dim(c, 0.86) : mix(c, c2, 0.6), slim = o.slim ? 0.72 : 1;
  // The body, hindquarters to chest, thicker at the shoulders.
  if (bones) { k.tube([V(0, q.h, -L), V(0, q.h + 0.02, L)], [0.05, 0.05], c, { n: 5 }); for (let i = 0; i < 5; i++) k.tube([V(0, y - 0.02, -L * 0.5 + i * 0.17), V(0, y - 0.02, -L * 0.5 + i * 0.17 + 0.07)], [[rx * 1.05, ry], [rx * 1.05, ry]], i % 2 ? dim(c, 0.85) : c, { n: 8 }); k.ball(V(0, y, -L * 0.95), [rx * 0.9, ry * 0.8, 0.12], c, { n: 7, m: 3 }); }
  else k.tube([V(0, y, -L - 0.08), V(0, y + 0.02, -L * 0.72), V(0, y - (q.sag ? 0 : 0.02), 0), V(0, y + 0.02, L * 0.62), V(0, y + 0.05, L + 0.06)], [[rx * 0.5, ry * 0.55], [rx * slim, ry], [rx * 0.96 * slim, ry * 0.95], [rx * q.chest * slim, ry * q.chest], [rx * 0.55, ry * 0.6]], c, { n: 8, under });
  // Legs, the front pair straight, the hind pair with a hock.
  const sp = q.splay ?? 0, foot = 0.15, ly = y - ry * 0.25;
  both((s) => { for (const [z, hind] of [[L * 0.7, false], [-L * 0.75, true]]) {
    const x = rx * 0.72 * slim, out = sp * 0.2, st = s * (z > 0 ? 1 : -1) * 0.045, col = o.kind === 'horse' && !bones ? dark : c;
    k.tube([V(s * x, ly, z), V(s * (x + out), hind ? ly * 0.62 + 0.04 : ly * 0.58, z + (hind ? 0.05 : 0.02) + st), V(s * (x + out * 1.1), foot + 0.03, z + (hind ? -0.03 : 0.01) + st)], [q.leg * (bones ? 0.7 : hind ? 1.7 : 1.45), q.leg * (bones ? 0.6 : 1.05), q.leg * (bones ? 0.6 : 0.85)], col, { n: 5 });
    k.block(V(s * (x + out * 1.1), foot + 0.02, z + 0.035 + st), [q.leg * 1.05, 0.045, q.leg * 1.4], o.kind === 'horse' || o.kind === 'deer' || o.kind === 'goat' ? DARK : dim(c, 0.62));
  } });
  // The neck and the head, or two heads.
  const heads = o.noHead ? [] : o.heads === 2 ? [-0.17, 0.17] : [0];
  for (const x of heads) {
    const base = V(x * 0.3, y + ry * 0.35, L * 0.75), hd = V(x, y + ry * 0.35 + q.neck[0] + 0.04, Math.min(L * 0.75 + q.neck[1] + 0.05, 0.62)), r = q.head * (heads.length > 1 ? 0.88 : 1), nr = Math.max(r * 0.72, ry * 0.62);
    k.tube([base, mul(add(base, hd), 0.5), hd], [bones ? 0.07 : nr * 1.15, bones ? 0.06 : nr * 0.95, bones ? 0.06 : r * 0.75], o.mane ? c2 : c, { n: 6 });
    if (o.mane) k.ball(V(x, hd[1] - 0.03, hd[2] - 0.1), [r * 1.75, r * 1.7, r * 1.05], c2, { n: 9, m: 5 });
    k.ball(hd, [r, r * 0.95, r], c, { n: 8, m: 5 });
    const tip = q.snout ? Math.min(0.93, hd[2] + r * 0.6 + q.snout[0]) : hd[2] + r, drop = q.neck[0] > 0.35 ? 0.17 : 0.07;
    if (q.snout) { const w = r * q.snout[1]; k.tube([V(x, hd[1] - r * 0.12, hd[2] + r * 0.35), V(x, hd[1] - r * 0.2 - drop, tip)], [[w, r * 0.6], [w * (o.kind === 'hippo' ? 1.15 : 0.78), r * (o.kind === 'hippo' ? 0.7 : 0.42)]], o.kind === 'wolf' || o.kind === 'bear' || o.kind === 'cat' || o.kind === 'badger' ? mix(c, c2, 0.75) : c, { n: 6 }); if (!bones && !['croc', 'rhino', 'tricera', 'ankylo'].includes(o.kind)) k.ball(V(x, hd[1] - r * 0.06 - drop, tip), [w * 0.42, r * 0.22, 0.035], o.kind === 'rat' || o.kind === 'boar' ? RGB.pink : DARK, { n: 5, m: 3 }); }
    k.eyes(V(x, hd[1] + r * 0.34, hd[2] + r * 0.72), r * 0.55, r * (o.glow ? 0.26 : 0.2), eyeOf(o), !!o.glow);
    const ear = o.ear ?? q.ear, ec = dim(c, 0.82);
    both((s) => {
      if (ear === 'point') k.spike(V(x + s * r * 0.55, hd[1] + r * 0.6, hd[2] - r * 0.15), V(x + s * r * 0.85, hd[1] + r * 1.75, hd[2] - r * 0.3), r * 0.42, ec);
      else if (ear === 'long') k.spike(V(x + s * r * 0.5, hd[1] + r * 0.6, hd[2] - r * 0.1), V(x + s * r * 1.2, hd[1] + r * 2.9, hd[2] - r * 0.5), r * 0.42, ec);
      else if (ear === 'round') k.ball(V(x + s * r * 0.72, hd[1] + r * 0.8, hd[2] - r * 0.15), [r * 0.36, r * 0.38, r * 0.2], ec, { n: 6, m: 3 });
      else if (ear === 'dish') k.ball(V(x + s * r * 0.85, hd[1] + r * 0.9, hd[2] - r * 0.2), [r * 0.55, r * 0.55, r * 0.16], c2, { n: 7, m: 3 });
      else if (ear === 'flop') k.tube([V(x + s * r * 0.7, hd[1] + r * 0.6, hd[2]), V(x + s * r * 1.35, hd[1] + r * 0.45, hd[2]), V(x + s * r * 1.45, hd[1] - r * 0.4, hd[2] + 0.02)], [r * 0.2, r * 0.3, r * 0.2], ec, { n: 4 });
      else if (ear === 'fan') { const e = [V(s * r * 0.7, hd[1] + r * 0.7, hd[2] - 0.05), V(s * r * 1.9, hd[1] + r * 0.85, hd[2] - 0.16), V(s * r * 2.25, hd[1] - r * 0.1, hd[2] - 0.2), V(s * r * 1.5, hd[1] - r * 1.1, hd[2] - 0.14), V(s * r * 0.75, hd[1] - r * 0.4, hd[2] - 0.05)]; k.sheet(e, dim(c, 0.9), mix(c, RGB.pink, 0.3)); }
      if (q.tusks || o.tusks) k.spike(V(x + s * r * 0.5, hd[1] - r * 0.5, tip - 0.08), V(x + s * r * (o.tusks ? 0.5 : 0.95), hd[1] + (o.tusks ? -r * 1.65 : r * 0.35), tip + 0.0), r * 0.2, WHITE);
      if (q.trunk) { k.tube([V(s * 0.13, hd[1] - 0.12, hd[2] + 0.12), V(s * 0.2, hd[1] - 0.32, hd[2] + 0.3)], [0.055, 0.045], WHITE, { n: 5 }); k.spike(V(s * 0.2, hd[1] - 0.32, hd[2] + 0.3), V(s * 0.2, hd[1] - (o.shag ? 0.05 : 0.22), Math.min(0.93, hd[2] + (o.shag ? 0.5 : 0.42))), 0.045, WHITE); }
      if (q.antlers) { const a = V(s * 0.06, hd[1] + r * 0.8, hd[2] - 0.04), b = V(s * 0.28, hd[1] + 0.32, hd[2] - 0.12), e = V(s * 0.38, hd[1] + 0.56, hd[2] + 0.0); k.tube([a, b, e], [0.035, 0.03, 0.012], RGB.bone, { n: 4 }); k.spike(b, V(s * 0.24, hd[1] + 0.56, hd[2] - 0.02), 0.028, RGB.bone, { n: 3 }); k.spike(b, V(s * 0.48, hd[1] + 0.4, hd[2] - 0.2), 0.028, RGB.bone, { n: 3 }); k.spike(add(a, V(s * 0.1, 0.1, 0)), V(s * 0.18, hd[1] + 0.3, hd[2] + 0.16), 0.026, RGB.bone, { n: 3 }); }
      if (q.curl) { const a = V(s * r * 0.5, hd[1] + r * 0.75, hd[2] - 0.02); k.tube([a, V(s * r * 1.1, hd[1] + r * 1.7, hd[2] - 0.12), V(s * r * 1.7, hd[1] + r * 1.1, hd[2] - 0.26), V(s * r * 1.75, hd[1] + r * 0.1, hd[2] - 0.16)], [0.055, 0.055, 0.04, 0.006], c2, { n: 5 }); }
      if (q.bullhorn) horns(k, V(0, hd[1] + r * 0.5, hd[2]), r * 0.7, 0.3, RGB.bone, { r: 0.055, back: -0.6 });
      if (q.frill) k.tube([V(s * 0.1, hd[1] + 0.12, hd[2] + 0.02), V(s * 0.16, hd[1] + 0.34, Math.min(0.9, hd[2] + 0.38))], [0.05, 0.004], WHITE, { n: 5 });
    });
    if (q.frill) { const f = [...Array(7)].map((_, i) => { const a = -1.75 + (i * 3.5) / 6; return V(Math.sin(a) * 0.42, hd[1] + 0.06 + Math.cos(a) * 0.4, hd[2] - 0.2); }), m = V(0, hd[1], hd[2] + 0.02); for (let i = 0; i < 6; i++) k.sheet([m, f[i], f[i + 1]], i % 2 ? c2 : dim(c2, 0.8), i % 2 ? dim(c, 1.35) : dim(RGB.russet, 1)); k.spike(V(0, hd[1] - 0.02, tip - 0.08), V(0, hd[1] + 0.16, tip), 0.05, WHITE); }
    if (q.nose) { k.spike(V(0, hd[1] - 0.06, tip - 0.06), V(0, hd[1] + 0.44, Math.min(0.94, tip + 0.02)), 0.095, c2, { n: 5 }); k.spike(V(0, hd[1] + 0.02, tip - 0.2), V(0, hd[1] + 0.22, tip - 0.18), 0.05, c2, { n: 5 }); }
    if (q.trunk) k.tube([V(0, hd[1] - 0.02, hd[2] + 0.18), V(0, hd[1] - 0.24, hd[2] + 0.32), V(0, hd[1] - 0.52, hd[2] + 0.32), V(0, hd[1] - 0.68, hd[2] + 0.4)], [0.12, 0.09, 0.065, 0.05], c, { n: 6 });
    if (q.goatee) k.spike(V(0, hd[1] - 0.12, tip - 0.06), V(0, hd[1] - 0.32, tip - 0.08), 0.05, c2);
    if (o.horn) k.spike(V(0, hd[1] + 0.08, hd[2] + 0.06), V(0, Math.min(1.86, hd[1] + 0.5), hd[2] + 0.3), 0.05, RGB.gold, { n: 5, lit: true });
    // A horse's crest: hair, or fire.
    if (q.hair && !bones) for (let i = 0; i < 5; i++) { const t = i / 4, p = add(base, mul(sub(hd, base), t)), hc = o.flame ? (i % 2 ? RGB.yellow : RGB.lava) : c2; k.spike(V(0, p[1] + nr * 0.5, p[2] - nr * 0.7), V(0, p[1] + nr * (o.flame ? 2.1 : 1.2), p[2] - nr * 2.1), nr * 0.62, hc, { lit: !!o.flame, n: 4 }); }
  }
  if (q.humps) for (const z of [-0.18, 0.16]) k.ball(V(0, q.h + 0.02, z), [0.15, 0.2, 0.15], c2, { n: 6, m: 4 });
  if (o.hump) { k.ball(V(0, q.h - 0.04, L * 0.55), [rx * 0.9, 0.14, 0.2], c, { n: 7, m: 3 }); for (const [x, z] of [[0.1, 0.1], [-0.12, 0.02], [0.12, -0.14], [-0.1, -0.24]]) k.ball(V(x, q.h - 0.045, z), [0.055, 0.03, 0.06], c2, { n: 5, m: 2 }); }
  if (o.stripes) for (let i = 0; i < 4; i++) { const z = -L * 0.75 + i * L * 0.45; k.tube([V(0, y, z), V(0, y, z + 0.06)], [[rx * 1.05 * (i > 2 ? 1.1 : 1), ry * 1.06 * (i > 2 ? 1.1 : 1)], [rx * 1.05 * (i > 2 ? 1.1 : 1), ry * 1.06 * (i > 2 ? 1.1 : 1)]], c2, { n: 8, ends: false }); }
  if (q.ridge || o.spines) for (let i = 0; i < 6; i++) k.sheet([V(0, q.h - 0.04, L * 0.8 - i * 0.16), V(0, q.h + 0.13, L * 0.62 - i * 0.16), V(0, q.h - 0.05, L * 0.55 - i * 0.16)], c2);
  if (q.scutes) for (let i = 0; i < 5; i++) both((s) => k.spike(V(s * 0.09, q.h - 0.05, L * 0.6 - i * 0.2), V(s * 0.1, q.h + 0.07, L * 0.55 - i * 0.2), 0.05, dim(c, 0.72)));
  if (q.dome) { k.ball(V(0, q.h - 0.12, -0.03), [rx * 1.02, 0.24, L * 1.12], c2, { n: 9, m: 4, cut: 0.45 }); for (const z of [0.22, -0.02, -0.26]) both((s) => { k.spike(V(s * 0.17, q.h + 0.04, z), V(s * 0.2, q.h + 0.2, z - 0.03), 0.065, c); k.spike(V(s * rx * 0.92, q.h - 0.12, z), V(s * (rx + 0.18), q.h - 0.08, z - 0.04), 0.06, RGB.bone); }); }
  if (q.plates) for (const z of [0.2, 0, -0.2]) k.tube([V(0, y + 0.02, z - 0.07), V(0, y + 0.02, z + 0.07)], [[rx * 1.16, ry * 1.12], [rx * 1.2, ry * 1.16]], z ? dim(c, 1.15) : c2, { n: 8 });
  if (o.barding) { k.tube([V(0, y, -L * 0.85), V(0, y, L * 0.05)], [[rx * 1.14, ry * 1.1], [rx * 1.12, ry * 1.1]], c2, { n: 8 }); k.tube([V(0, y + 0.02, L * 0.35), V(0, y + 0.05, L + 0.02)], [[rx * 1.24, ry * 1.2], [rx * 0.9, ry * 0.9]], METAL, { n: 8 }); }
  if (o.shag) both((s) => { for (let i = 0; i < 4; i++) { const z = -L + i * 0.24; k.sheet([V(s * rx * 0.95, y + 0.05, z), V(s * rx * 0.95, y + 0.05, z + 0.26), V(s * rx * 1.02, y - ry - 0.12, z + 0.13)], dark); } });
  // The tail.
  const tz = -L - 0.04, ty = y + ry * 0.35, end = Math.max(-0.92, tz - 0.42);
  if (q.tail === 'brush') k.tube([V(0, ty, tz), V(0, ty + 0.04, tz - 0.16), V(0, ty - 0.06, Math.max(-0.88, tz - 0.32)), V(0, ty - 0.16, end)], [0.05, 0.1, 0.095, 0.01], mix(c, dark, 0.4), { n: 6 });
  else if (q.tail === 'long') k.tube([V(0, ty, tz), V(0.04, ty - 0.04, tz - 0.2), V(0.1, ty + 0.14, end), V(0.16, ty + 0.34, end + 0.02)], [0.05, 0.045, 0.04, 0.045], o.mane ? c : dark, { n: 5 });
  else if (q.tail === 'thin') { k.tube([V(0, ty, tz), V(0, ty - 0.3, tz - 0.1)], [0.03, 0.025], c, { n: 4 }); k.ball(V(0, ty - 0.33, tz - 0.1), [0.045, 0.08, 0.045], dark, { n: 5, m: 3 }); }
  else if (q.tail === 'whip') k.tube([V(0, y, tz), V(0.12, 0.22, tz - 0.2), V(0.3, 0.2, tz - 0.36), V(0.5, 0.22, tz - 0.36)], [0.055, 0.045, 0.03, 0.008], c2, { n: 5 });
  else if (q.tail === 'hair') { if (o.flame) for (const [x, u] of [[-0.07, 0.1], [0.07, 0.02], [0, 0.2]]) k.spike(V(x * 0.5, ty, tz + 0.02), V(x * 2, ty + u, tz - 0.36), 0.09, u > 0.15 ? RGB.yellow : RGB.lava, { lit: true }); else if (!bones) k.tube([V(0, ty + 0.03, tz), V(0, ty - 0.02, tz - 0.14), V(0, ty - 0.42, tz - 0.2)], [0.045, 0.085, 0.02], c2, { n: 6 }); else k.tube([V(0, ty, tz), V(0, ty - 0.3, tz - 0.2)], [0.03, 0.01], c, { n: 4 }); }
  else if (q.tail === 'thick' || q.tail === 'club') { k.tube([V(0, y, tz + 0.1), V(0.03, y * 0.8, tz - 0.12), V(0.14, y * 0.55 + 0.05, tz - 0.32), V(0.3, 0.2, Math.max(-0.88, tz - 0.42))], [[rx * 0.6 * slim, ry * 0.7], 0.12, 0.075, q.tail === 'club' ? 0.05 : 0.01], c, { n: 6 }); if (q.tail === 'club') k.ball(V(0.32, 0.24, -0.78), [0.15, 0.11, 0.14], c2, { n: 6, m: 4 }); }
  else k.ball(V(0, ty, tz - 0.04), [0.06, 0.06, 0.07], c, { n: 5, m: 3 });
}
// #2116: a lamia: a person from the waist up on a great cat's body, gold on her brow, long dark hair, a dagger and the cat's claws.
function lamia(k, o, c, c2) {
  quadruped(k, { kind: 'cat', c: o.c, c2: o.c2, noHead: 1 });
  const skin = RGB.skin, hd = V(0, 1.4, 0.42);
  k.tube([V(0, 0.6, 0.34), V(0, 0.84, 0.38), V(0, 1.1, 0.4), V(0, 1.22, 0.41)], [[0.16, 0.15], [0.15, 0.12], [0.22, 0.15], 0.07], skin, { n: 8 });
  k.tube([V(0, 0.98, 0.395), V(0, 1.1, 0.4)], [[0.2, 0.14], [0.225, 0.155]], RGB.gold, { n: 8 }); k.tube([V(0, 0.66, 0.35), V(0, 0.74, 0.36)], [0.19, 0.18], RGB.crimson, { n: 8 });
  k.ball(hd, 0.18, skin, { n: 8, m: 5 }); k.eyes(V(0, 1.43, 0.57), 0.07, 0.032, eyeOf(o), !!o.glow);
  k.ball(V(0, 1.45, 0.38), [0.2, 0.19, 0.19], RGB.black, { n: 8, m: 4, cut: 0.4 }); k.tube([V(0, 1.5, 0.3), V(0, 1.3, 0.2), V(0, 0.96, 0.22)], [[0.17, 0.08], [0.2, 0.08], [0.15, 0.02]], RGB.black, { n: 6 });
  for (let i = 0; i < 5; i++) { const a = -0.9 + i * 0.45; k.spike(V(0.16 * Math.sin(a), 1.52, 0.42 + 0.15 * Math.cos(a)), V(0.2 * Math.sin(a), 1.7 - Math.abs(i - 2) * 0.05, 0.4 + 0.17 * Math.cos(a)), 0.04, RGB.gold, { n: 3, lit: true }); }
  both((s) => { const h = V(s * 0.42, 1.0 + (s > 0 ? 0.1 : 0), 0.62); k.tube([V(s * 0.21, 1.16, 0.4), V(s * 0.38, 0.98, 0.46), h], [0.065, 0.055, 0.05], skin, { n: 5 }); k.ball(h, 0.055, skin, { n: 5, m: 3 });
    for (const d of [-0.05, 0, 0.05]) k.spike(V(s * 0.12 + d, 0.17, 0.38), V(s * 0.12 + d * 1.6, 0.16, 0.5), 0.03, RGB.bone, { n: 3 }); });
  weapon(k, 'daggers', V(0.42, 1.1, 0.62));
}
function frog(k, o, c, c2) {
  k.ball(V(0, 0.42, -0.02), [0.42, 0.28, 0.48], c, { n: 9, m: 5, under: c2 }); k.ball(V(0, 0.5, 0.34), [0.36, 0.22, 0.28], c, { n: 9, m: 5, under: c2 });
  k.tube([V(-0.3, 0.46, 0.53), V(0, 0.44, 0.64), V(0.3, 0.46, 0.53)], [0.02, 0.025, 0.02], DARK, { n: 4 });
  both((s) => { k.ball(V(s * 0.2, 0.72, 0.36), 0.12, c, { n: 7, m: 4 }); k.ball(V(s * 0.215, 0.76, 0.43), 0.075, o.glow ? RGB[o.glow] : RGB.yellow, { n: 5, m: 3, lit: true }); k.ball(V(s * 0.22, 0.79, 0.48), 0.035, DARK, { n: 4, m: 2 });
    k.tube([V(s * 0.3, 0.36, -0.2), V(s * 0.6, 0.5, -0.02), V(s * 0.56, 0.2, -0.38)], [0.16, 0.12, 0.07], c, { n: 6 }); k.block(V(s * 0.62, 0.16, -0.26), [0.09, 0.03, 0.2], c2, { yaw: s * 0.4 }); k.tube([V(s * 0.3, 0.34, 0.32), V(s * 0.45, 0.17, 0.5)], [0.08, 0.055], c, { n: 5 }); k.block(V(s * 0.47, 0.16, 0.55), [0.09, 0.03, 0.08], c2); });
  for (const [x, z] of [[0.16, 0.05], [-0.14, -0.05], [0.1, -0.26], [-0.2, 0.16]]) k.ball(V(x, 0.665 - Math.abs(z) * 0.12, z), [0.07, 0.04, 0.07], dim(c, 0.7), { n: 5, m: 2 });
  if (o.spines) for (let i = 0; i < 4; i++) k.sheet([V(0, 0.64, 0.24 - i * 0.16), V(0, 0.92, 0.1 - i * 0.16), V(0, 0.62, 0.08 - i * 0.16)], c2);
}
function turtle(k, o, c, c2) {
  k.ball(V(0, 0.36, -0.05), [0.6, 0.42, 0.62], c2, { n: 10, m: 6, under: dim(c2, 0.6) });
  for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + 0.5; k.ball(V(Math.sin(a) * 0.34, 0.62, -0.05 + Math.cos(a) * 0.36), [0.15, 0.09, 0.15], dim(c2, 1.25), { n: 6, m: 3 }); if (o.spines) k.spike(V(Math.sin(a) * 0.34, 0.66, -0.05 + Math.cos(a) * 0.36), V(Math.sin(a) * 0.44, 0.94, -0.05 + Math.cos(a) * 0.46), 0.08, RGB.bone); }
  k.ball(V(0, 0.77, -0.05), [0.17, 0.07, 0.17], dim(c2, 1.25), { n: 6, m: 3 });
  k.tube([V(0, 0.36, 0.42), V(0, 0.48, 0.62), V(0, 0.56, 0.74)], [0.13, 0.11, 0.1], c, { n: 6 }); k.ball(V(0, 0.58, 0.77), [0.15, 0.13, 0.16], c, { n: 7, m: 4 }); k.eyes(V(0, 0.64, 0.86), 0.08, 0.035, eyeOf(o)); if (o.spines) horns(k, V(0, 0.66, 0.74), 0.06, 0.18, RGB.bone, { back: 1 });
  both((s) => { for (const [z, f] of [[0.36, 0.3], [-0.45, -0.22]]) { k.tube([V(s * 0.4, 0.26, z), V(s * 0.66, 0.22, z + f * 0.4), V(s * 0.8, 0.17, z + f)], [[0.1, 0.07], [0.15, 0.05], [0.05, 0.03]], c, { n: 5 }); } }); k.spike(V(0, 0.28, -0.6), V(0, 0.2, -0.9), 0.08, c);
}

// ---------- the other plans ----------
Object.assign(plans, {
  winged(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'bird' || o.kind === 'owl') {       // in flight over its disc: a wide pair of wings, a fan of a tail, a hooked beak
      const owl = o.kind === 'owl', y = 0.82, h = owl ? 0.22 : 0.17, hd = V(0, y + 0.2, 0.36);
      k.tube([V(0, y - 0.04, -0.34), V(0, y, -0.12), V(0, y + 0.02, 0.14), V(0, y + 0.14, 0.32)], [0.08, 0.19, 0.2, 0.13], c, { n: 7, under: dim(c2, 0.95) }); k.ball(hd, [h, h, h], c2, { n: 8, m: 5 });
      k.tube([V(0, hd[1] - 0.01, hd[2] + h * 0.7), V(0, hd[1] - 0.03, hd[2] + h * 1.45)], [owl ? 0.05 : 0.07, 0.045], RGB.gold, { n: 4 }); k.spike(V(0, hd[1] - 0.03, hd[2] + h * 1.4), V(0, hd[1] - 0.15, hd[2] + h * 1.6), 0.05, RGB.gold);
      if (owl) { both((s) => { k.ball(V(s * 0.1, hd[1] + 0.04, hd[2] + 0.16), [0.09, 0.09, 0.05], WHITE, { n: 7, m: 3 }); k.spike(V(s * 0.12, hd[1] + 0.14, hd[2]), V(s * 0.2, hd[1] + 0.34, hd[2] - 0.04), 0.06, c); }); k.eyes(V(0, hd[1] + 0.05, hd[2] + 0.21), 0.1, 0.045, DARK); } else k.eyes(V(0, hd[1] + 0.05, hd[2] + h * 0.72), h * 0.62, 0.035, DARK);
      for (let i = -2; i <= 2; i++) k.sheet([V(i * 0.03, y - 0.04, -0.28), V(i * 0.13 - 0.05, y - 0.08, -0.74 + Math.abs(i) * 0.04), V(i * 0.13 + 0.06, y - 0.08, -0.74 + Math.abs(i) * 0.04)], i % 2 ? c : dim(c2, 0.9));
      both((s) => { plumeWing(k, s, V(s * 0.14, y + 0.06, 0.12), 0.93, 0.3, c, dim(c, 0.62), 5, 0.46); k.tube([V(s * 0.08, y - 0.12, -0.04), V(s * 0.1, y - 0.34, 0.06)], [0.035, 0.025], RGB.gold, { n: 4 }); for (const d of [-0.05, 0.05]) k.spike(V(s * 0.1, y - 0.34, 0.06), V(s * 0.1 + d, y - 0.42, 0.17), 0.022, DARK, { n: 3 }); });
      return post(k, 0.12, y - 0.2);
    }
    if (o.kind === 'bat') {
      const y = 0.86; k.ball(V(0, y, 0), [0.17, 0.18, 0.24], c, { n: 8, m: 5 }); k.ball(V(0, y + 0.13, 0.25), 0.16, c, { n: 8, m: 4 }); k.ball(V(0, y + 0.08, 0.39), [0.08, 0.06, 0.05], mix(c, RGB.pink, 0.5), { n: 5, m: 3 }); k.eyes(V(0, y + 0.19, 0.38), 0.07, 0.032, RGB.yellow, true);
      both((s) => { k.spike(V(s * 0.09, y + 0.22, 0.22), V(s * 0.2, y + 0.5, 0.18), 0.085, c); skinWing(k, s, V(s * 0.12, y + 0.05, 0.08), 0.93, 0.34, mix(c2, c, 0.4), dim(c, 0.7), 0.55); }); return post(k, 0.12, y - 0.12);
    }
    if (o.kind === 'ptero') {
      const y = 0.86; k.tube([V(0, y - 0.05, -0.5), V(0, y, -0.2), V(0, y + 0.02, 0.08), V(0, y + 0.18, 0.28)], [0.02, 0.12, 0.15, 0.08], c, { n: 7, under: RGB.cream }); k.ball(V(0, y + 0.22, 0.36), [0.1, 0.1, 0.12], c, { n: 7, m: 4 }); k.spike(V(0, y + 0.2, 0.42), V(0, y + 0.1, 0.92), 0.08, RGB.gold); k.spike(V(0, y + 0.26, 0.34), V(0, y + 0.5, -0.1), 0.075, c2); k.eyes(V(0, y + 0.27, 0.43), 0.065, 0.028, DARK);
      both((s) => skinWing(k, s, V(s * 0.1, y + 0.05, 0.14), 0.94, 0.26, mix(c, c2, 0.35), dim(c, 0.75), 0.5)); return post(k, 0.12, y - 0.1);
    }
    if (o.kind === 'wasp') {
      const y = 0.8; k.ball(V(0, y + 0.06, 0.12), [0.16, 0.17, 0.18], c2, { n: 7, m: 4 }); k.ball(V(0, y + 0.06, 0.38), [0.14, 0.13, 0.12], c, { n: 7, m: 4 }); for (let i = 0; i < 4; i++) k.tube([V(0, y + 0.02 - i * 0.045, -0.06 - i * 0.13), V(0, y - 0.02 - i * 0.055, -0.19 - i * 0.13)], [[0.15, 0.17, 0.14, 0.08][i], [0.17, 0.14, 0.08, 0.05][i]], i % 2 ? c2 : c, { n: 7 }); k.spike(V(0, y - 0.18, -0.56), V(0, y - 0.34, -0.8), 0.045, DARK);
      both((s) => { k.ball(V(s * 0.1, y + 0.11, 0.44), [0.06, 0.08, 0.06], RGB.crimson, { n: 5, m: 3 }); k.tube([V(s * 0.05, y + 0.16, 0.46), V(s * 0.15, y + 0.32, 0.62)], [0.015, 0.01], c2, { n: 3 }); for (const [z, e] of [[0.12, 0.25], [0.02, -0.3]]) k.sheet([V(s * 0.06, y + 0.2, z), V(s * 0.5, y + 0.52, z + e * 0.6), V(s * 0.84, y + 0.5, z + e), V(s * 0.6, y + 0.34, z + e * 1.3 - 0.12)], [0.86, 0.92, 0.95]); for (const z of [0.2, 0.08, -0.02]) k.tube([V(s * 0.1, y - 0.04, z), V(s * 0.3, y - 0.1, z + 0.02), V(s * 0.32, y - 0.32, z - 0.04)], [0.025, 0.02, 0.012], c2, { n: 3 }); });
      return post(k, 0.1, y - 0.08);
    }
    if (o.kind === 'ray') {       // a living cloak: one broad skin, a hanging tail, eyes on its front edge
      const y = 0.85; k.ball(V(0, y, 0.08), [0.24, 0.12, 0.34], c, { n: 8, m: 4, under: c2 }); both((s) => { const p = [V(0, y + 0.08, 0.36), V(s * 0.45, y + 0.24, 0.44), V(s * 0.93, y + 0.42, 0.02), V(s * 0.6, y + 0.12, -0.2), V(s * 0.5, y + 0.02, -0.52), V(s * 0.2, y, -0.4), V(0, y + 0.02, -0.4)]; for (let i = 1; i + 1 < p.length; i++) k.sheet([p[0], p[i], p[i + 1]], i % 2 ? c : dim(c, 1.25), c2); k.spike(V(s * 0.13, y + 0.06, 0.36), V(s * 0.17, y + 0.2, 0.58), 0.06, c2); });
      k.eyes(V(0, y + 0.1, 0.36), 0.12, 0.05, RGB.red); k.tube([V(0, y, -0.3), V(0.05, y - 0.1, -0.6), V(0.2, y - 0.02, -0.9)], [0.06, 0.04, 0.008], c, { n: 5 }); return post(k, 0.1, y - 0.1);
    }
    if (o.kind === 'strider') {       // a running bird with an axe of a beak
      k.ball(V(0, 0.82, -0.08), [0.25, 0.25, 0.36], c, { n: 8, m: 5 }); k.tube([V(0, 0.9, 0.14), V(0, 1.2, 0.32), V(0, 1.42, 0.32)], [0.15, 0.085, 0.09], c, { n: 6 }); k.ball(V(0, 1.46, 0.36), 0.14, c, { n: 7, m: 4 }); k.face([V(0.05, 1.62, 0.42), V(0.0, 1.44, 0.93), V(0.05, 1.1, 0.72), V(0.05, 1.36, 0.42)], V(-1, 1.4, 0.6), c2); k.face([V(-0.05, 1.62, 0.42), V(0, 1.44, 0.93), V(-0.05, 1.1, 0.72), V(-0.05, 1.36, 0.42)], V(1, 1.4, 0.6), c2); k.sheet([V(-0.05, 1.62, 0.42), V(0.05, 1.62, 0.42), V(0, 1.44, 0.93)], dim(c2, 1.15)); k.eyes(V(0, 1.53, 0.45), 0.1, 0.035, DARK);
      both((s) => { k.tube([V(s * 0.14, 0.7, -0.05), V(s * 0.2, 0.44, 0.08), V(s * 0.18, 0.18, -0.03)], [0.11, 0.05, 0.035], c2, { n: 5 }); for (const d of [-0.07, 0, 0.07]) k.spike(V(s * 0.18, 0.17, 0), V(s * 0.18 + d, 0.16, 0.2), 0.035, c2, { n: 3 }); k.sheet([V(s * 0.2, 0.98, 0.1), V(s * 0.36, 0.86, -0.1), V(s * 0.22, 0.72, -0.46)], dim(c, 0.75)); }); for (let i = -1; i <= 1; i++) k.sheet([V(0, 0.88, -0.36), V(i * 0.14 - 0.07, 1.06, -0.74), V(i * 0.14 + 0.07, 1.06, -0.74)], dim(c, 0.75)); return;
    }
    // A four-legged body under wings.
    const steed = o.kind === 'steed', lion = o.kind === 'chimera' || o.kind === 'manticore', plume = o.kind === 'griffon' || steed;
    if (steed) quadruped(k, { ...o, plan: 'beast', kind: 'horse' }); else if (lion || o.face) quadruped(k, { kind: 'cat', c: o.c, c2: o.c2, mane: lion || o.face === 'lion' ? 1 : 0 });
    else {
      quadruped(k, { kind: 'cat', c: o.c, c2: o.c }); k.tube([V(0, 0.52, 0.24), V(0, 0.86, 0.46), V(0, 0.98, 0.52)], [0.24, 0.22, 0.17], c2, { n: 8 }); k.ball(V(0, 1.0, 0.52), 0.2, c2, { n: 8, m: 5 }); k.tube([V(0, 0.99, 0.66), V(0, 0.95, 0.8)], [0.09, 0.06], RGB.gold, { n: 4 }); k.spike(V(0, 0.95, 0.78), V(0, 0.8, 0.86), 0.065, RGB.gold); k.eyes(V(0, 1.06, 0.67), 0.11, 0.038, DARK); both((s) => k.spike(V(s * 0.11, 1.13, 0.48), V(s * 0.17, 1.36, 0.4), 0.06, c2));
    }
    if (o.face === 'cat') { k.tube([V(-0.2, 0.9, 0.48), V(0, 1.0, 0.44), V(0.2, 0.9, 0.48)], [0.05, 0.08, 0.05], c2, { n: 5 }); }
    if (o.kind === 'chimera') both((s) => { if (s < 0) { k.tube([V(-0.1, 0.66, 0.24), V(-0.34, 0.98, 0.36)], [0.11, 0.09], RGB.ash, { n: 6 }); k.ball(V(-0.36, 1.02, 0.42), 0.12, RGB.ash, { n: 7, m: 4 }); k.spike(V(-0.36, 1.0, 0.48), V(-0.4, 0.92, 0.72), 0.08, RGB.ash); horns(k, V(-0.36, 1.1, 0.4), 0.05, 0.2, RGB.umber, { back: 1 }); } else { k.tube([V(0.1, 0.66, 0.24), V(0.36, 1.06, 0.34)], [0.11, 0.08], c2, { n: 6 }); k.ball(V(0.38, 1.1, 0.4), 0.12, c2, { n: 7, m: 4 }); k.tube([V(0.38, 1.08, 0.46), V(0.42, 1.03, 0.7)], [0.08, 0.05], c2, { n: 5 }); horns(k, V(0.38, 1.18, 0.38), 0.04, 0.2, RGB.bone, { back: 1 }); } });
    if (o.kind === 'manticore') { k.ball(V(0.16, 0.92, -0.86), 0.09, c2, { n: 6, m: 3 }); for (let i = 0; i < 6; i++) { const a = i * 1.05; k.spike(V(0.16, 0.92, -0.86), V(0.16 + 0.2 * Math.cos(a), 1.02 + 0.18 * Math.sin(a), -0.84), 0.04, RGB.bone, { n: 3 }); } }
    const y = steed ? 0.98 : 0.66; both((s) => (plume ? plumeWing(k, s, V(s * 0.13, y - 0.02, 0.14), 0.93, 0.5, steed ? c : o.hoof ? c2 : mix(c, c2, o.face ? 0.7 : 0.15), steed ? c2 : dim(c2, 0.85), 5, 0.5) : skinWing(k, s, V(s * 0.13, y, 0.12), 0.93, 0.5, o.kind === 'chimera' ? c2 : dim(c2, 1.2), dim(c, 0.7), 0.6)));
  },

  biped(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'rex') {       // a great head on two hind legs, balanced by its tail
      k.tube([V(0.34, 0.5, -0.9), V(0.2, 0.62, -0.66), V(0.05, 0.76, -0.4), V(0, 0.86, -0.1), V(0, 0.98, 0.18), V(0, 1.2, 0.34)], [0.01, 0.07, 0.15, 0.27, 0.25, 0.17], c, { n: 8, under: c2 }); k.ball(V(0, 1.34, 0.42), [0.2, 0.18, 0.22], c, { n: 8, m: 5 }); k.tube([V(0, 1.36, 0.5), V(0, 1.3, 0.92)], [[0.17, 0.12], [0.12, 0.08]], c, { n: 6 }); k.tube([V(0, 1.2, 0.46), V(0, 1.13, 0.84)], [[0.13, 0.05], [0.09, 0.04]], c2, { n: 5 });
      for (const z of [0.6, 0.72, 0.84]) both((s) => k.spike(V(s * 0.1, 1.25, z), V(s * 0.105, 1.15, z + 0.01), 0.03, WHITE, { n: 3 })); k.eyes(V(0, 1.45, 0.57), 0.12, 0.045, o.glow ? RGB[o.glow] : RGB.yellow);
      both((s) => { k.tube([V(s * 0.18, 0.82, -0.1), V(s * 0.27, 0.54, 0.1), V(s * 0.25, 0.34, -0.1), V(s * 0.25, 0.18, 0.02)], [0.2, 0.13, 0.075, 0.07], c, { n: 6 }); for (const d of [-0.08, 0, 0.08]) k.spike(V(s * 0.25 + d * 0.5, 0.18, 0.02), V(s * 0.25 + d, 0.16, 0.24), 0.05, dim(c, 0.7)); const b = o.arms ? 1.7 : 1; k.tube([V(s * 0.2, 1.0, 0.24), V(s * (0.2 + 0.08 * b), 0.88 , 0.3 + 0.04 * b), V(s * (0.18 + 0.1 * b), 0.82, 0.36 + 0.09 * b)], [0.06 * b, 0.045 * b, 0.02], c, { n: 4 }); if (o.horns) k.spike(V(s * 0.12, 1.48, 0.38), V(s * 0.34, 1.72, 0.56), 0.07, c2); });
      // #2116: an allosaurus: a horn over each eye, a ridge along its snout and dark bands over its back, where a tyrannosaurus has plain rings.
      if (o.crest) { both((s) => k.spike(V(s * 0.1, 1.48, 0.52), V(s * 0.12, 1.66, 0.48), 0.06, c2, { n: 4 })); for (const z of [0.62, 0.74, 0.86]) k.spike(V(0, 1.47, z - 0.04), V(0, 1.55, z), 0.04, c2, { n: 3 }); }
      if (o.stripes) for (let i = 0; i < 5; i++) { const z = 0.1 - i * 0.14, y = 1.02 - i * 0.055, r = 0.245 - i * 0.022; k.tube([V(0, y, z + 0.025), V(0, y - 0.01, z - 0.035)], [[r, r * 0.96], [r, r * 0.96]], c2, { n: 8, ends: false }); }
      else if (o.spines) for (let i = 0; i < 6; i++) both((s) => k.spike(V(s * 0.1, 1.12 - i * 0.07, 0.1 - i * 0.13), V(s * 0.18, 1.4 - i * 0.1, -0.02 - i * 0.15), 0.07, c2)); else for (let i = 0; i < 5; i++) k.tube([V(0, 1.02 - i * 0.055, 0.12 - i * 0.14), V(0, 0.99 - i * 0.055, 0.07 - i * 0.14)], [[0.24 - i * 0.022, 0.23 - i * 0.02], [0.24 - i * 0.022, 0.23 - i * 0.02]], dim(c, 0.68), { n: 8, ends: false });
      return;
    }
    if (o.kind === 'limb') { k.tube([V(-0.2, 0.2, -0.45), V(-0.05, 0.42, -0.1), V(0.05, 0.24, 0.25)], [0.16, 0.13, 0.1], c, { n: 7 }); k.ball(V(0.07, 0.24, 0.32), [0.15, 0.1, 0.14], c, { n: 7, m: 4 }); k.ball(V(-0.2, 0.2, -0.5), [0.15, 0.14, 0.05], RGB.blood, { n: 7, m: 3 }); for (let i = -2; i <= 2; i++) { const x = 0.07 + i * 0.08; k.tube([V(x, 0.26, 0.4), V(x * 1.2, 0.34, 0.54), V(x * 1.3, 0.18, 0.66)], [0.045, 0.04, 0.03], c, { n: 4 }); k.spike(V(x * 1.3, 0.18, 0.66), V(x * 1.3, 0.14, 0.78), 0.03, RGB.bone, { n: 3 }); } return; }
    if (o.kind === 'ape') {       // #2116: knuckles on the ground, a deep chest held high over short legs, a crest on its skull, a pale face under a heavy brow
      const face = mix(c2, WHITE, 0.1);
      k.tube([V(0, 0.48, -0.26), V(0, 0.76, -0.04), V(0, 1.0, 0.14)], [[0.24, 0.22], [0.32, 0.28], [0.38, 0.27]], c, { n: 8 }); k.ball(V(0, 1.1, 0.08), [0.33, 0.17, 0.24], c, { n: 8, m: 4 });
      k.ball(V(0, 0.9, 0.3), [0.22, 0.2, 0.09], mix(c, c2, 0.55), { n: 7, m: 4 });
      const hd = V(0, 1.14, 0.38); k.ball(hd, [0.19, 0.2, 0.19], c, { n: 8, m: 5 }); k.ball(V(0, 1.31, 0.3), [0.07, 0.12, 0.16], c, { n: 6, m: 3 });
      k.ball(V(0, 1.09, 0.51), [0.15, 0.15, 0.08], face, { n: 7, m: 4 }); k.ball(V(0, 1.0, 0.55), [0.12, 0.08, 0.08], dim(face, 0.9), { n: 6, m: 3 }); k.block(V(0, 1.2, 0.53), [0.17, 0.04, 0.06], dim(c, 0.8));
      k.eyes(V(0, 1.13, 0.58), 0.06, 0.03, DARK); k.eyes(V(0, 1.02, 0.62), 0.03, 0.018, DARK);
      both((s) => {
        k.tube([V(s * 0.34, 1.06, 0.14), V(s * 0.55, 0.66, 0.26), V(s * 0.48, 0.24, 0.44)], [0.16, 0.13, 0.11], c, { n: 6 }); k.ball(V(s * 0.48, 0.21, 0.47), [0.12, 0.08, 0.12], face, { n: 6, m: 3 });
        k.tube([V(s * 0.17, 0.5, -0.24), V(s * 0.3, 0.36, -0.04), V(s * 0.26, 0.19, -0.18)], [0.15, 0.11, 0.08], c, { n: 5 }); k.block(V(s * 0.27, 0.17, -0.11), [0.08, 0.04, 0.14], face);
        k.ball(V(s * 0.19, 1.14, 0.36), [0.045, 0.06, 0.04], face, { n: 5, m: 3 });
      });
      return;
    }
    if (o.kind === 'owlbear') {
      k.tube([V(0, 0.34, -0.08), V(0, 0.6, -0.04), V(0, 0.95, 0.02), V(0, 1.14, 0.08)], [0.28, 0.34, 0.32, 0.2], c, { n: 9 }); k.ball(V(0, 0.68, 0.16), [0.22, 0.3, 0.18], c2, { n: 8, m: 5 }); k.ball(V(0, 1.24, 0.14), [0.27, 0.24, 0.24], c, { n: 9, m: 5 }); both((s) => { k.ball(V(s * 0.115, 1.27, 0.33), [0.12, 0.12, 0.06], c2, { n: 8, m: 3 }); k.ball(V(s * 0.115, 1.29, 0.39), [0.06, 0.06, 0.03], RGB.orange, { n: 6, m: 3, lit: true }); k.spike(V(s * 0.15, 1.4, 0.12), V(s * 0.27, 1.66, 0.04), 0.09, c); k.tube([V(s * 0.3, 0.98, 0.04), V(s * 0.52, 0.8, 0.2), V(s * 0.5, 0.74, 0.48)], [0.15, 0.13, 0.11], c, { n: 6 }); for (const d of [-0.07, 0, 0.07]) k.spike(V(s * 0.5 + d, 0.74, 0.54), V(s * 0.5 + d, 0.6, 0.7), 0.035, RGB.bone, { n: 3 }); k.tube([V(s * 0.2, 0.42, -0.02), V(s * 0.25, 0.2, 0.04)], [0.16, 0.12], c, { n: 6 }); k.block(V(s * 0.25, 0.17, 0.12), [0.1, 0.045, 0.15], RGB.gold); for (let i = 0; i < 3; i++) k.sheet([V(s * (0.36 + i * 0.05), 0.92 - i * 0.04, 0.0), V(s * (0.48 + i * 0.05), 0.86 - i * 0.03, 0.1), V(s * (0.46 + i * 0.06), 0.62, -0.08)], i % 2 ? c2 : dim(c, 0.75)); });
      k.spike(V(0, 1.22, 0.38), V(0, 1.06, 0.56), 0.075, RGB.gold, { n: 5 }); return;
    }
    if (o.kind === 'troll') {       // long, stooped and thin, arms to its knees, a great nose
      const t = biped(k, o, { skin: c, body: c, arm: c, legs: c, w: 1.18, sho: 1.12, hip: 0.58, head: 0.19, lean: 0.2, thick: 1.05, reach: 0.15, shoe: c, belt: null }); k.sheet([V(-0.2, 0.62, 0.17), V(0.2, 0.62, 0.17), V(0.14, 0.3, 0.2), V(-0.12, 0.34, 0.2)], c2); k.spike(V(0, t.hd[1] + 0.03, t.hd[2] + 0.12), V(0, t.hd[1] - 0.12, t.hd[2] + 0.42), 0.075, dim(c, 1.15), { n: 5 }); both((s) => k.spike(V(s * 0.14, t.hd[1] + 0.04, t.hd[2]), V(s * 0.42, t.hd[1] + 0.16, t.hd[2] - 0.1), 0.07, c)); k.eyes(V(0, t.hd[1] + 0.07, t.hd[2] + 0.16), 0.08, 0.035, RGB.red, true); k.tube([V(0, t.hd[1] + 0.17, t.hd[2] + 0.05), V(0, t.hd[1] + 0.16, t.hd[2] - 0.17), V(0, t.sho - 0.05, -0.12), V(0, 0.76, -0.2)], [[0.13, 0.04], [0.17, 0.05], [0.14, 0.04], 0.02], c2, { n: 5 });
      for (const s of [-1, 1]) { const h = t.hands[s], n = V(h[0] + s * 0.1, h[1] - 0.26, h[2] + 0.1); k.tube([h, n], [0.065, 0.085], c, { n: 5 }); for (const d of [-0.07, 0, 0.07]) k.spike(add(n, V(d, 0, 0.02)), add(n, V(d * 1.8, -0.14, 0.18)), 0.035, RGB.bone, { n: 3 }); } return;
    }
    // Beast-headed folk.
    const t = biped(k, o, { skin: c, body: o.robe ? c2 : c, arm: o.robe ? c2 : c, legs: o.robe ? c2 : dim(c, 0.85), robe: !!o.robe, w: o.robe ? 1.05 : 1.25, sho: 1.06, head: 0.2, lean: o.robe ? 0.02 : 0.12, thick: 1.12, reach: o.weapon ? 0 : 0.5, hand: c, belt: RGB.umber, guard: !!o.weapon, shoe: dim(c, 0.6) }), { hd } = t, b = o.snout;
    if (!o.robe) { k.ball(V(0, 0.98, t.chest[2] - 0.02), [0.3, 0.15, 0.22], c, { n: 8, m: 4 }); k.sheet([V(-0.2, 0.58, 0.17), V(0.2, 0.58, 0.17), V(0.13, 0.28, 0.21), V(-0.13, 0.32, 0.21)], b === 'bull' ? RGB.blood : RGB.cloth); }
    const long = { wolf: 0.34, bear: 0.24, boar: 0.28, rat: 0.32, cat: 0.17, bull: 0.3 }[b], wide = { wolf: 0.11, bear: 0.13, boar: 0.12, rat: 0.09, cat: 0.12, bull: 0.15 }[b]; k.tube([V(0, hd[1] - 0.02, hd[2] + 0.1), V(0, hd[1] - 0.09, hd[2] + long)], [[wide, wide], [wide * 0.75, wide * 0.6]], b === 'cat' || b === 'wolf' || b === 'bear' ? mix(c, b === 'cat' ? RGB.cream : c2, 0.7) : c, { n: 6 }); k.ball(V(0, hd[1] - 0.05, hd[2] + long), [0.05, 0.035, 0.03], b === 'boar' || b === 'rat' ? RGB.pink : DARK, { n: 5, m: 3 });
    k.eyes(V(0, hd[1] + 0.08, hd[2] + 0.16), 0.09, 0.036, o.glow ? RGB[o.glow] : RGB.yellow, true);
    both((s) => { if (b === 'bull') { k.tube([V(s * 0.14, hd[1] + 0.12, hd[2]), V(s * 0.38, hd[1] + 0.16, hd[2] + 0.02)], [0.065, 0.055], RGB.bone, { n: 5 }); k.spike(V(s * 0.38, hd[1] + 0.16, hd[2] + 0.02), V(s * 0.46, hd[1] + 0.44, hd[2] + 0.1), 0.055, RGB.bone); } else if (b === 'wolf' || b === 'boar') k.spike(V(s * 0.11, hd[1] + 0.13, hd[2] - 0.03), V(s * 0.17, hd[1] + 0.38, hd[2] - 0.08), 0.075, dim(c, 0.8)); else k.ball(V(s * 0.14, hd[1] + 0.17, hd[2] - 0.02), b === 'rat' ? [0.11, 0.11, 0.035] : [0.07, 0.075, 0.04], b === 'rat' ? c2 : dim(c, 0.82), { n: 6, m: 3 }); if (b === 'boar') k.spike(V(s * 0.09, hd[1] - 0.12, hd[2] + 0.2), V(s * 0.15, hd[1] + 0.06, hd[2] + 0.28), 0.03, WHITE, { n: 3 }); if (!o.weapon) for (const d of [-0.05, 0, 0.05]) k.spike(add(t.hands[s], V(d, 0, 0.04)), add(t.hands[s], V(d * 1.5, -0.05, 0.19)), 0.026, RGB.bone, { n: 3 }); });
    if (b === 'cat') for (const [w, y] of [[0.205, 0.11], [0.2, 0.0]]) k.tube([V(0, hd[1] + y, hd[2] - 0.03), V(0, hd[1] + y + 0.03, hd[2] - 0.03)], [[w, w * 0.95], [w * 0.97, w * 0.92]], RGB.black, { n: 8 });
    if (b === 'rat') k.tube([V(0, 0.5, -0.12), V(0.1, 0.24, -0.4), V(0.34, 0.2, -0.6)], [0.05, 0.035, 0.008], c2, { n: 5 }); else if (b !== 'bear' && b !== 'boar') k.tube([V(0, 0.52, -0.12), V(0.04, 0.36, -0.36), V(0.12, 0.34, -0.6)], b === 'wolf' ? [0.06, 0.1, 0.01] : [0.05, 0.04, 0.03], c, { n: 5 });
    if (o.robe) k.tube([V(0, 0.54, 0), V(0, 0.62, 0)], [0.27, 0.26], RGB.gold, { n: 8 }); if (o.weapon) weapon(k, o.weapon, t.hands[1]);
  },

  serpent(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'hydra') {
      k.tube([V(0.3, 0.2, -0.88), V(0.12, 0.34, -0.6), V(0, 0.5, -0.25), V(0, 0.55, 0.08)], [0.01, 0.12, 0.28, 0.3], c, { n: 8, under: c2 }); both((s) => { for (const z of [0.12, -0.32]) { k.tube([V(s * 0.24, 0.46, z), V(s * 0.4, 0.17, z + 0.05)], [0.14, 0.1], c, { n: 5 }); k.block(V(s * 0.41, 0.16, z + 0.1), [0.1, 0.04, 0.13], dim(c, 0.7)); } });
      for (const [x, y, z] of [[0, 1.52, 0.38], [-0.34, 1.3, 0.48], [0.34, 1.34, 0.46], [-0.6, 1.0, 0.44], [0.6, 1.02, 0.42]]) { k.tube([V(x * 0.3, 0.6, 0.1), V(x * 0.85, (y + 0.6) * 0.55, 0.12), V(x, y - 0.1, z - 0.18), V(x, y, z)], [0.13, 0.095, 0.08, 0.085], c, { n: 5 }); k.ball(V(x, y, z), [0.1, 0.085, 0.11], c, { n: 6, m: 3 }); k.tube([V(x, y - 0.01, z + 0.04), V(x * 1.04, y - 0.08, z + 0.26)], [[0.08, 0.055], [0.05, 0.035]], c, { n: 5 }); k.eyes(V(x, y + 0.055, z + 0.07), 0.055, 0.026, RGB.yellow); k.sheet([V(x, y + 0.06, z), V(x, y + 0.2, z - 0.16), V(x, y - 0.06, z - 0.2)], c2); } return;
    }
    if (o.kind === 'worm') {
      const L = [V(0.6, 0.2, -0.5), V(0.1, 0.32, -0.62), V(-0.42, 0.36, -0.3), V(-0.3, 0.4, 0.12), V(0.02, 0.66, 0.12), V(0.02, 1.12, 0.12), V(0, 1.42, 0.3)], r = [0.04, 0.17, 0.24, 0.25, 0.25, 0.24, 0.23]; k.tube(L, r, c, { n: 8, under: c2 });
      for (let i = 1; i < 6; i++) { const m = mul(add(L[i], L[i + 1] ?? L[i]), 0.5), d = unit(sub(L[i + 1] ?? L[i], L[i - 1])); k.tube([sub(m, mul(d, 0.03)), add(m, mul(d, 0.03))], [(r[i] + r[i + 1]) * 0.55, (r[i] + r[i + 1]) * 0.55], dim(c, 0.72), { n: 8, ends: false }); }
      if (o.legs) for (let i = 1; i < 6; i++) both((s) => { const p = L[i], d = unit(sub(L[i + 1], L[i - 1])), q = unit(cross([0, 1, 0.01], d)); const e = add(p, mul(q, s * (r[i] + 0.16))); k.spike(add(p, mul(q, s * r[i] * 0.8)), V(Math.max(-0.93, Math.min(0.93, e[0])), Math.max(0.14, p[1] - 0.22), e[2] + 0.08), 0.055, c2); });
      if (o.face === 'drake') { k.ball(V(0, 1.46, 0.36), [0.2, 0.17, 0.2], c, { n: 7, m: 4 }); k.tube([V(0, 1.45, 0.44), V(0, 1.34, 0.86)], [[0.17, 0.12], [0.11, 0.07]], c, { n: 6 }); horns(k, V(0, 1.56, 0.32), 0.09, 0.26, RGB.bone, { back: 1 }); k.eyes(V(0, 1.55, 0.5), 0.12, 0.04, RGB.yellow); return; }
      k.tube([V(0, 1.4, 0.28), V(0, 1.47, 0.42)], [0.23, 0.27], c, { n: 8 }); k.ball(V(0, 1.47, 0.42), [0.2, 0.2, 0.06], o.glow ? RGB[o.glow] : RGB.blood, { n: 8, m: 4, lit: !!o.glow }); for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; k.spike(V(0.22 * Math.cos(a), 1.47 + 0.2 * Math.sin(a), 0.42), V(0.15 * Math.cos(a), 1.5 + 0.13 * Math.sin(a), 0.6), 0.05, WHITE, { n: 3 }); }
      return;
    }
    // A coil on the disc, and what rises out of it.
    const coil = [], cr = []; for (let i = 0; i <= 12; i++) { const a = -0.6 + i * 0.72, R = 0.5 - 0.028 * i; coil.push(V(R * Math.sin(a), 0.21 + 0.018 * i, R * Math.cos(a) - 0.04)); cr.push(i === 0 ? 0.01 : Math.min(0.14, 0.035 + i * 0.024)); }
    if (o.kind === 'snake') {
      const wing = o.wings, up = wing ? 0.2 : 0.14; coil.push(V(0.02, 0.62 + up, -0.04), V(0, 0.92 + up, 0.04), V(0, 1.04 + up, 0.22)); cr.push(0.135, 0.115, 0.11); k.tube(coil, cr, c, { n: 6, under: c2 }); for (let i = 3; i < 13; i += 2) k.ball(add(coil[i], V(0, cr[i] * 0.72, 0)), [0.075, 0.05, 0.075], c2, { n: 5, m: 2 });
      const h = V(0, 1.06 + up, 0.3); k.ball(h, [0.17, 0.105, 0.18], c, { n: 7, m: 4 }); k.tube([V(0, h[1] - 0.01, h[2] + 0.06), V(0, h[1] - 0.04, h[2] + 0.24)], [[0.14, 0.075], [0.08, 0.045]], c, { n: 6 }); k.eyes(V(0, h[1] + 0.06, h[2] + 0.1), 0.11, 0.04, RGB.yellow, true); k.tube([V(0, h[1] - 0.05, h[2] + 0.22), V(0, h[1] - 0.08, h[2] + 0.4)], [0.018, 0.012], RGB.red, { n: 3 }); both((s) => k.spike(V(0, h[1] - 0.08, h[2] + 0.39), V(s * 0.05, h[1] - 0.07, h[2] + 0.48), 0.014, RGB.red, { n: 3 }));
      if (wing) both((s) => (wing === 'feather' ? plumeWing(k, s, V(s * 0.07, 0.86, 0), 0.92, 0.46, c2, RGB.red, 5, 0.5) : skinWing(k, s, V(s * 0.07, 0.86, 0), 0.86, 0.4, c2, dim(c, 0.7), 0.5))); return;
    }
    coil.push(V(0, 0.6, -0.04), V(0, 0.86, 0)); cr.push(0.15, 0.16); k.tube(coil, cr.map((v) => v * 1.12), c, { n: 6, under: mix(c, c2, 0.5) });
    // #2116: a spirit naga: no hood; a long neck rising out of the coil to a pale face, a mane of dark hair down its back, banded scales, eyes that burn.
    if (o.kind === 'naga' && o.mane) {
      k.tube([V(0, 0.84, 0), V(0, 1.1, 0.02), V(0, 1.34, 0.12), V(0, 1.46, 0.22)], [0.17, 0.15, 0.12, 0.11], c, { n: 7, under: c2 });
      for (let i = 0; i < 5; i++) k.tube([V(0, 0.88 + i * 0.12, 0.005 + i * 0.03), V(0, 0.92 + i * 0.12, 0.01 + i * 0.03)], [0.175 - i * 0.012, 0.175 - i * 0.012], c2, { n: 7, ends: false });
      for (let i = 3; i < 13; i += 3) k.tube([sub(coil[i], V(0, 0, 0.03)), add(coil[i], V(0, 0, 0.03))], [cr[i] * 1.2, cr[i] * 1.2], c2, { n: 6, ends: false });
      const hd = V(0, 1.56, 0.3), skin = RGB.ash; k.ball(hd, [0.15, 0.18, 0.16], skin, { n: 8, m: 5 }); k.block(V(0, hd[1] - 0.13, hd[2] + 0.06), [0.08, 0.05, 0.08], dim(skin, 0.9));
      k.eyes(V(0, hd[1] + 0.03, hd[2] + 0.14), 0.065, 0.04, eyeOf(o), true);
      k.ball(V(0, hd[1] + 0.06, hd[2] - 0.04), [0.17, 0.16, 0.17], RGB.black, { n: 8, m: 4, cut: 0.42 });
      for (let i = -2; i <= 2; i++) k.tube([V(i * 0.06, hd[1] + 0.1, hd[2] - 0.1), V(i * 0.11, hd[1] - 0.12, hd[2] - 0.3), V(i * 0.14, hd[1] - 0.52, hd[2] - 0.38)], [0.05, 0.045, 0.008], RGB.black, { n: 4 });
      both((s) => k.spike(V(s * 0.1, hd[1] + 0.14, hd[2] + 0.02), V(s * 0.16, hd[1] + 0.34, hd[2] - 0.1), 0.035, RGB.gold, { n: 3 }));
      return;
    }
    if (o.kind === 'naga') { k.tube([V(0, 0.84, 0), V(0, 1.12, 0.02), V(0, 1.36, 0.1)], [0.17, 0.19, 0.13], c, { n: 7, under: c2 }); k.face([V(0, 1.62, 0.04), V(-0.3, 1.42, 0.0), V(-0.34, 1.16, 0), V(0, 0.96, 0), V(0.34, 1.16, 0), V(0.3, 1.42, 0)], V(0, 1.3, -1), c2); k.face([V(0, 1.62, 0.04), V(-0.3, 1.42, 0.0), V(-0.34, 1.16, 0), V(0, 0.96, 0), V(0.34, 1.16, 0), V(0.3, 1.42, 0)], V(0, 1.3, 1), dim(c2, 0.7)); const hd = V(0, 1.42, 0.18); k.ball(hd, [0.17, 0.19, 0.17], mix(c, RGB.cream, 0.55), { n: 8, m: 5 }); k.eyes(V(0, 1.47, 0.32), 0.075, 0.036, eyeOf(o), !!o.glow); k.tube([V(-0.17, 1.5, 0.14), V(0, 1.6, 0.18), V(0.17, 1.5, 0.14)], [0.03, 0.05, 0.03], RGB.gold, { n: 4 }); return; }
    // A person from the waist up.
    const skin = o.hair ? c2 : o.kind === 'torso' && (o.c === 'plum') ? c2 : mix(c, RGB.skin, o.weapon ? 0.15 : 0.5), hd = V(0, 1.5, 0.08); k.tube([V(0, 0.82, 0), V(0, 0.98, 0.01), V(0, 1.24, 0.02), V(0, 1.34, 0.04)], [[0.15, 0.13], [0.16, 0.13], [0.24, 0.16], 0.07], skin, { n: 8 }); k.tube([V(0, 1.08, 0.015), V(0, 1.2, 0.02)], [[0.215, 0.165], [0.245, 0.18]], o.hair ? RGB.gold : dim(c, 0.8), { n: 8 }); k.ball(hd, 0.19, skin, { n: 8, m: 5 }); k.eyes(V(0, 1.53, 0.24), 0.075, 0.036, eyeOf(o), !!o.glow);
    if (o.hair) for (let i = 0; i < 9; i++) { const a = i * 0.7, r = i < 6 ? 0.34 : 0.2, x = Math.sin(a), z = Math.cos(a); k.tube([V(x * 0.1, 1.6, 0.05 + z * 0.09), V(x * 0.24, 1.72, 0.05 + z * 0.2), V(x * r, 1.6 + 0.03 * (i % 3), 0.05 + z * r)], [0.045, 0.04, 0.045], c, { n: 4 }); } else hairOf(k, { hd, head: 0.19 }, o.weapon ? RGB.lava : RGB.black);
    for (let i = 0; i < (o.arms ?? 2) / 2; i++) both((s) => { const y = 1.24 - i * 0.12, h = V(s * (0.52 + 0.04 * i), y + 0.12 - i * 0.24, 0.2 - 0.06 * i); k.tube([V(s * 0.22, y, 0.02), V(s * 0.42, y - 0.14, 0.05), h], [0.065, 0.055, 0.05], skin, { n: 4 }); k.ball(h, 0.055, skin, { n: 5, m: 3 }); if (o.arms > 2) weapon(k, 'sword', h, { size: 0.62, lean: s }); }); if (o.weapon) weapon(k, o.weapon, V(0.52, 1.34, 0.2), { size: 0.8 });
  },

  crawler(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), eye = o.glow ? RGB[o.glow] : RGB.red, legs = (list, r, foot, col = c) => { for (const [z, a, len, up] of list) both((s) => { const x = Math.sin(a), f = Math.cos(a), rt = V(s * r, foot, z); k.tube([rt, V(s * (r + x * len * 0.5), foot + up, z + f * len * 0.5), V(s * (r + x * len), 0.14, z + f * len)], [0.045, 0.038, 0.012], col, { n: 4 }); }); };
    if (o.kind === 'spider') {
      k.ball(V(0, 0.48, -0.36), [0.3, 0.27, 0.35], c, { n: 9, m: 6 }); k.ball(V(0, 0.38, 0.1), [0.2, 0.15, 0.22], dim(c, 1.15), { n: 8, m: 4 }); for (const [z, w] of [[-0.24, 0.1], [-0.42, 0.13], [-0.56, 0.07]]) k.ball(V(0, 0.735 - Math.abs(z + 0.36) * 0.32, z), [w, 0.035, 0.06], c2, { n: 6, m: 2 });
      legs([[0.2, 0.55, 0.72, 0.4], [0.1, 1.15, 0.7, 0.44], [0.0, 1.85, 0.7, 0.44], [-0.08, 2.5, 0.78, 0.42]], 0.15, 0.38, dim(c, 0.85));
      if (o.rider) { const y = 0.45; k.tube([V(0, y, 0.12), V(0, y + 0.25, 0.14), V(0, y + 0.5, 0.15), V(0, y + 0.6, 0.16)], [0.14, 0.13, 0.2, 0.06], c2, { n: 7 }); const hd = V(0, y + 0.76, 0.18); k.ball(hd, 0.17, RGB.slate, { n: 8, m: 5 }); hairOf(k, { hd, head: 0.17 }, WHITE); k.eyes(V(0, hd[1] + 0.02, 0.33), 0.065, 0.032, RGB.red, true); both((s) => k.tube([V(s * 0.2, y + 0.46, 0.15), V(s * 0.38, y + 0.26, 0.24), V(s * 0.4, y + 0.36, 0.42)], [0.06, 0.05, 0.05], RGB.slate, { n: 5 })); weapon(k, 'spear', V(0.4, y + 0.36, 0.42), { size: 0.8 }); return; }
      for (const [x, y, r] of [[0.05, 0.47, 0.04], [0.13, 0.45, 0.035], [0.05, 0.4, 0.028]]) k.eyes(V(0, y, 0.29 - x * 0.3), x, r, eye, true); both((s) => { k.tube([V(s * 0.07, 0.34, 0.28), V(s * 0.09, 0.28, 0.4)], [0.05, 0.04], c2, { n: 4 }); k.spike(V(s * 0.09, 0.28, 0.4), V(s * 0.05, 0.16, 0.44), 0.035, WHITE, { n: 3 }); }); return;
    }
    if (o.kind === 'centipede') { const n = 9, p = [...Array(n)].map((_, i) => V(0.26 * Math.sin(i * 0.95), 0.27, -0.72 + i * 0.17)); for (let i = 0; i < n; i++) { k.ball(p[i], [i === n - 1 ? 0.17 : 0.14 + 0.012 * i, 0.12, 0.12], i % 2 ? dim(c, 0.8) : c, { n: 6, m: 3 }); if (i < n - 1) both((s) => k.tube([p[i], add(p[i], V(s * 0.25, 0.08, 0.04)), add(p[i], V(s * 0.36, -0.13, 0.0))], [0.03, 0.025, 0.008], c2, { n: 3 })); } const h = p[n - 1]; k.eyes(add(h, V(0, 0.06, 0.09)), 0.08, 0.03, RGB.black); both((s) => { k.spike(add(h, V(s * 0.09, -0.02, 0.08)), add(h, V(s * 0.03, -0.04, 0.24)), 0.035, c2); k.tube([add(h, V(s * 0.06, 0.06, 0.08)), add(h, V(s * 0.24, 0.24, 0.12))], [0.018, 0.008], c2, { n: 3 }); }); return; }
    if (o.kind === 'scorpion') {
      k.ball(V(0, 0.32, 0.04), [0.24, 0.15, 0.34], c, { n: 8, m: 4 }); for (let i = 0; i < 3; i++) k.tube([V(0, 0.33, -0.04 - i * 0.12), V(0, 0.33, -0.1 - i * 0.12)], [[0.25 - i * 0.035, 0.165], [0.24 - i * 0.035, 0.16]], c2, { n: 8 }); const T = [V(0, 0.34, -0.34), V(0, 0.52, -0.6), V(0, 0.86, -0.7), V(0, 1.16, -0.52), V(0, 1.26, -0.24)]; k.tube(T, [0.11, 0.1, 0.085, 0.075, 0.07], c, { n: 6 }); for (const t of T.slice(1)) k.ball(t, 0.115, dim(c, 1.15), { n: 6, m: 4 }); k.spike(V(0, 1.24, -0.18), V(0, 1.02, 0.02), 0.07, c2);
      legs([[0.16, 1.0, 0.48, 0.2], [0.04, 1.5, 0.48, 0.2], [-0.1, 2.0, 0.48, 0.2]], 0.18, 0.3, c2); pincers(k, c, 0.32, 0.26); k.eyes(V(0, 0.44, 0.28), 0.06, 0.03, DARK); return;
    }
    if (o.kind === 'crab') { k.ball(V(0, 0.38, -0.08), [0.44, 0.19, 0.32], c, { n: 9, m: 5, under: c2 }); for (const [x, z] of [[0, -0.1], [0.2, -0.02], [-0.2, -0.02], [0.12, -0.24], [-0.12, -0.24]]) k.ball(V(x, 0.54 - Math.abs(x) * 0.12, z), [0.05, 0.03, 0.05], dim(c, 1.25), { n: 5, m: 2 }); legs([[0.08, 1.15, 0.5, 0.2], [-0.06, 1.55, 0.5, 0.2], [-0.2, 2.0, 0.5, 0.2]], 0.32, 0.32); pincers(k, c, 0.42, 0.34); both((s) => { k.tube([V(s * 0.12, 0.48, 0.16), V(s * 0.14, 0.68, 0.24)], [0.025, 0.022], c, { n: 4 }); k.ball(V(s * 0.14, 0.71, 0.25), 0.055, WHITE, { n: 6, m: 3 }); k.ball(V(s * 0.14, 0.73, 0.295), 0.03, DARK, { n: 4, m: 2 }); }); return; }
    // A beetle: two hard wing cases and a pair of jaws.
    k.ball(V(0, 0.42, -0.2), [0.36, 0.28, 0.46], c, { n: 9, m: 6 }); k.sheet([V(0, 0.71, 0.1), V(-0.025, 0.72, -0.2), V(0, 0.6, -0.6), V(0.025, 0.72, -0.2)], c2); k.ball(V(0, 0.38, 0.26), [0.26, 0.18, 0.18], dim(c, 1.25), { n: 8, m: 4 }); k.ball(V(0, 0.34, 0.46), [0.18, 0.13, 0.14], c, { n: 7, m: 4 }); both((s) => { k.tube([V(s * 0.09, 0.32, 0.54), V(s * 0.2, 0.31, 0.68), V(s * 0.06, 0.3, 0.84)], [0.05, 0.045, 0.01], c2, { n: 4 }); k.ball(V(s * 0.2, 0.62, -0.16), [0.1, 0.05, 0.12], o.glow ? RGB[o.glow] : dim(c, 1.35), { n: 6, m: 3, lit: !!o.glow }); k.ball(V(s * 0.13, 0.42, 0.52), 0.05, o.glow ? RGB[o.glow] : DARK, { n: 5, m: 3, lit: !!o.glow }); k.tube([V(s * 0.06, 0.45, 0.52), V(s * 0.22, 0.66, 0.66)], [0.02, 0.01], c2, { n: 3 }); }); legs([[0.26, 0.95, 0.5, 0.2], [-0.02, 1.5, 0.5, 0.24], [-0.3, 2.1, 0.52, 0.22]], 0.24, 0.34, dim(c, 0.8));
  },

  fish(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'shark') { const y = 0.62; k.tube([V(0.12, y, -0.72), V(0.04, y, -0.42), V(0, y, -0.05), V(0, y, 0.34), V(0, y + 0.02, 0.66), V(0, y + 0.02, 0.86)], [0.04, 0.13, 0.25, 0.24, 0.15, 0.03], c, { n: 8, under: c2 }); k.sheet([V(0, y + 0.18, 0.16), V(0, y + 0.62, -0.18), V(0, y + 0.18, -0.2)], dim(c, 0.85)); k.sheet([V(0.12, y, -0.66), V(0.24, y + 0.4, -0.92), V(0.17, y, -0.78), V(0.22, y - 0.26, -0.9)], dim(c, 0.85)); both((s) => { k.sheet([V(s * 0.18, y - 0.06, 0.26), V(s * 0.62, y - 0.18, -0.02), V(s * 0.2, y - 0.08, -0.02)], dim(c, 0.85), c2); k.ball(V(s * 0.15, y + 0.08, 0.58), 0.035, DARK, { n: 4, m: 2 }); if (o.c === 'black') k.ball(V(s * 0.17, y + 0.13, 0.44), [0.06, 0.05, 0.1], WHITE, { n: 6, m: 3 }); }); k.tube([V(-0.13, y - 0.09, 0.64), V(0, y - 0.09, 0.76), V(0.13, y - 0.09, 0.64)], [0.02, 0.03, 0.02], RGB.blood, { n: 4 }); return wave(k, y - 0.2); }
    if (o.kind === 'plesio') { k.tube([V(0, 0.36, -0.86), V(0, 0.42, -0.6), V(0, 0.48, -0.2), V(0, 0.52, 0.08), V(0, 0.78, 0.3), V(0, 1.14, 0.36), V(0, 1.38, 0.48)], [0.01, 0.12, 0.3, 0.27, 0.12, 0.08, 0.08], c, { n: 8, under: c2 }); k.ball(V(0, 1.42, 0.54), [0.1, 0.09, 0.12], c, { n: 7, m: 4 }); k.tube([V(0, 1.41, 0.6), V(0, 1.36, 0.8)], [0.075, 0.04], c, { n: 5 }); k.eyes(V(0, 1.47, 0.61), 0.065, 0.028, DARK); both((s) => { for (const [z, l] of [[0.02, 0.6], [-0.42, 0.45]]) k.tube([V(s * 0.2, 0.44, z), V(s * (0.2 + l * 0.6), 0.36, z - 0.02), V(s * (0.2 + l), 0.24, z - 0.26)], [[0.09, 0.05], [0.13, 0.04], 0.01], dim(c, 0.85), { n: 5 }); }); return wave(k, 0.3); }
    if (o.kind === 'seahorse') { k.tube([V(0.14, 0.24, 0.12), V(0.06, 0.2, 0.22), V(-0.02, 0.3, 0.12), V(0, 0.52, -0.06), V(0, 0.8, -0.02), V(0, 1.12, 0.08), V(0, 1.36, 0.06)], [0.03, 0.05, 0.075, 0.13, 0.22, 0.17, 0.12], c, { n: 7, under: c2 }); k.ball(V(0, 1.42, 0.14), 0.15, c, { n: 7, m: 4 }); k.tube([V(0, 1.4, 0.24), V(0, 1.32, 0.52)], [0.07, 0.05], c, { n: 5 }); k.eyes(V(0, 1.48, 0.25), 0.1, 0.035, DARK); for (let i = 0; i < 5; i++) k.spike(V(0, 1.52 - i * 0.17, 0.03 - i * 0.045), V(0, 1.68 - i * 0.18, -0.2 - i * 0.03), 0.06, c2); k.sheet([V(0, 0.94, -0.18), V(0, 0.98, -0.46), V(0, 0.72, -0.4), V(0, 0.68, -0.2)], c2); return wave(k, 0.3); }
    if (o.kind === 'octopus') { k.ball(V(0, 0.86, -0.12), [0.3, 0.4, 0.34], c, { n: 9, m: 6 }); k.ball(V(0, 0.52, 0.06), [0.28, 0.22, 0.26], c, { n: 8, m: 4 }); both((s) => { k.ball(V(s * 0.19, 0.64, 0.24), 0.085, o.glow ? RGB[o.glow] : WHITE, { n: 6, m: 4, lit: !!o.glow }); k.ball(V(s * 0.2, 0.66, 0.31), [0.05, 0.025, 0.03], DARK, { n: 5, m: 2 }); }); for (let i = 0; i < 8; i++) { const a = (i + 0.5) * (Math.PI / 4), x = Math.sin(a), z = Math.cos(a), t = i % 2 ? 0.5 : 0.24; k.tube([V(x * 0.18, 0.42, z * 0.18), V(x * 0.48, 0.24, z * 0.48), V(x * 0.74, 0.22, z * 0.74), V(x * 0.86 + z * 0.08, 0.2 + t, z * 0.86 - x * 0.08)], [0.115, 0.09, 0.065, 0.015], i % 2 ? c : dim(c, 1.15), { n: 5, under: c2 }); } return; }
    // #2116: a great fish that lies on the floor, not in water: a heavy blunt head with three eyes one above another, a fin along its back, and four feelers, two reaching forward and two trailing.
    if (o.kind === 'aboleth') {
      const y = 0.46, B = [V(0.16, 0.3, -0.9), V(0.06, 0.34, -0.62), V(0, y, -0.26), V(0, y + 0.04, 0.12), V(0, y + 0.06, 0.44), V(0, y + 0.02, 0.66)], R = [[0.04, 0.03], [0.14, 0.11], [0.3, 0.26], [0.34, 0.3], [0.3, 0.27], [0.18, 0.15]];
      k.tube(B, R, c, { n: 9, under: c2 }); k.ball(V(0, 0.18, 0), [0.6, 0.04, 0.66], mix(c, WHITE, 0.45), { n: 9, m: 2, lit: true });       // the slime it lies in
      k.sheet([V(0, y + 0.3, 0.36), V(0, y + 0.66, 0.02), V(0, y + 0.5, -0.36), V(0, y + 0.28, -0.5), V(0, y + 0.28, 0.06)], dim(c2, 0.9), dim(c, 0.7));
      k.sheet([V(0.16, 0.3, -0.88), V(0.34, 0.62, -0.92), V(0.24, 0.32, -0.76), V(0.36, 0.06 + 0.12, -0.9)], dim(c, 0.85));
      for (const [i, yy] of [[0, 0.04], [1, 0.17], [2, 0.3]]) { const z = 0.66 - i * 0.045; k.ball(V(0, y + yy, z), 0.07 - i * 0.008, eyeOf(o), { n: 6, m: 3, lit: true }); k.ball(V(0, y + yy, z + 0.055), 0.025, DARK, { n: 4, m: 2 }); }
      k.tube([V(-0.14, y - 0.12, 0.66), V(0, y - 0.14, 0.72), V(0.14, y - 0.12, 0.66)], [0.025, 0.03, 0.025], RGB.blood, { n: 4 });
      both((s) => {
        k.tube([V(s * 0.16, y - 0.06, 0.6), V(s * 0.42, 0.26, 0.74), V(s * 0.66, 0.2, 0.62), V(s * 0.84, 0.3, 0.4), V(s * 0.9, 0.22, 0.2)], [0.075, 0.06, 0.05, 0.035, 0.012], c2, { n: 5 });
        k.tube([V(s * 0.24, y - 0.04, 0.28), V(s * 0.54, 0.24, 0.12), V(s * 0.74, 0.2, -0.24), V(s * 0.62, 0.2, -0.6), V(s * 0.46, 0.24, -0.84)], [0.07, 0.055, 0.045, 0.03, 0.01], c2, { n: 5 });
        k.sheet([V(s * 0.3, y - 0.02, 0.24), V(s * 0.56, y - 0.12, 0.02), V(s * 0.3, y - 0.06, -0.06)], dim(c, 0.85), c2);
      });
      return;
    }
    if (o.kind === 'eel') { const y = 0.5; k.tube([V(-0.3, y, -0.88), V(-0.12, y, -0.6), V(0.04, y + 0.02, -0.22), V(0, y + 0.04, 0.2), V(0, y + 0.06, 0.56)], [0.02, 0.12, 0.22, 0.29, 0.22], c, { n: 8, under: c2 }); k.ball(V(0, y + 0.06, 0.58), [0.24, 0.2, 0.22], c, { n: 8, m: 4, under: c2 }); k.eyes(V(0, y + 0.2, 0.68), 0.13, 0.05, RGB[o.glow], true); both((s) => { k.tube([V(s * 0.22, y + 0.04, 0.3), V(s * 0.6, y + 0.36, 0.3), V(s * 0.72, y + 0.2, 0.6), V(s * 0.5, y + 0.02, 0.76)], [0.06, 0.055, 0.045, 0.01], c2, { n: 5 }); k.tube([V(s * 0.22, y + 0.02, 0.05), V(s * 0.66, y + 0.22, -0.1), V(s * 0.86, y - 0.05, 0.1)], [0.06, 0.05, 0.01], c2, { n: 5 }); }); k.sheet([V(0, y + 0.28, 0.24), V(0, y + 0.5, -0.1), V(-0.06, y + 0.38, -0.5), V(-0.02, y + 0.2, -0.3)], dim(c, 0.75)); k.sheet([V(-0.12, y + 0.08, -0.6), V(-0.26, y + 0.34, -0.92), V(-0.34, y - 0.2, -0.92), V(-0.14, y - 0.08, -0.62)], dim(c, 0.75)); return wave(k, 0.3); }
    // Merfolk: a curl of a tail, a person above it.
    k.tube([V(0.36, 0.42, -0.46), V(0.24, 0.24, -0.34), V(0.02, 0.24, -0.12), V(0, 0.46, 0.02), V(0, 0.72, 0)], [0.05, 0.09, 0.15, 0.18, 0.16], c, { n: 7 }); both((s) => k.sheet([V(0.36, 0.4, -0.45), V(0.36 + s * 0.22, 0.7, -0.62), V(0.4, 0.52, -0.6)], dim(c, 1.25))); const hd = V(0, 1.38, 0.07); k.tube([V(0, 0.7, 0), V(0, 0.84, 0), V(0, 1.12, 0.02), V(0, 1.22, 0.04)], [[0.17, 0.14], [0.17, 0.14], [0.25, 0.17], 0.07], c2, { n: 8 }); k.ball(hd, 0.2, c2, { n: 8, m: 5 }); hairOf(k, { hd, head: 0.2 }, o.glow ? dim(c, 0.6) : RGB.orange); k.eyes(V(0, 1.41, 0.25), 0.08, 0.035, eyeOf(o), !!o.glow); both((s) => { const h = V(s * 0.5, 0.96, 0.26); k.tube([V(s * 0.24, 1.08, 0.02), V(s * 0.4, 0.86, 0.08), h], [0.07, 0.06, 0.055], c2, { n: 5 }); k.ball(h, 0.06, c2, { n: 5, m: 3 }); }); weapon(k, o.weapon, V(0.5, 0.96, 0.26)); wave(k, 0.16);
  },

  swarm(k, o) {       // many small ones over the whole disc, no two the same way round
    const c = colourOf(o.c), c2 = colourOf(o.c2), N = o.kind === 'bug' ? 16 : o.kind === 'claw' ? 8 : 10;
    for (let i = 0; i < N; i++) {
      const big = o.kind === 'bug' ? 1.35 : 1.45, a = i * 2.4, R = 0.66 * Math.sqrt((i + 0.3) / N), x = R * Math.sin(a), z = R * Math.cos(a), t = a + 1.2 + (i % 3) * 0.5, f = V(Math.sin(t), 0, Math.cos(t)), s = V(f[2], 0, -f[0]), col = i % 3 === 0 ? dim(c, 1.35) : c, at = (y, fwd, sd = 0) => add(V(x, y, z), add(mul(f, fwd * big), mul(s, sd * big)));
      if (o.kind === 'fly') { const y = 0.36 + ((i * 7) % 10) * 0.075; k.tube([at(y, -0.1), at(y, 0.02), at(y + 0.03, 0.13)], [0.03, 0.08, 0.065], col, { n: 4 }); for (const d of [-1, 1]) k.sheet([at(y + 0.02, 0.06), at(y + 0.12 + 0.08 * (i % 2), 0.02, d * 0.24), at(y, -0.12, d * 0.17)], c2, col); }
      else if (o.kind === 'bug') { const y = i < 9 ? 0.2 : 0.35 + (i % 4) * 0.16; k.ball(at(y, 0), [0.1, 0.075, 0.1], i % 2 ? c2 : col, { n: 5, m: 3 }); k.ball(at(y, 0.085), [0.04, 0.035, 0.04], c, { n: 4, m: 2 }); for (const d of [-1, 1]) k.sheet([at(y + 0.04, 0.02), at(y + (i < 9 ? 0.0 : 0.09), 0.05, d * 0.16), at(y + (i < 9 ? 0 : 0.05), -0.08, d * 0.14)], i < 9 ? c : [0.85, 0.9, 0.92]); }
      else if (o.kind === 'fin') { const y = 0.28 + (i % 4) * 0.14; k.tube([at(y, -0.12), at(y, 0.02), at(y, 0.14)], [[0.02, 0.04], [0.07, 0.13], [0.04, 0.05]], col, { n: 5, under: c2 }); k.sheet([at(y, -0.1), at(y + 0.1, -0.22), at(y - 0.08, -0.22)], c2); k.sheet([at(y + 0.07, 0.05), at(y + 0.18, -0.04), at(y + 0.06, -0.06)], c2); }
      else if (o.kind === 'rat') { const y = 0.22 + (i % 5 === 0 ? 0.13 : 0); k.tube([at(y, -0.14), at(y + 0.02, -0.02), at(y, 0.13), at(y - 0.02, 0.22)], [0.07, 0.13, 0.09, 0.03], col, { n: 5 }); k.tube([at(y, -0.13), at(y - 0.05, -0.3, 0.06)], [0.018, 0.006], c2, { n: 3 }); for (const d of [-1, 1]) k.ball(at(y + 0.07, 0.11, d * 0.05), 0.032, c2, { n: 4, m: 2 }); }
      else if (o.kind === 'wriggle') { const y = 0.19 + (i % 3) * 0.05; k.tube([at(y, -0.26), at(y, -0.12, 0.08), at(y, 0.02, -0.06), at(y + 0.06, 0.14, 0.05), at(y + 0.16, 0.24)], [0.01, 0.055, 0.07, 0.06, 0.07], i % 2 ? col : c2, { n: 4 }); }
      else { const y = 0.23 + (i % 4 === 0 ? 0.14 : 0); k.ball(at(y, 0), [0.09, 0.055, 0.09], col, { n: 6, m: 3 }); k.tube([at(y, -0.05), at(y + 0.03, -0.18)], [0.05, 0.045], c2, { n: 4 }); for (let d = -1.5; d <= 1.5; d++) k.tube([at(y + 0.01, 0.06, d * 0.045), at(y + 0.05, 0.13, d * 0.055), at(y - 0.05, 0.2, d * 0.06)], [0.022, 0.02, 0.006], col, { n: 3 }); }
    }
  },

  spirit(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'wisp') { k.ball(V(0, 0.95, 0), 0.24, c2, { n: 8, m: 5, lit: true }); for (let i = 0; i < 8; i++) { const a = i * 0.785; k.spike(V(0.17 * Math.sin(a), 0.95, 0.17 * Math.cos(a)), V(0.42 * Math.sin(a + 0.5), 1.2 + 0.16 * (i % 2), 0.42 * Math.cos(a + 0.5)), 0.11, c, { lit: true }); } k.spike(V(0, 1.05, 0), V(0.05, 1.62, -0.05), 0.17, c, { n: 6, lit: true }); for (let i = 0; i < 3; i++) k.ball(V(0.2 * Math.sin(i * 2.2), 0.3 + i * 0.13, 0.2 * Math.cos(i * 2.2)), 0.05, c, { n: 5, m: 3, lit: true }); return; }
    // No legs: a torn sheet of a body that narrows to nothing over the disc.
    const n = 9, rag = (y, r, i) => { const a = ((i + 0.5) * 2 * Math.PI) / n; return V(r * Math.sin(a), y, r * 0.8 * Math.cos(a) - (1 - y) * 0.16); }; k.tube([V(0, 0.52, -0.1), V(0, 0.8, -0.04), V(0, 1.06, 0.03), V(0, 1.18, 0.08)], [0.22, 0.2, 0.25, 0.1], c, { n });
    for (let i = 0; i < n; i++) k.sheet([rag(0.6, 0.23, i), rag(0.6, 0.23, i + 1), rag(i % 2 ? 0.2 : 0.36, 0.34, i + 0.6)], i % 2 ? dim(c, 0.88) : c, dim(c, 0.7)); const hd = V(0, 1.36, 0.1), t = { hd, head: 0.22, neck: V(0, 1.16, 0.08), sho: 1.1, w: 1 };
    if (o.hood) hood(k, t, c); else { k.ball(hd, [0.21, 0.24, 0.21], c, { n: 8, m: 5 }); k.tube([V(0, 1.46, 0), V(0, 1.42, -0.24), V(0, 1.28, -0.5)], [0.17, 0.11, 0.01], c2, { n: 6 }); k.ball(V(0, 1.26, 0.27), [0.06, 0.085, 0.05], o.c === 'black' ? c2 : DARK, { n: 6, m: 3 }); }
    k.eyes(V(0, 1.4, hd[2] + (o.hood ? 0.24 : 0.17)), 0.085, 0.05, o.c === 'black' ? c2 : o.hood ? RGB[o.c2] : DARK, true); both((s) => { k.tube([V(s * 0.23, 1.06, 0.05), V(s * 0.5, 1.02, 0.18), V(s * 0.5, 1.12, 0.5)], [0.09, 0.085, 0.045], c, { n: 5 }); for (const d of [-0.06, 0, 0.06]) k.spike(V(s * 0.5 + d * 0.6, 1.12, 0.48), V(s * 0.5 + d * 1.6, 1.08, 0.66), 0.026, c2, { n: 3 }); k.sheet([V(s * 0.3, 1.05, 0.06), V(s * 0.5, 0.98, 0.24), V(s * 0.42, 0.66, 0.1)], dim(c, 0.85)); });
  },

  fiend(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), fair = o.c2 === 'skin' || o.c === 'skin', skin = fair ? RGB.skin : c, low = o.low ? 0.8 : 1, t = biped(k, o, { skin, body: fair ? (o.c === 'skin' ? c2 : c) : c, arm: skin, legs: fair ? dim(o.c === 'skin' ? c2 : c, 0.8) : dim(c, 0.82), w: o.big ? 1.32 : o.wide ? 1.3 : o.thin ? 0.9 : 1.08, thick: o.big ? 1.3 : o.thin ? 0.8 : 1.05, sho: 1.1 * low, hip: 0.54 * low, head: o.low ? 0.24 : 0.2, lean: fair ? 0.02 : 0.1, reach: 0.25, shoe: DARK, belt: c2, pads: o.armour ? RGB.gold : null, guard: !!o.weapon }), { hd } = t, y = t.sho - 0.08;
    if (o.beak) { k.tube([V(0, hd[1], hd[2] + 0.12), V(0, hd[1] - 0.04, hd[2] + 0.34)], [0.1, 0.05], RGB.gold, { n: 4 }); k.spike(V(0, hd[1] - 0.04, hd[2] + 0.32), V(0, hd[1] - 0.2, hd[2] + 0.38), 0.055, RGB.gold); } else if (!fair) k.tube([V(0, hd[1] - 0.07, hd[2] + 0.1), V(0, hd[1] - 0.13, hd[2] + 0.26)], [[0.12, 0.08], [0.09, 0.05]], dim(c, 0.92), { n: 6 });
    k.eyes(V(0, hd[1] + 0.045, hd[2] + t.head * 0.86), t.head * 0.42, 0.042, o.glow ? RGB[o.glow] : o.flame || !fair ? RGB.yellow : DARK, !fair); if (fair) hairOf(k, t, o.c === 'skin' ? RGB.gold : RGB.black);
    if (o.armour) crown(k, t, RGB.gold, 0.9); else horns(k, V(0, hd[1] + t.head * 0.6, hd[2] + 0.02), t.head * 0.5, o.big ? 0.4 : fair ? 0.2 : 0.3, o.c === 'bone' ? RGB.umber : c2 === RGB.coal || fair ? DARK : RGB.bone, { r: o.big ? 0.07 : 0.05, back: 0.5 });
    if (o.wings) both((s) => (o.wings === 'feather' ? plumeWing(k, s, V(s * 0.12, y, -0.12), 0.92, 0.56, o.armour ? WHITE : dim(c, 0.8), o.armour ? RGB.silver : c2, 5, 0.42) : skinWing(k, s, V(s * 0.12, y, -0.12), 0.92, o.low ? 0.5 : 0.56, o.flame ? RGB.coal : fair ? DARK : dim(mix(c, c2, 0.35), 0.85), dim(c, 0.6), 0.44)));
    if (!o.armour && !o.beak) { const T = o.sting ? [V(0, 0.5 * low, -0.12), V(0.06, 0.3, -0.42), V(0.2, 0.46, -0.72), V(0.26, 0.86, -0.7)] : [V(0, 0.5 * low, -0.12), V(0.08, 0.26, -0.4), V(0.3, 0.22, -0.62), V(0.5, 0.36, -0.62)]; k.tube(T, [0.07, 0.05, 0.035, 0.03], skin === RGB.skin ? c : c, { n: 5 }); const e = T[3]; k.spike(e, add(e, o.sting ? V(0.02, 0.24, 0.16) : V(0.14, 0.14, 0.02)), o.sting ? 0.08 : 0.075, o.sting ? DARK : c2); }
    if (o.flame) { for (let i = 0; i < 7; i++) { const a = i * 0.9; k.spike(V(0.14 * Math.sin(a), t.sho + 0.0, 0.1 * Math.cos(a) - 0.02), V(0.32 * Math.sin(a), t.sho + 0.34 + 0.08 * (i % 2), 0.26 * Math.cos(a) - 0.12), 0.1, i % 2 ? RGB.yellow : RGB.lava, { lit: true }); } }
    if (o.spikes) for (let i = 0; i < 12; i++) { const a = i * 2.4, h = 0.6 + (i % 6) * 0.1; k.spike(V(0.2 * Math.sin(a), h, 0.05 + 0.15 * Math.cos(a)), V(0.46 * Math.sin(a), h + 0.12, 0.05 + 0.4 * Math.cos(a)), 0.05, c2, { n: 3 }); }
    if (o.chains) { for (let i = 0; i < 3; i++) k.tube([V(-0.26, t.sho - 0.02 - i * 0.18, 0.12), V(0, t.sho - 0.12 - i * 0.18, 0.24), V(0.26, t.sho - 0.2 - i * 0.18, 0.12)], [0.03, 0.035, 0.03], METAL, { n: 4 }); both((s) => { const h = t.hands[s]; for (let i = 0; i < 5; i++) k.ball(V(h[0] + s * 0.05 * i, Math.max(0.18, h[1] - 0.1 * i), h[2] + 0.06 * i), 0.045, i % 2 ? c2 : METAL, { n: 5, m: 3 }); k.spike(V(h[0] + s * 0.24, 0.2, h[2] + 0.28), V(h[0] + s * 0.3, 0.32, h[2] + 0.44), 0.05, METAL, { n: 3 }); }); }
    if (o.claws) both((s) => { const e = V(s * 0.62, t.sho + 0.02, 0.3); k.tube([V(s * 0.36, t.sho - 0.02, 0.06), V(s * 0.6, t.sho + 0.02, 0.06), e], [0.13, 0.11, 0.09], c, { n: 6 }); for (const d of [-1, 1]) k.tube([e, add(e, V(d * 0.14, 0.03, 0.18)), add(e, V(d * 0.03, 0, 0.42))], [0.07, 0.075, 0.01], c2, { n: 4 }); });
    if (o.beard) for (let i = -2; i <= 2; i++) k.tube([V(i * 0.045, hd[1] - 0.14, hd[2] + 0.2), V(i * 0.08, hd[1] - 0.34, hd[2] + 0.28)], [0.035, 0.008], RGB[o.beard], { n: 3 }); if (o.weapon) weapon(k, o.weapon, t.hands[1], { glow: o.flame ? RGB.lava : null, size: o.big ? 1.1 : 1 });
  },

  elemental(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), limb = (y, r, col, lit) => both((s) => { k.tube([V(s * 0.24, y, 0.02), V(s * 0.56, y - 0.02, 0.12), V(s * 0.6, y + 0.12, 0.44)], [r, r * 0.95, r * 0.8], col, { n: 6, lit }); });
    if (o.kind === 'mephit') { const y = 0.7, heavy = o.heavy; k.tube([V(0, 0.42, -0.02), V(0, 0.6, 0), V(0, 0.86, 0.02), V(0, 0.96, 0.05)], [0.14, 0.18, heavy ? 0.27 : 0.21, 0.09], c, { n: 7 }); const hd = V(0, 1.12, 0.1); k.ball(hd, [0.24, 0.22, 0.22], c, { n: 8, m: 5 }); k.spike(V(0, 1.1, 0.28), V(0, 1.02, 0.46), 0.06, c2); k.eyes(V(0, 1.18, 0.28), 0.1, 0.045, o.glow ? RGB[o.glow] : heavy ? RGB.yellow : DARK, true); both((s) => { k.spike(V(s * 0.17, 1.16, 0.08), V(s * 0.5, 1.4, -0.04), 0.09, c); k.spike(V(s * 0.09, 1.28, 0.1), V(s * 0.13, 1.5, 0.12), 0.05, c2); skinWing(k, s, V(s * 0.1, 0.84, -0.1), 0.88, heavy ? 0.58 : 0.46, mix(c, c2, 0.65), dim(c, 0.75), 0.42); k.tube([V(s * 0.2, 0.84, 0.03), V(s * 0.38, 0.66, 0.14), V(s * 0.32, 0.72, 0.36)], [heavy ? 0.085 : 0.06, 0.055, 0.05], c, { n: 5 }); for (const d of [-0.04, 0.04]) k.spike(V(s * 0.32 + d, 0.72, 0.36), V(s * 0.32 + d * 1.6, 0.68, 0.5), 0.028, c2, { n: 3 }); k.tube([V(s * 0.11, 0.48, 0), V(s * 0.2, 0.36, 0.14), V(s * 0.17, 0.19, 0.02)], [0.09, 0.07, 0.05], c, { n: 5 }); k.block(V(s * 0.17, 0.17, 0.07), [0.07, 0.035, 0.12], dim(c, 0.7)); void y; }); k.tube([V(0, 0.46, -0.1), V(0.1, 0.24, -0.36), V(0.3, 0.3, -0.52)], [0.055, 0.04, 0.008], c, { n: 4 }); return; }
    if (o.kind === 'fire') { const S = o.small ? 0.82 : 1; if (o.small) { const t = biped(k, o, { skin: c, body: c, arm: c, legs: c, sho: 0.84, hip: 0.42, head: 0.24, shoe: c }); for (let i = 0; i < 4; i++) k.tube([V(0, 0.5 + i * 0.09, 0), V(0.0, 0.52 + i * 0.09, 0)], [[0.25, 0.2], [0.25, 0.2]], i % 2 ? c2 : c, { n: 8, lit: true }); for (let i = 0; i < 6; i++) { const a = i * 1.05; k.spike(V(0.13 * Math.sin(a), t.hd[1] + 0.12, t.hd[2] + 0.1 * Math.cos(a)), V(0.2 * Math.sin(a), t.hd[1] + 0.46 + 0.1 * (i % 2), t.hd[2] - 0.08 + 0.16 * Math.cos(a)), 0.1, i % 2 ? RGB.yellow : c2, { lit: true }); } k.eyes(V(0, t.hd[1] + 0.03, t.hd[2] + 0.21), 0.1, 0.05, RGB.yellow, true); return; }
      // Tongues in rings: dark red outside and low, yellow inside and high.
      for (const [n, r, y0, y1, out, w, col, off] of [[8, 0.36, 0.13, 0.62, 0.62, 0.2, RGB.red, 0], [7, 0.3, 0.2, 1.0, 0.4, 0.2, c, 0.4], [6, 0.2, 0.4, 1.35, 0.26, 0.18, RGB.orange, 0.2], [5, 0.1, 0.6, 1.72, 0.12, 0.16, c2, 0.7]]) for (let i = 0; i < n; i++) { const a = off + (i * 2 * Math.PI) / n; k.spike(V(r * Math.sin(a), y0, r * Math.cos(a)), V(out * Math.sin(a + 0.25), (y1 - 0.14 * (i % 2)) * S, out * Math.cos(a + 0.25)), w, col, { n: 4, lit: true }); } k.tube([V(0, 0.2, 0), V(0, 0.7, 0), V(0, 1.2, 0)], [0.34, 0.27, 0.12], c, { n: 7, lit: true }); both((s) => { k.tube([V(s * 0.22, 0.88, 0.08), V(s * 0.52, 0.92, 0.18), V(s * 0.6, 1.02, 0.36)], [0.13, 0.11, 0.08], RGB.orange, { n: 5, lit: true }); k.spike(V(s * 0.6, 1.0, 0.34), V(s * 0.64, 1.36, 0.46), 0.1, c2, { lit: true }); }); k.eyes(V(0, 1.08, 0.24), 0.09, 0.07, RGB.blood, true); return; }
    if (o.kind === 'water') { k.tube([V(0, 0.13, 0), V(0, 0.3, 0), V(-0.02, 0.62, -0.06), V(0.02, 0.95, 0), V(0, 1.24, 0.1)], [0.54, 0.4, 0.27, 0.32, 0.24], c, { n: 9 }); k.tube([V(0, 1.2, 0.04), V(0, 1.5, 0.06), V(0, 1.6, 0.28), V(0, 1.46, 0.48)], [0.27, 0.23, 0.15, 0.03], c, { n: 7 }); for (let i = 0; i < 5; i++) k.ball(V((i - 2) * 0.1, 1.6 - Math.abs(i - 2) * 0.05, 0.24 + 0.05 * (i % 2)), 0.075, WHITE, { n: 5, m: 3, lit: true }); for (let i = 0; i < 9; i++) { const a = i * 0.7; k.ball(V(0.5 * Math.sin(a), 0.17, 0.5 * Math.cos(a)), [0.09, 0.06, 0.09], i % 2 ? c2 : WHITE, { n: 5, m: 2 }); } k.tube([V(0.3, 0.42, 0.18), V(0.0, 0.66, 0.24), V(-0.28, 0.86, 0.16)], [0.03, 0.05, 0.03], c2, { n: 4, lit: true }); limb(1.0, 0.14, c); both((s) => { k.ball(V(s * 0.6, 1.14, 0.48), 0.15, c2, { n: 7, m: 4 }); }); k.eyes(V(0, 1.3, 0.3), 0.1, 0.05, WHITE); return; }
    if (o.kind === 'air') { const n = 9; for (let i = 0; i < 6; i++) { const y = 0.16 + i * 0.21, r = 0.1 + i * 0.058, x = 0.09 * Math.sin(i * 1.9), z = 0.09 * Math.cos(i * 1.9); k.tube([V(x, y, z), V(x, y + 0.1, z), V(x, y + 0.17, z)], [r, r + 0.08, r * 0.7], i % 2 ? mix(c2, WHITE, 0.25) : c, { n }); for (let j = 0; j < 2; j++) { const a = i * 1.3 + j * 3.1; k.sheet([V(x + (r + 0.03) * Math.sin(a), y + 0.12, z + (r + 0.03) * Math.cos(a)), V(x + (r + 0.04) * Math.sin(a + 0.6), y + 0.15, z + (r + 0.04) * Math.cos(a + 0.6)), V(x + (r + 0.22) * Math.sin(a + 0.9), y + 0.17, z + (r + 0.22) * Math.cos(a + 0.9))], WHITE); } } k.ball(V(0, 1.5, 0.02), [0.25, 0.24, 0.24], WHITE, { n: 8, m: 4 }); k.eyes(V(0, 1.55, 0.22), 0.1, 0.055, RGB.blue, true); limb(1.24, 0.09, c); return; }
    if (o.kind === 'genie') { k.tube([V(0.3, 0.16, -0.3), V(0.1, 0.26, -0.2), V(-0.06, 0.42, 0), V(0.0, 0.64, 0), V(0, 0.8, 0)], [0.02, 0.1, 0.18, 0.2, 0.17], mix(c, WHITE, 0.35), { n: 7 }); k.tube([V(0, 0.76, 0), V(0, 1.12, 0.03), V(0, 1.24, 0.04)], [[0.18, 0.15], [0.33, 0.21], 0.09], c, { n: 8 }); k.tube([V(0, 0.76, 0), V(0, 0.86, 0)], [0.21, 0.21], c2, { n: 8 }); const hd = V(0, 1.42, 0.08), t = { hd, head: 0.2 }; k.ball(hd, 0.2, c, { n: 8, m: 5 }); k.ball(V(0, 1.55, 0.06), [0.25, 0.16, 0.25], o.c === 'red' ? RGB.black : WHITE, { n: 8, m: 4 }); k.ball(V(0, 1.62, 0.26), 0.055, c2, { n: 5, m: 3 }); k.eyes(V(0, 1.44, 0.26), 0.085, 0.036, WHITE, true); beard(k, { ...t, head: 0.17 }, DARK); if (o.c === 'red') horns(k, V(0, 1.5, 0.14), 0.12, 0.26, RGB.bone); both((s) => { k.tube([V(s * 0.32, 1.1, 0.03), V(s * 0.52, 0.84, 0.12), V(s * 0.16, 0.92, 0.3)], [0.11, 0.09, 0.07], c, { n: 6 }); k.tube([V(s * 0.36, 0.88, 0.2), V(s * 0.28, 0.9, 0.24)], [0.095, 0.095], c2, { n: 6 }); }); return; }
    // Earth: boulders on boulders, moss on top.
    const R = (p, r, col, yaw) => k.block(p, r, col, { taper: 0.74, yaw }); R(V(0, 0.84, 0), [0.36, 0.28, 0.27], c, 0.2); R(V(0, 0.52, 0), [0.24, 0.14, 0.2], dim(c2, 0.8), 0.5); R(V(0, 1.24, 0.08), [0.2, 0.17, 0.18], c2, -0.15); both((s) => { R(V(s * 0.2, 0.28, 0.02), [0.16, 0.17, 0.18], c2, s * 0.3); R(V(s * 0.46, 1.02, 0.02), [0.19, 0.16, 0.19], c2, s * 0.5); R(V(s * 0.6, 0.68, 0.14), [0.13, 0.19, 0.14], c, s * 0.2); R(V(s * 0.6, 0.42, 0.3), [0.18, 0.15, 0.18], c2, s * 0.4); k.ball(V(s * 0.46, 1.17, 0), [0.15, 0.05, 0.14], RGB.leaf, { n: 6, m: 2 }); }); k.ball(V(0.03, 1.41, 0.05), [0.14, 0.05, 0.12], RGB.leaf, { n: 6, m: 2 }); k.eyes(V(0, 1.26, 0.25), 0.085, 0.045, RGB.lava, true); if (o.maw) { k.block(V(0, 0.86, 0.28), [0.24, 0.13, 0.03], RGB.blood); for (let i = -2; i <= 2; i++) { k.spike(V(i * 0.09, 1.0, 0.3), V(i * 0.085, 0.84, 0.36), 0.045, WHITE, { n: 3 }); k.spike(V(i * 0.09 + 0.045, 0.72, 0.31), V(i * 0.085 + 0.04, 0.87, 0.36), 0.04, WHITE, { n: 3 }); } } else k.sheet([V(-0.12, 1.02, 0.25), V(0.02, 0.9, 0.29), V(0.1, 0.72, 0.29), V(-0.03, 0.86, 0.29)], RGB.lava);
  },

  construct(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2), glow = o.glow ? RGB[o.glow] : RGB.sky;
    if (o.kind === 'mephit') return plans.elemental(k, o);
    if (o.kind === 'blade') { const s = 1.2, B = (y, z) => V(0, 0.36 + y * s, z); k.face([B(1.2, 0), V(0.1, 1.55, 0), V(0.1, 0.7, 0), V(-0.1, 0.7, 0), V(-0.1, 1.55, 0)], V(0, 1, -1), c, o.c === 'sky'); k.face([B(1.2, 0), V(0.1, 1.55, 0), V(0.1, 0.7, 0), V(-0.1, 0.7, 0), V(-0.1, 1.55, 0)], V(0, 1, 1), dim(c, 0.8), o.c === 'sky'); k.tube([V(0, 0.7, 0), V(0, 1.6, 0)], [[0.02, 0.035], [0.02, 0.03]], c2, { n: 4 }); k.block(V(0, 0.66, 0), [0.3, 0.05, 0.06], c2); k.tube([V(0, 0.36, 0), V(0, 0.64, 0)], [0.045, 0.045], RGB.umber, { n: 5 }); k.ball(V(0, 0.33, 0), 0.075, c2, { n: 6, m: 3 }); both((x) => { for (const h of [0.5, 0.8, 1.1]) k.sheet([V(x * 0.3, h, 0), V(x * 0.5, h + 0.03, -0.1), V(x * 0.3, h + 0.05, 0)], WHITE); }); return; }
    if (o.kind === 'rug') { const n = 7, p = [...Array(n + 1)].map((_, i) => { const t = i / n; return [0.36 + 0.5 * t * t * 1.6 + 0.06 * Math.sin(t * 9), -0.8 + 1.4 * t - 0.25 * t * t]; }); for (let i = 0; i < n; i++) { const [y, z] = p[i], [y2, z2] = p[i + 1]; k.sheet([V(-0.5, y, z), V(0.5, y, z), V(0.5, y2, z2), V(-0.5, y2, z2)], i % 2 ? c : dim(c, 0.88), dim(c, 0.6)); both((s) => k.sheet([V(s * 0.5, y + 0.006, z), V(s * 0.38, y + 0.02, z), V(s * 0.38, y2 + 0.02, z2), V(s * 0.5, y2 + 0.006, z2)], c2)); if (i > 0 && i < n - 1) k.sheet([V(0, y + 0.02, z), V(0.17, (y + y2) / 2 + 0.03, (z + z2) / 2), V(0, y2 + 0.02, z2), V(-0.17, (y + y2) / 2 + 0.03, (z + z2) / 2)], i % 2 ? c2 : RGB.navy); } for (const e of [0, n]) for (let i = 0; i < 7; i++) { const x = -0.45 + i * 0.15, [y, z] = p[e]; k.spike(V(x, y, z), V(x, y - 0.06, z + (e ? 0.12 : -0.12)), 0.03, c2, { n: 3 }); } return; }
    if (o.kind === 'chest') { const lid = 0.55, y = 0.13; k.block(V(0, y + 0.24, 0), [0.46, 0.24, 0.32], c, { lit: false }); both((s) => k.block(V(s * 0.34, y + 0.24, 0), [0.05, 0.25, 0.335], c2)); const hz = V(0, y + 0.48, -0.32), P = (u, v) => V(0, hz[1] + u * Math.sin(lid) + v * Math.cos(lid), hz[2] + u * Math.cos(lid) - v * Math.sin(lid)), arc = [P(0, 0), P(0, 0.12), P(0.16, 0.22), P(0.48, 0.22), P(0.64, 0.12), P(0.64, 0)]; const mid = P(0.32, 0.1); for (const [w0, w1, col, g] of [[-0.46, 0.46, c, 1], [-0.39, -0.29, c2, 1.05], [0.29, 0.39, c2, 1.05]]) { const A = arc.map((q) => add(mid, mul(sub(q, mid), g))), l = A.map((q) => V(w0, q[1], q[2])), r = A.map((q) => V(w1, q[1], q[2])), m = V((w0 + w1) / 2, mid[1], mid[2]); for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; k.face([l[i], l[j], r[j], r[i]], m, i === 5 ? RGB.blood : col); } k.face(l, m, col); k.face(r, m, col); }
      k.block(V(0, y + 0.485, 0), [0.4, 0.012, 0.27], RGB.blood); for (let i = 0; i < 6; i++) { const x = -0.38 + i * 0.152, u = P(0.6, 0); k.spike(V(x, y + 0.48, 0.28), V(x, y + 0.64, 0.31), 0.05, WHITE, { n: 3 }); k.spike(V(x + 0.05, u[1], u[2]), V(x + 0.05, u[1] - 0.16, u[2] + 0.05), 0.05, WHITE, { n: 3 }); } k.tube([V(0, y + 0.52, -0.05), V(0.03, y + 0.56, 0.3), V(0.1, y + 0.36, 0.56), V(0.14, y + 0.12, 0.72)], [[0.1, 0.04], [0.1, 0.04], [0.08, 0.035], [0.02, 0.02]], RGB.pink, { n: 5 }); const e = P(0.5, 0.24); k.eyes(e, 0.17, 0.08, RGB.yellow, true); k.eyes(add(e, V(0, 0.04, 0.06)), 0.17, 0.035, DARK); return; }
    if (o.kind === 'hand') { k.ball(V(0, 0.9, 0), [0.2, 0.22, 0.1], c, { n: 7, m: 4, lit: true }); for (let i = 0; i < 4; i++) k.tube([V(-0.15 + i * 0.1, 1.06, 0), V(-0.19 + i * 0.13, 1.28 + (i % 3 ? 0.05 : 0), 0.04), V(-0.2 + i * 0.135, 1.42 + (i % 3 ? 0.08 : 0), 0.12)], [0.06, 0.05, 0.03], c, { n: 5, lit: true }); k.tube([V(0.17, 0.86, 0), V(0.36, 0.98, 0.06), V(0.4, 1.12, 0.12)], [0.06, 0.05, 0.03], c, { n: 5, lit: true }); k.tube([V(0, 0.72, 0), V(0, 0.42, -0.04)], [0.12, 0.02], c2, { n: 6, lit: true }); return; }
    // A golem: blocks, no neck, a light in its chest.
    const st = !!o.stitched, ar = !!o.armour; both((s) => { k.block(V(s * 0.17, 0.33, 0.01), [0.13, 0.2, 0.14], dim(c2, 1.1), { taper: 0.85 }); k.block(V(s * 0.17, 0.19, 0.05), [0.15, 0.06, 0.19], c); k.block(V(s * 0.45, 0.98, 0), [0.15, 0.13, 0.17], c, { taper: 0.75 }); k.block(V(s * 0.5, 0.74, 0.04), [0.095, 0.15, 0.11], dim(c2, 1.1)); const f = V(s * 0.53, 0.52, 0.12); k.block(f, [0.13, 0.12, 0.15], c, { taper: 1.05 }); }); k.block(V(0, 0.86, 0), [0.29, 0.24, 0.2], c, { taper: 1.18 }); k.block(V(0, 0.57, 0), [0.23, 0.07, 0.17], dim(c2, 1.1)); k.block(V(0, 1.26, 0.05), [0.17, 0.16, 0.17], ar ? c : mix(c, c2, 0.15), { taper: 0.9 });
    k.block(V(0, 1.28, 0.215), [0.13, 0.035, 0.012], DARK); k.eyes(V(0, 1.28, 0.225), 0.07, 0.036, glow, true); if (st) { k.tube([V(-0.2, 1.02, 0.25), V(0.05, 0.86, 0.25), V(0.12, 0.68, 0.22)], [0.018, 0.018, 0.018], DARK, { n: 3 }); for (const [x, y] of [[-0.12, 0.98], [0, 0.9], [0.09, 0.78]]) k.block(V(x, y, 0.255), [0.012, 0.05, 0.01], DARK); both((s) => k.block(V(s * 0.2, 1.18, 0.05), [0.05, 0.03, 0.03], METAL)); k.block(V(0, 1.44, 0.03), [0.16, 0.03, 0.16], DARK); } else if (!ar) { k.ball(V(0, 0.92, 0.25), [0.1, 0.1, 0.04], glow, { n: 6, m: 3, lit: true }); both((s) => k.block(V(s * 0.45, 1.12, 0), [0.07, 0.02, 0.08], glow, { lit: true })); } else { k.tube([V(0, 1.42, 0.12), V(0, 1.62, 0), V(0, 1.4, -0.22)], [[0.03, 0.04], [0.045, 0.08], [0.02, 0.03]], RGB.crimson, { n: 4 }); k.block(V(0, 0.92, 0.25), [0.03, 0.14, 0.02], RGB.gold); k.block(V(0, 0.95, 0.25), [0.1, 0.03, 0.02], RGB.gold); }
    if (o.weapon) weapon(k, o.weapon, V(0.55, 0.52, 0.24), { size: 1.05 }); if (o.shield) shield(k, V(-0.56, 0.66, 0.26), 0.3, c2, RGB.gold);
  },

  plant(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'fungus') { k.tube([V(0, 0.13, 0), V(0, 0.4, 0), V(0, 0.98, 0)], [0.27, 0.2, 0.17], RGB.cream, { n: 8 }); k.ball(V(0, 0.95, 0), [0.58, 0.44, 0.58], c, { n: 10, m: 6, cut: 0.48 }); k.tube([V(0, 0.93, 0), V(0, 0.97, 0)], [0.56, 0.58], dim(c2, 0.85), { n: 10 }); for (const [x, z, r] of [[0.1, 0.3, 0.1], [-0.28, 0.12, 0.12], [0.3, -0.05, 0.09], [-0.08, -0.3, 0.11], [0.02, 0.02, 0.1]]) k.ball(V(x, 0.94 + 0.44 * Math.sqrt(Math.max(0, 1 - (x * x + z * z) / 0.336)), z), [r, 0.045, r], c2, { n: 6, m: 2 }); for (const [x, z, h] of [[0.4, 0.3, 0.3], [-0.42, 0.24, 0.24]]) { k.tube([V(x, 0.13, z), V(x, h, z)], [0.06, 0.05], RGB.cream, { n: 5 }); k.ball(V(x, h, z), [0.15, 0.13, 0.15], c, { n: 7, m: 4, cut: 0.45 }); } if (o.arms) for (const [x, z] of [[-1, 0.6], [1, 0.6], [0.8, -0.7], [-0.8, -0.7]]) k.tube([V(x * 0.15, 0.4, z * 0.15), V(x * 0.55, 0.5, z * 0.55), V(x * 0.72, 0.3, z * 0.72), V(x * 0.84, 0.52, z * 0.84)], [0.07, 0.06, 0.05, 0.012], c2, { n: 5 }); else k.ball(V(0, 0.6, 0.18), [0.09, 0.13, 0.05], DARK, { n: 7, m: 4 }); return; }
    if (o.kind === 'tree') { k.tube([V(0, 0.14, 0), V(0, 0.34, 0), V(0, 0.76, 0.02), V(0, 1.08, 0)], [0.32, 0.21, 0.18, 0.24], c2, { n: 7 }); for (let i = 0; i < 6; i++) { const a = i * 1.047; k.spike(V(0.16 * Math.sin(a), 0.28, 0.16 * Math.cos(a)), V(0.52 * Math.sin(a), 0.15, 0.52 * Math.cos(a)), 0.1, dim(c2, 0.85)); } both((s) => { k.tube([V(s * 0.16, 0.86, 0.04), V(s * 0.46, 0.8, 0.2), V(s * 0.6, 0.94, 0.42)], [0.1, 0.08, 0.05], c2, { n: 5 }); for (const d of [-0.1, 0, 0.1]) k.spike(V(s * 0.6, 0.94, 0.4), V(s * 0.62 + d, 1.06, 0.6), 0.035, c2, { n: 3 }); }); for (const [x, y, z, r, f] of [[0, 1.42, -0.06, 0.4, 1], [-0.34, 1.24, -0.04, 0.3, 0.85], [0.34, 1.26, -0.06, 0.3, 0.9], [0.02, 1.22, -0.36, 0.3, 0.8], [0.04, 1.3, 0.22, 0.24, 1.15]]) k.ball(V(x, y, z), [r, r * 0.85, r], dim(c, f), { n: 7, m: 4 }); k.eyes(V(0, 0.8, 0.2), 0.09, 0.05, o.face ? RGB.yellow : DARK, !!o.face); k.ball(V(0, 0.62, 0.17), [0.09, 0.06, 0.05], DARK, { n: 6, m: 3 }); if (o.face) k.tube([V(0, 0.58, 0.2), V(0, 0.36, 0.28), V(0, 0.22, 0.24)], [[0.13, 0.05], [0.1, 0.04], 0.01], RGB.leaf, { n: 5 }); return; }
    if (o.kind === 'shrub') { for (const [x, y, z, r, f] of [[0, 0.72, 0, 0.36, 1], [-0.26, 0.52, 0.14, 0.27, 0.86], [0.28, 0.54, 0.1, 0.27, 0.92], [0.02, 0.52, -0.26, 0.28, 0.8], [0.05, 0.96, -0.02, 0.22, 1.15]]) k.ball(V(x, y, z), [r, r * 0.9, r], dim(c, f), { n: 7, m: 4 }); both((s) => { k.tube([V(s * 0.1, 0.4, 0.05), V(s * 0.15, 0.17, 0.08)], [0.06, 0.05], c2, { n: 5 }); k.tube([V(s * 0.3, 0.6, 0.1), V(s * 0.62, 0.72, 0.26)], [0.05, 0.035], c2, { n: 4 }); for (const d of [-0.08, 0.02, 0.1]) k.spike(V(s * 0.6, 0.71, 0.25), V(s * 0.74, 0.8 + d, 0.36 + d), 0.03, c2, { n: 3 }); }); k.eyes(V(0, 0.76, 0.35), 0.1, 0.05, WHITE); k.eyes(V(0, 0.76, 0.39), 0.1, 0.025, DARK); for (const [x, y, z] of [[0.2, 0.86, 0.2], [-0.2, 0.7, 0.3], [0.3, 0.62, 0.3], [-0.1, 1.06, 0.1]]) k.ball(V(x, y, z), 0.05, RGB.red, { n: 5, m: 3 }); return; }
    // A mound of rot and vines with two heavy arms.
    k.ball(V(0, 0.6, 0), [0.46, 0.5, 0.4], c, { n: 9, m: 5 }); k.ball(V(0, 1.06, 0.08), [0.3, 0.28, 0.28], dim(c, 0.9), { n: 8, m: 5 }); both((s) => { k.tube([V(s * 0.34, 0.92, 0.04), V(s * 0.62, 0.66, 0.18), V(s * 0.6, 0.3, 0.34)], [0.17, 0.15, 0.16], c, { n: 6 }); k.ball(V(s * 0.2, 0.2, 0.05), [0.2, 0.12, 0.24], dim(c, 0.75), { n: 7, m: 3 }); }); for (let i = 0; i < 16; i++) { const a = i * 2.4, y = 0.3 + (i % 8) * 0.12, r = 0.46 * Math.sqrt(Math.max(0.12, 1 - ((y - 0.6) / 0.62) ** 2)); k.sheet([V(r * Math.sin(a), y + 0.1, r * 0.9 * Math.cos(a)), V(1.25 * r * Math.sin(a + 0.25), y + 0.03, 1.2 * r * Math.cos(a + 0.25)), V(1.18 * r * Math.sin(a), y - 0.16, 1.1 * r * Math.cos(a))], i % 3 ? RGB.leaf : c2); } k.tube([V(-0.24, 1.2, 0.2), V(0, 0.9, 0.42), V(0.3, 0.6, 0.36)], [0.035, 0.035, 0.03], c2, { n: 4 }); k.ball(V(0, 1.06, 0.31), [0.17, 0.09, 0.06], DARK, { n: 7, m: 3 }); k.eyes(V(0, 1.08, 0.36), 0.08, 0.04, RGB.yellow, true);
  },

  aberration(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'spire') { k.tube([V(0, 0.13, 0), V(0, 0.4, 0), V(0.03, 0.9, 0), V(0, 1.4, 0), V(0.03, 1.78, -0.03)], [0.4, 0.34, 0.28, 0.17, 0.01], c, { n: 7 }); for (const [x, y, z] of [[-0.12, 1.02, 0.2], [0.13, 1.06, 0.19], [0.0, 1.24, 0.18]]) { k.ball(V(x, y, z), 0.06, c2, { n: 6, m: 4, lit: true }); k.ball(V(x, y, z + 0.05), 0.026, DARK, { n: 4, m: 2 }); } k.ball(V(0, 0.68, 0.27), [0.2, 0.12, 0.06], RGB.blood, { n: 8, m: 3 }); for (let i = -2; i <= 2; i++) { k.spike(V(i * 0.075, 0.77, 0.3), V(i * 0.07, 0.65, 0.35), 0.035, WHITE, { n: 3 }); k.spike(V(i * 0.075, 0.58, 0.31), V(i * 0.07, 0.69, 0.35), 0.03, WHITE, { n: 3 }); } for (const [x, z, y] of [[-1, 0.5, 0.95], [1, 0.45, 0.85], [-0.8, -0.5, 1.15], [0.9, -0.35, 1.2]]) k.tube([V(x * 0.18, y, z * 0.18), V(x * 0.5, y + 0.2, z * 0.6), V(x * 0.78, y - 0.1, z * 1.1), V(x * 0.88, y - 0.42, z * 1.3)], [0.06, 0.045, 0.035, 0.03], dim(c, 0.72), { n: 4 }); return; }
    // A sack of a body, mostly mouth, on four stumps, eyes wherever they grew, a feeler at either side.
    k.ball(V(0, 0.52, 0), [0.44, 0.34, 0.42], c, { n: 9, m: 6 }); k.ball(V(0, 0.52, 0.3), [0.32, 0.2, 0.16], RGB.blood, { n: 9, m: 4 }); for (let i = 0; i < 7; i++) { const x = -0.26 + i * 0.087; k.spike(V(x, 0.68 - Math.abs(x) * 0.25, 0.4), V(x, 0.54, 0.5), 0.045, WHITE, { n: 3 }); if (i % 2) k.spike(V(x, 0.36 + Math.abs(x) * 0.2, 0.42), V(x, 0.5, 0.5), 0.04, WHITE, { n: 3 }); } for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; k.tube([V(0.26 * Math.sin(a), 0.4, 0.26 * Math.cos(a)), V(0.5 * Math.sin(a), 0.18, 0.5 * Math.cos(a))], [0.15, 0.13], dim(c, 0.8), { n: 6 }); }
    for (const [x, y, z, r] of [[-0.17, 0.82, 0.18, 0.085], [0.07, 0.86, 0.12, 0.1], [0.25, 0.74, 0.2, 0.07], [-0.04, 0.87, -0.14, 0.07], [-0.3, 0.72, -0.02, 0.06]]) { k.ball(V(x, y, z), r, WHITE, { n: 6, m: 4 }); k.ball(V(x, y + r * 0.45, z + r * 0.72), r * 0.45, DARK, { n: 4, m: 2 }); } both((s) => { k.tube([V(s * 0.3, 0.7, 0), V(s * 0.6, 1.06, 0.04), V(s * 0.82, 0.86, 0.3), V(s * 0.72, 0.56, 0.5)], [0.09, 0.075, 0.065, 0.06], c2, { n: 5 }); k.ball(V(s * 0.72, 0.54, 0.52), [0.1, 0.13, 0.06], c2, { n: 6, m: 3 }); for (const d of [-0.06, 0.06]) k.spike(V(s * 0.72 + d, 0.52, 0.56), V(s * 0.72 + d, 0.48, 0.68), 0.028, RGB.bone, { n: 3 }); });
  },

  celestial(k, o) {
    const c = colourOf(o.c), t = biped(k, o, { robe: true, body: c, arm: c, w: 1.12, sho: 1.12, hip: 0.56, head: 0.2, guard: true }); k.sheet([V(-0.09, 1.12, 0.21), V(0.09, 1.12, 0.21), V(0.13, 0.18, 0.4), V(-0.13, 0.18, 0.4)], WHITE); k.tube([V(0, 0.56, 0), V(0, 0.64, 0)], [0.28, 0.27], RGB.gold, { n: 8 }); both((s) => { k.ball(V(s * 0.3, 1.1, 0.02), [0.14, 0.1, 0.14], RGB.gold, { n: 6, m: 3 }); plumeWing(k, s, V(s * 0.12, 1.02, -0.12), 0.94, 0.62, WHITE, mix(c, WHITE, 0.55), 6, 0.5); if (o.four) plumeWing(k, s, V(s * 0.12, 0.8, -0.14), 0.8, 0.12, WHITE, RGB.gold, 4, 0.36); }); face(k, t, o, RGB.skin); hairOf(k, t, RGB.gold);
    const n = 10, y = Math.min(TOP - 0.05, t.hd[1] + 0.32); for (let i = 0; i < n; i++) { const a = (i * 2 * Math.PI) / n, b = ((i + 1) * 2 * Math.PI) / n, p = (g, r) => V(r * Math.sin(g), y, t.hd[2] - 0.02 + r * Math.cos(g)); k.sheet([p(a, 0.17), p(a, 0.25), p(b, 0.25), p(b, 0.17)], [1, 0.9, 0.45]); } weapon(k, o.weapon, t.hands[1], { glow: o.weapon === 'greatsword' ? [1, 0.93, 0.62] : null });
  },

  fey(k, o) {
    const c = colourOf(o.c), c2 = colourOf(o.c2);
    if (o.kind === 'centaur') { quadruped(k, { kind: 'horse', c: o.c, c2: 'umber', noHead: 1 }); k.tube([V(0, 0.84, 0.36), V(0, 1.06, 0.4), V(0, 1.32, 0.4), V(0, 1.4, 0.41)], [[0.18, 0.17], [0.16, 0.13], [0.23, 0.16], 0.07], c2, { n: 8 }); const hd = V(0, 1.56, 0.45), t = { hd, head: 0.18 }; k.ball(hd, 0.18, c2, { n: 8, m: 5 }); hairOf(k, t, RGB.umber); k.eyes(V(0, 1.59, 0.6), 0.075, 0.032, DARK); both((s) => { k.tube([V(s * 0.22, 1.28, 0.4), V(s * 0.38, 1.08, 0.46), V(s * 0.42, 1.12, 0.64)], [0.07, 0.06, 0.055], c2, { n: 5 }); }); k.tube([V(-0.2, 1.3, 0.52), V(0.18, 1.0, 0.5)], [0.035, 0.035], RGB.leaf, { n: 4 }); weapon(k, 'spear', V(0.42, 1.12, 0.64), { size: 0.7 }); return; }
    if (o.kind === 'wing') { const y = 0.5, t = { hd: V(0, 1.2, 0.06), head: 0.23 }; k.tube([V(0, y, -0.02), V(0, y + 0.2, 0), V(0, y + 0.44, 0.02), V(0, y + 0.52, 0.04)], [0.2, 0.11, 0.15, 0.06], c, { n: 7 }); for (let i = 0; i < 7; i++) { const a = i * 0.9; k.spike(V(0.13 * Math.sin(a), y + 0.08, 0.13 * Math.cos(a)), V(0.28 * Math.sin(a), y - 0.16, 0.28 * Math.cos(a)), 0.08, i % 2 ? c : dim(c, 1.2)); } k.ball(t.hd, 0.23, RGB.skin, { n: 8, m: 5 }); hairOf(k, t, o.c === 'leaf' ? RGB.orange : RGB.silver); k.eyes(V(0, 1.22, 0.27), 0.1, 0.045, DARK); both((s) => { k.spike(V(s * 0.18, 1.2, 0.05), V(s * 0.46, 1.36, -0.05), 0.07, RGB.skin); k.tube([V(s * 0.05, y, 0), V(s * 0.09, 0.24, -0.06)], [0.055, 0.035], RGB.skin, { n: 4 }); k.tube([V(s * 0.14, 0.92, 0.03), V(s * 0.32, 0.76, 0.14), V(s * 0.38, 0.88, 0.3)], [0.05, 0.045, 0.04], RGB.skin, { n: 4 }); const w = [V(s * 0.05, 0.9, -0.1), V(s * 0.42, 1.56, -0.22), V(s * 0.84, 1.62, -0.3), V(s * 0.88, 1.26, -0.32), V(s * 0.5, 0.98, -0.22)], v = [V(s * 0.05, 0.84, -0.1), V(s * 0.55, 0.92, -0.24), V(s * 0.72, 0.62, -0.34), V(s * 0.42, 0.42, -0.28)]; k.sheet(w, c2); k.sheet(v, dim(c2, 0.88)); k.ball(V(s * 0.66, 1.4, -0.26), [0.09, 0.09, 0.02], WHITE, { n: 6, m: 2 }); }); weapon(k, 'daggers', V(0.38, 0.88, 0.3)); return; }
    if (o.kind === 'hag') { const t = biped(k, o, { robe: true, skin: c, body: c2, arm: c2, hand: c, sho: 0.94, hip: 0.46, head: 0.22, lean: 0.24, reach: 0.9 }); face(k, t, { glow: 'yellow' }, c); k.spike(V(0, t.hd[1] - 0.02, t.hd[2] + 0.17), V(0, t.hd[1] - 0.16, t.hd[2] + 0.42), 0.055, dim(c, 1.15)); k.tube([V(0, t.hd[1] + 0.17, t.hd[2] + 0.04), V(0, t.hd[1] + 0.12, t.hd[2] - 0.2), V(0, 0.86, -0.08), V(0, 0.46, -0.24)], [[0.17, 0.06], [0.23, 0.09], [0.24, 0.08], [0.12, 0.02]], RGB.ash, { n: 7 }); both((s) => { k.sheet([V(s * 0.16, t.hd[1] + 0.12, t.hd[2]), V(s * 0.24, t.hd[1] - 0.1, t.hd[2] + 0.02), V(s * 0.2, t.hd[1] - 0.4, t.hd[2] + 0.1)], RGB.ash); for (const d of [-0.05, 0, 0.05]) k.spike(add(t.hands[s], V(d, 0, 0.03)), add(t.hands[s], V(d * 2, -0.03, 0.2)), 0.024, RGB.bone, { n: 3 }); if (o.c === 'violet') k.spike(V(s * 0.12, t.hd[1] + 0.16, t.hd[2]), V(s * 0.24, t.hd[1] + 0.42, t.hd[2] - 0.06), 0.055, DARK); }); return; }
    if (o.kind === 'harpy') { const t = biped(k, o, { skin: c2, body: c, legs: c2, w: 0.95, head: 0.21, sho: 1.02, shoe: RGB.gold, hand: c2 }); face(k, t, { glow: 'red' }, c2); hairOf(k, t, DARK); for (let i = -2; i <= 2; i++) k.spike(V(i * 0.06, t.hd[1] + 0.14, t.hd[2] - 0.08), V(i * 0.16, t.hd[1] + 0.34 - Math.abs(i) * 0.05, t.hd[2] - 0.26), 0.05, c); both((s) => { plumeWing(k, s, V(s * 0.2, 0.96, -0.04), 0.94, 0.5, c, dim(c, 1.5), 6, 0.55); for (const d of [-0.07, 0, 0.07]) k.spike(V(s * 0.15 + d * 0.5, 0.17, 0.16), V(s * 0.15 + d, 0.15, 0.34), 0.035, DARK, { n: 3 }); }); return; }
    if (o.kind === 'goat') { const t = biped(k, o, { skin: RGB.skin, body: RGB.skin, arm: RGB.skin, legs: c2, w: 1.02, thick: 1.05, shoe: DARK, belt: c2 }); hairOf(k, t, c2); face(k, t, {}, RGB.skin); beard(k, { ...t, head: 0.16 }, c2); both((s) => { k.ball(V(s * 0.13, 0.42, 0.02), [0.12, 0.17, 0.13], c2, { n: 6, m: 4 }); const h = V(s * 0.1, t.hd[1] + 0.18, t.hd[2] + 0.04); k.tube([h, add(h, V(s * 0.1, 0.18, -0.08)), add(h, V(s * 0.24, 0.1, -0.24)), add(h, V(s * 0.26, -0.08, -0.16))], [0.055, 0.05, 0.035, 0.008], RGB.bone, { n: 5 }); k.spike(V(s * 0.2, t.hd[1] + 0.02, t.hd[2]), V(s * 0.38, t.hd[1] + 0.04, t.hd[2] - 0.08), 0.05, RGB.skin); }); for (let i = 0; i < 4; i++) k.tube([V(-0.06 + i * 0.05, 0.98, 0.36), V(-0.06 + i * 0.05, 0.78 + i * 0.035, 0.4)], [0.026, 0.026], RGB.gold, { n: 4 }); return; }
    // A person of leaf and bark.
    const t = biped(k, o, { robe: true, skin: mix(RGB.skin, c, 0.35), body: c, arm: mix(RGB.skin, c, 0.35), w: 0.92, sho: 1.02, head: 0.21, guard: true }); face(k, t, { glow: 'leaf' }, RGB.skin); for (let i = 0; i < 12; i++) { const a = i * 0.524; k.sheet([V(0.24 * Math.sin(a), 0.52, 0.22 * Math.cos(a)), V(0.24 * Math.sin(a + 0.5), 0.52, 0.22 * Math.cos(a + 0.5)), V(0.44 * Math.sin(a + 0.25), i % 2 ? 0.18 : 0.28, 0.42 * Math.cos(a + 0.25))], i % 2 ? RGB.green : dim(c, 1.12)); } for (let i = 0; i < 11; i++) { const a = 0.9 + i * 0.45, y = t.hd[1] + (i % 2 ? 0.16 : 0.03); k.ball(V(0.2 * Math.sin(a), y, t.hd[2] - 0.03 + 0.18 * Math.cos(a)), [0.11, 0.1, 0.11], i % 3 ? RGB.green : c, { n: 5, m: 3 }); } both((s) => { const h = V(s * 0.1, t.hd[1] + 0.18, t.hd[2]); k.tube([h, add(h, V(s * 0.14, 0.2, -0.04))], [0.035, 0.028], c2, { n: 4 }); for (const x of [0.02, 0.24]) k.spike(add(h, V(s * 0.13, 0.18, -0.04)), add(h, V(s * x, 0.36, 0)), 0.026, c2, { n: 3 }); }); k.ball(V(-0.16, t.hd[1] + 0.12, t.hd[2] + 0.15), 0.06, RGB.pink, { n: 6, m: 3 }); weapon(k, 'staff', t.hands[1], { glow: RGB.pink });
  },
});
// The thin stand of a thing that flies, so its disc and its height read together.
function post(k, r, y) { k.tube([V(0, 0.12, -0.02), V(0, y, -0.02)], [r * 0.3, r * 0.22], [0.75, 0.8, 0.85], { n: 4 }); }
// Water round a thing that swims.
function wave(k, y) { void y; for (let i = 0; i < 9; i++) { const a = i * 0.7; k.ball(V(0.44 * Math.sin(a), 0.15, 0.44 * Math.cos(a)), [0.13, 0.05, 0.13], i % 2 ? RGB.water : RGB.sky, { n: 5, m: 2 }); } k.tube([V(0, 0.14, 0), V(0, 0.4, 0)], [0.16, 0.05], RGB.sky, { n: 6 }); }
function pincers(k, c, x, y) { both((s) => { const e = V(s * (x + 0.12), y + 0.12, 0.44); k.tube([V(s * x * 0.7, y + 0.02, 0.14), V(s * (x + 0.2), y + 0.1, 0.22), e], [0.065, 0.06, 0.06], c, { n: 5 }); k.ball(add(e, V(0, 0.02, 0.07)), [0.13, 0.1, 0.13], c, { n: 7, m: 4 }); for (const d of [-1, 1]) k.spike(add(e, V(d * 0.08, 0.02, 0.14)), add(e, V(-s * 0.02 + d * 0.03, 0.03, 0.4)), 0.062, dim(c, d < 0 ? 0.8 : 1.15)); }); }

// ---------- the figure ----------
// How a figure lies when it is down (three-build.js `lay`): null is on its back, as a pawn; four legs go over on their side; wings, many legs and what has no legs sink where they are.
const SIDE = { roll: 1, sink: 0 }, SLUMP = { roll: 0.3, sink: 0.42 }, FLAT = { roll: 0, sink: 0.62 };
const FALLS = { dragon: SLUMP, winged: SLUMP, beast: SIDE, fish: SIDE, plant: SIDE, crawler: FLAT, ooze: FLAT, swarm: FLAT, serpent: FLAT, elemental: FLAT, spirit: FLAT };
export const fallOf = (spec) => FALLS[spec?.plan] ?? null;
// How wide a figure is to a tap (#2116), girth 1: the radius of the upright cylinder a ray or a finger finds it in. Its height is the figure's own top (`makeFigure`).
// Wide where wings, legs or arms reach out (a tap on a dragon's wing is a tap on the dragon), a pawn's 0.5 where it stands as a person does.
export const PICK = { dragon: 0.85, winged: 0.85, beast: 0.6, biped: 0.6, serpent: 0.62, crawler: 0.75, fish: 0.7, swarm: 0.7, ooze: 0.65, undead: 0.5, spirit: 0.55, humanoid: 0.5, giant: 0.6, fiend: 0.7, elemental: 0.6, construct: 0.55, plant: 0.6, aberration: 0.7, celestial: 0.8, fey: 0.6 };
// Where a rider sits on it (#2116), before the fit and girth 1: a four-legged one's back, a dragon's between its wings, a flyer's over its body; anything else, its shoulders.
export function seatOf(spec, top) {
  const k = spec?.kind;
  if (spec?.plan === 'beast') return k === 'frog' ? 0.7 : k === 'turtle' ? 0.8 : (QUAD[k] ?? QUAD.wolf).h + 0.02;
  if (spec?.plan === 'winged') return k === 'steed' ? QUAD.horse.h + 0.02 : k === 'strider' ? 1.07 : ['griffon', 'chimera', 'manticore'].includes(k) ? QUAD.cat.h + 0.04 : 1.0;
  if (spec?.plan === 'fey' && k === 'centaur') return QUAD.horse.h + 0.02;
  return { dragon: 0.86, crawler: 0.76, fish: 0.86 }[spec?.plan] ?? 0.7 * top;
}
// Is there a shape for this spec here?
export const drawn = (spec) => !!spec && Object.hasOwn(plans, spec.plan);
// What decides the geometry, for a renderer that shares one between creatures that look alike.
export const figureKey = (spec, e, G = HEX) => `${Object.values(spec).join('/')}|${Object.keys(spec).join('')}|${e.side}|${e.size}|${G.kind}|${e.dead ? 1 : 0}`;

// The figure of a creature: the theme's disc in its side's colour, and its shape on it. A dead one is grey, as a dead pawn is.
export function makeFigure(spec, e, th, G = HEX, hue) {       // `hue` (#2450): a hero's own colour, for its disc alone; the shape on it is as it was
  const b = new Builder(G), g = girth(e, G), side = [...(hue ? [1, 3, 5].map((i) => parseInt(hue.slice(i, i + 2), 16) / 255) : th.sides[e.side] || th.sides.foe), 1];
  b.lathe(0, 0, 0, th.pawn.profile.slice(0, 3), th.pawn.sides, th.pawn.sides === 4 ? Math.PI / 4 : 0, () => side);
  b.lathe(0, 0, th.pawn.profile[2][1], [[th.pawn.profile[2][0], 0], [0, 0.005]], th.pawn.sides, th.pawn.sides === 4 ? Math.PI / 4 : 0, () => side.map((v, i) => (i < 3 ? v * 0.6 : v)));       // the pawn's trunk covers this: a shape does not
  const from = b.d.length;
  plans[spec.plan](new Clay(b), spec);
  // #2446: a horse's neck and head reach further forward than its hindquarters back, so its nose lay in the next space. It stands on the middle of its length instead: nothing is made smaller.
  if (spec.plan === 'beast' && spec.kind === 'horse') {
    let lo = Infinity, hi = -Infinity; for (let i = from; i < b.d.length; i += 10) { lo = Math.min(lo, b.d[i + 2]); hi = Math.max(hi, b.d[i + 2]); }
    for (let i = from; i < b.d.length; i += 10) b.d[i + 2] -= (lo + hi) / 2;
  }
  // A sword's tip or a wing's that would pass the footprint draws the whole shape in a little, about the top of the disc.
  let r = 0, h = 0; for (let i = from; i < b.d.length; i += 10) { r = Math.max(r, Math.abs(b.d[i]), Math.abs(b.d[i + 2])); h = Math.max(h, b.d[i + 1]); }
  const fit = Math.min(1, REACH / r, (TOP - 0.13) / (h - 0.13));
  for (let i = from; i < b.d.length; i += 10) { b.d[i] *= fit; b.d[i + 1] = Math.max(0.02, 0.13 + (b.d[i + 1] - 0.13) * fit); b.d[i + 2] *= fit; }
  // What a tap finds it by and where a rider sits on it, in drawing units (the girth applied).
  const up = (y) => Math.max(0.02, 0.13 + (y - 0.13) * fit) * g;
  b.pick = { r: (PICK[spec.plan] ?? 0.5) * g, h: Math.max(0.6 * g, up(h)) }; b.seat = up(Math.min(h, seatOf(spec, h)));
  for (let i = 0; i < b.d.length; i += 10) {
    b.d[i] *= g; b.d[i + 1] *= g; b.d[i + 2] *= g;
    if (e.dead && i >= from) { const v = 0.3 * b.d[i + 6] + 0.59 * b.d[i + 7] + 0.11 * b.d[i + 8], q = 0.24 + 0.32 * v; b.d[i + 6] = q; b.d[i + 7] = q; b.d[i + 8] = q; }
  }
  return b;
}
