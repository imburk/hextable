// #1765: a creature that must be tapped (a target lit for an attack, a spell or an action) may sit off the visible map: beyond the screen's edge, under the hint bar,
// or under the drawer or the token's strip. A phone cannot always pan to it without leaving the aim, so the hint bar offers "Next target": it brings the next lit
// creature that is out of view to the middle of the map and the aim stays as it was. The pure parts are here (tested in Node); app.js lends the page's measures.

// The part of the page the map shows. `covers` are the page's own boxes over the map ({ top, bottom, left, right } in page pixels, `edge` to say which edge it hangs from when
// its shape does not): a box across most of the width is a band at the top or the bottom (by which half it is in), a box down most of the height is a side panel; a small one
// (a camera button) leaves the map as it is, unless the box says `solid` (#1799): then a creature drawn under it cannot be tapped, and the box is a hole in the map, exactly its own size (the hint bar and the
// action row on a desk are narrower than the screen, so neither is a band, yet each hides what is under it).
export function visibleRect({ vw, vh, covers = [], margin = 6 }) {
  const r = { left: margin, top: margin, right: vw - margin, bottom: vh - margin };
  for (const c of covers) {
    if (!c || !(c.right > c.left) || !(c.bottom > c.top)) continue;
    const w = c.right - c.left, h = c.bottom - c.top;
    const edge = c.edge ?? (w >= vw * 0.6 ? ((c.top + c.bottom) / 2 < vh / 2 ? 'top' : 'bottom') : h >= vh * 0.6 ? ((c.left + c.right) / 2 < vw / 2 ? 'left' : 'right') : null);
    if (!edge && c.solid) { (r.holes ??= []).push({ left: c.left, top: c.top, right: c.right, bottom: c.bottom }); continue; }
    if (edge === 'top') r.top = Math.max(r.top, c.bottom + margin);
    else if (edge === 'bottom') r.bottom = Math.min(r.bottom, c.top - margin);
    else if (edge === 'left') r.left = Math.max(r.left, c.right + margin);
    else if (edge === 'right') r.right = Math.min(r.right, c.left - margin);
  }
  return r;
}
const pointIn = (p, rect) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom
  && !(rect.holes ?? []).some((h) => p.x >= h.left && p.x <= h.right && p.y >= h.top && p.y <= h.bottom);

// #1823: a creature is drawn as a body, not a point: `{ x, y, head: { x, y }, r }` is where its foot is, where its head is and how wide a finger must be to take it (the renderer's `bodyOf`).
// Its box is the segment from foot to head, `r` wide each side (the body is as tall as it is drawn: the foot and the head are its ends).
export function bodyBox(b) {
  const h = b.head ?? b, r = b.r ?? 0;
  return { left: Math.min(b.x, h.x) - r, right: Math.max(b.x, h.x) + r, top: Math.min(b.y, h.y), bottom: Math.max(b.y, h.y) };
}
// A body that a finger can tap now: its box is whole inside the map (a token cut by the edge, the hint bar or the strip is off the map, even where part of it shows), and a point of it,
// foot to head, is free of the boxes laid over the map (a body wholly under one cannot take a tap). A body larger than the map in a direction cannot be whole in it: only its points count there.
export function bodyInView(b, rect) {
  if (!b || ![b.x, b.y, b.head?.x ?? b.x, b.head?.y ?? b.y].every(Number.isFinite)) return false;
  const box = bodyBox(b), wide = box.right - box.left > rect.right - rect.left, tall = box.bottom - box.top > rect.bottom - rect.top, h = b.head ?? b;
  if ((!wide && (box.left < rect.left || box.right > rect.right)) || (!tall && (box.top < rect.top || box.bottom > rect.bottom))) return false;
  return [0, 0.25, 0.5, 0.75, 1].some((t) => pointIn({ x: b.x + (h.x - b.x) * t, y: b.y + (h.y - b.y) * t }, rect));
}
// A point (a creature with no drawn body to measure: a renderer that gives none) is in view where it is on the map and free of the boxes over it; a body, where it can be tapped.
export const inView = (p, rect) => (p?.head ? bodyInView(p, rect) : pointIn(p, rect));

// Which of the lit creatures cannot be tapped now. `points` maps an id to where it is drawn ({ x, y }, or null: no figure, behind the eye). Order is the order of `ids`.
export const outOfView = (ids, points, rect) => ids.filter((id) => !inView(points[id], rect));

// The one to bring next: the first of `off` after `last` in the cycle of `ids` (a stable order, so the control does not bounce between two while the picture moves),
// or the first of `off` when `last` is not among them. Null when none is out of view.
export function nextOffscreen(ids, off, last) {
  if (!off.length) return null;
  const at = ids.indexOf(last), n = ids.length;
  for (let k = 1; k <= n; k++) { const id = ids[((at < 0 ? -1 : at) + k) % n]; if (off.includes(id)) return id; }
  return off[0];
}

// #2084 (#2029 item 10, the 20 Dec rehearsal): Next target brought a foe to the middle and chose no one ("No target yet" stayed). Where the armed aim is a spell at one creature, whose tap only chooses
// (another tap swaps it, and the die casts), the creature it brings is chosen: 'take'. Anywhere else (an attack or an action, whose tap sends at once; a spell at several, where the player counts the
// choices) it is only brought, as before: null. `aim`: { kind, most, picked } (`most` as the die's `waitFor` has it, `picked` the ids chosen). Nothing is sent from here.
export function nextTake(aim, id) {
  if (aim?.kind !== 'spell' || aim.most !== 1 || (aim.picked ?? []).includes(id)) return null;
  return 'take';
}

// What the button says: how many are out of view.
export const nextWords = (n) => `Next target (${n} off the map)`;

// The control. `lit()` gives the ids that wait for a tap now (or [] when the mode awaits no creature); `screenOf(id)` where one is drawn (a point, or a body: `bodyInView`); `covers()` the page's boxes; `drawn()` whether there is a camera to ask (#2108);
// `focus(id, rect)` brings it to the middle of the visible part of the map (`rect`, from `visibleRect`); `took(id)` then chooses it where a tap would only choose it (#2084, `nextTake`). `sync()` is called when what is lit changes and on a timer while something is lit (the camera moves without a refresh).
export function initNextTarget({ button, lit, screenOf, covers, size, focus, drawn = () => false, took = null, setTimer = setInterval, clearTimer = clearInterval, every = 400 }) {
  let last = null, timer = null, shown = [];
  const measure = () => {
    const ids = lit(), { vw, vh } = size(), rect = visibleRect({ vw, vh, covers: covers() }), points = {};
    for (const id of ids) points[id] = screenOf(id);
    // #2108: with no camera yet (or a renderer that draws nothing) where they are is not known, so nothing is said. With one, no point means behind the eye: every one is off the screen.
    if (ids.length && ids.every((id) => !points[id]) && !drawn()) return { ids, off: [] };
    return { ids, off: outOfView(ids, points, rect) };
  };
  function sync() {
    const { ids, off } = measure();
    if (!ids.length) { if (timer) { clearTimer(timer); timer = null; } last = null; } else if (!timer) timer = setTimer(sync, every);
    shown = off;
    const words = off.length ? nextWords(off.length) : '';
    button.hidden = !off.length;
    if (button.textContent !== words) button.textContent = words;
    if (off.length) button.setAttribute('aria-label', `${words}: bring the next one to the middle of the map`);
    return off;
  }
  button.onclick = () => {
    const { ids, off } = measure(), id = nextOffscreen(ids, off, last);
    if (!id) { sync(); return; }
    const { vw, vh } = size();
    last = id; focus(id, visibleRect({ vw, vh, covers: covers() })); took?.(id); setTimeout(sync, 0);      // #1823: it is brought to the middle of the part of the map that shows, clear of the bars
  };
  return { sync, off: () => shown.slice() };
}

// #2249: the creatures the DM's look at a fight's start takes in: the one up first (the renderer's `frame` always keeps the first), then the others of the order that stand on the map, the nearest to it first, so that
// where they do not all fit it is the farthest that are let go (`fitCamera`). The dead and the still hidden are no part of the look. `dist(a, b)` is the grid's, between two places.
export function fightLookIds(S, upId, dist) {
  const up = S.entities[upId];
  return [upId, ...S.encounter.order.map((o) => S.entities[o.id]).filter((x) => x && x.id !== upId && x.pos && !x.dead && !x.hidden && !x.melded)
    .sort((a, b) => dist(up.pos, a.pos) - dist(up.pos, b.pos)).map((x) => x.id)];
}

// ---------- #1823: framing the hero with the foes nearest it ----------
// How near and how far the camera may stand from what it looks at: the renderer's zoom stops, the most a player may pull back being the most this pulls back.
export const ZOOM = { min: 7, max: 48 };
// How far the camera stands for the ordinary look at one hero: on a screen held upright, and on any other (the renderer starts there). #2198: a turn's framing comes in no nearer than this.
export const USUAL = { upright: 30, wide: 22 };
// #2198: what a player's own pinch, wheel, key or button has made of the zoom in the fight that is on: `was` as this gave it, `fight` the fight's id (none: out of a fight, nothing is kept), `f` the factor of the camera's distance.
// A twist of two fingers moves the zoom a hair: under a twelfth, all told, is none (`ownZoom`). A turn's framing does not come in over a zoom of the player's own.
export const zoomedBy = (was, fight, f) => (fight === undefined ? was : { fight, by: (was?.fight === fight ? was.by : 0) + Math.log(f) });
export const ownZoom = (z, fight) => fight !== undefined && z?.fight === fight && Math.abs(z.by) > 0.08;
// #2198: the room kept inside the clear part of the map when the camera comes in: the name and the health bar over a head, and a finger's margin at the sides.
const HEADROOM = { top: 28, side: 10, bottom: 6 };

// The camera that shows a hero and the foes near it, all of them whole in the clear part of the map (`rect`, from `visibleRect`), or null where today's look (the camera on the hero, as it is) already does or nothing can.
// Pure: the page lends `project(cam, x, y, z)` (where a point of the board is drawn by a camera `{ x, y, z, dist }`, null behind the eye), `cam` (the look-at point and distance to begin from: the hero's place, and how far back the
// camera is) and `bodies`, the hero first and then the foes nearest to it first: `{ x, y, z, up, pad }`, the foot in drawing units, `up` the height of the head over it and `pad` how wide a finger is to it (pixels).
// The middle slides towards the group, then the camera pulls back (never in, unless `near` says so: a player who has zoomed out stays out) until all are whole in `rect`, as far as `ZOOM.max`; where they do not fit even there, the farthest foe is let go and
// it is tried again, the hero always kept. `centre` (Next target) is for one body that has to be brought to the middle of `rect` with the zoom left as it is: `zoom: false`, and it is moved even if it is in view.
// `near` (#2198: a turn's start on a phone) is the nearest the camera may come by itself: a camera farther off comes IN as far as every body it keeps stays whole in `rect` with room for its name, and no nearer than `near`. It does
// not where the farthest had to be let go (the foes are spread: that look stands), nor where the camera stands at `near` or closer already.
// Returns `{ cam, kept }`: the camera to go to, and how many bodies (hero included) it shows.
export function fitCamera({ project, cam, bodies, rect, zoom = true, centre = false, maxDist = ZOOM.max, minKept = centre ? 1 : 2, near = null }) {
  const screen = (c, b) => { const f = project(c, b.x, b.y, b.z), h = project(c, b.x, b.y + b.up, b.z); return f && h ? { x: f.x, y: f.y, head: h, r: b.pad } : null; };
  const boxOf = (c, bs) => {
    let o = null;
    for (const b of bs) { const sb = screen(c, b); if (!sb) return null; const x = bodyBox(sb); o = o ? { left: Math.min(o.left, x.left), right: Math.max(o.right, x.right), top: Math.min(o.top, x.top), bottom: Math.max(o.bottom, x.bottom) } : x; }
    return o;
  };
  const whole = (c, bs, area = rect) => bs.every((b) => { const sb = screen(c, b); return !!sb && bodyInView(sb, area); });
  const mid = (b) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
  // The camera slid on the board so that the middle of what it shows comes to the middle of `rect`: a few Newton steps on the screen's own answer (the picture is not flat: the lens bends it).
  const slide = (c, bs, area = rect) => {
    const want = { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 };
    for (let i = 0; i < 4; i++) {
      const b0 = boxOf(c, bs); if (!b0) return null;
      const at = mid(b0), ex = want.x - at.x, ey = want.y - at.y;
      if (Math.hypot(ex, ey) < 0.75) break;
      const bx = boxOf({ ...c, x: c.x + 1 }, bs), bz = boxOf({ ...c, z: c.z + 1 }, bs); if (!bx || !bz) return null;
      const a = mid(bx), z = mid(bz), j11 = a.x - at.x, j21 = a.y - at.y, j12 = z.x - at.x, j22 = z.y - at.y, det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-6) return c;
      const dx = (ex * j22 - j12 * ey) / det, dz = (j11 * ey - j21 * ex) / det, k = Math.min(1, 30 / (Math.hypot(dx, dz) || 1));
      c = { ...c, x: c.x + dx * k, z: c.z + dz * k };
    }
    return c;
  };
  // Today's look: slid, and pulled back as far as it must.
  const out = () => {
    if (!centre && whole(cam, bodies)) return null;
    for (let n = bodies.length; n >= minKept; n--) {
      const bs = bodies.slice(0, n);
      let c = slide({ ...cam }, bs);
      for (let i = 0; c && i < 8; i++) {
        if (whole(c, bs)) return { cam: c, kept: n };
        const b = boxOf(c, bs);
        if (!zoom || !b || c.dist >= maxDist) break;
        const f = Math.max((b.right - b.left) / (rect.right - rect.left), (b.bottom - b.top) / (rect.bottom - rect.top), 1) * 1.04;
        c = slide({ ...c, dist: Math.min(maxDist, c.dist * f) }, bs);
      }
    }
    return null;
  };
  if (!bodies.length || !rect) return null;
  const got = out();
  if (near === null || bodies.length < minKept || !(cam.dist > near) || (got && got.kept < bodies.length) || (!got && !whole(cam, bodies))) return got;
  // #2198: come in. The nearest distance from `near` to the one above at which every body, slid to the middle, is whole with its headroom (the nearer, the bigger: so it is found by halving).
  const room = { left: rect.left + HEADROOM.side, right: rect.right - HEADROOM.side, top: rect.top + HEADROOM.top, bottom: rect.bottom - HEADROOM.bottom, holes: rect.holes };
  const at = (dist) => { const c = slide({ ...(got?.cam ?? cam), dist }, bodies, room); return c && whole(c, bodies, room) ? c : null; };
  const far = got?.cam.dist ?? cam.dist;
  let lo = near, hi = far, best = at(near);
  for (let i = 0; !best && i < 8; i++) { const d = (lo + hi) / 2, c = at(d); if (c) { hi = d; if (hi - lo < 1) best = c; } else lo = d; }
  best ??= hi < far ? at(hi) : null;
  return best && best.dist < far - 0.5 ? { cam: best, kept: bodies.length } : got;
}
