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
export const inView = (p, rect) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom
  && !(rect.holes ?? []).some((h) => p.x >= h.left && p.x <= h.right && p.y >= h.top && p.y <= h.bottom);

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

// What the button says: how many are out of view.
export const nextWords = (n) => `Next target (${n} off the map)`;

// The control. `lit()` gives the ids that wait for a tap now (or [] when the mode awaits no creature); `screenOf(id)` where one is drawn; `covers()` the page's boxes;
// `focus(id)` brings it to the middle. `sync()` is called when what is lit changes and on a timer while something is lit (the camera moves without a refresh).
export function initNextTarget({ button, lit, screenOf, covers, size, focus, setTimer = setInterval, clearTimer = clearInterval, every = 400 }) {
  let last = null, timer = null, shown = [];
  const measure = () => {
    const ids = lit(), { vw, vh } = size(), rect = visibleRect({ vw, vh, covers: covers() }), points = {};
    for (const id of ids) points[id] = screenOf(id);
    if (ids.length && ids.every((id) => !points[id])) return { ids, off: [] };       // no camera yet (or a renderer that draws nothing): where they are is not known, so nothing is said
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
    last = id; focus(id); setTimeout(sync, 0);
  };
  return { sync, off: () => shown.slice() };
}
