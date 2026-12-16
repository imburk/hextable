// Size of text and panels, and the edge margin (#1848; hextable-ops reports/controller-review-2026-12-16.md, stage 2). Two choices kept on this
// device, never sent to the table: Normal, Large (1.25) or TV (1.5), which scale the panels, the menu, the hint bar, the labels, the dice tray, the
// cards and the dialogs by one CSS rule (`zoom` on their roots, style.css; never the map's own drawing); and a margin (None, Small 2.5 %, Large 5 %)
// that everything placed at an edge keeps from it, for a TV that cuts the picture off (the safe-area variables of style.css).
//
// What `zoom` does to what the page measures (measured in Chrome 158 with the page's own roots; Firefox and Safari are not installed where this was
// built, so the choice below is a probe, not a belief): `getBoundingClientRect`, `clientX` and `clientY` answer in page pixels (the pixels of the
// screen: a 100 px box at zoom 1.5 is 150 wide); `offsetWidth`, `offsetHeight`, `offsetLeft`, `clientWidth` and a ResizeObserver answer in the
// element's own pixels (100); `innerWidth` and `innerHeight` are page pixels; a length in the element's own style (`top: 10px`, `translate(10px)`
// in its own `transform`) is multiplied by its zoom, and so are `vh` and `vw` there. Older engines answered rectangles in the element's own pixels:
// `pageRect` asks the page which it is (a probe, once) and corrects for it, so the callers below read page pixels either way.
//
// The pure parts (the choice, the sizes, the margins) are tested in Node (test/uiscale.test.js); `initUiScale` is the page's part.

export const SIZES = [{ id: 'normal', name: 'Normal', k: 1 }, { id: 'large', name: 'Large (1.25)', k: 1.25 }, { id: 'tv', name: 'TV (1.5)', k: 1.5 }];
export const MARGINS = [{ id: 'none', name: 'None', frac: 0 }, { id: 'small', name: 'Small (2.5 %)', frac: 0.025 }, { id: 'large', name: 'Large (5 %)', frac: 0.05 }];
// Below this width (page pixels) a size that leaves a panel under 400 px of room is not offered: only Normal and Large.
export const NARROW = 600;
const KEY = { size: 'hextable.uiSize', margin: 'hextable.uiMargin' };

// The sizes this screen offers: all of them from 600 px wide, Normal and Large below.
export const sizesFor = (width) => SIZES.filter((s) => s.id !== 'tv' || !(width < NARROW));
// The size in force: the stored one if this screen offers it; a stored TV size on a narrow screen is Large for as long as the screen is narrow (the choice stays).
export function sizeId(saved, width) {
  const s = SIZES.find((x) => x.id === saved) ?? SIZES[0];
  return sizesFor(width).some((x) => x.id === s.id) ? s.id : 'large';
}
export const marginId = (saved) => (MARGINS.some((m) => m.id === saved) ? saved : 'none');
export const scaleOf = (id) => (SIZES.find((s) => s.id === id) ?? SIZES[0]).k;
// The margin in page pixels on each side: its share of the width at the left and right and of the height at the top and bottom, whole pixels.
export function edgePx(margin, width, height) {
  const f = (MARGINS.find((m) => m.id === margin) ?? MARGINS[0]).frac;
  return { t: Math.round(f * height), r: Math.round(f * width), b: Math.round(f * height), l: Math.round(f * width) };
}
// The zoom in force, as the page's body says it (no data-ui: 1). Read where a measure must be turned into a root's own pixels, and back.
export const currentK = (doc = globalThis.document) => scaleOf(doc?.body?.dataset?.ui ?? 'normal');
// The margin now, in page pixels { t, r, b, l }, as the page says it (`--edge-*` are over the zoom): what a script that places a box in page pixels keeps clear of. Zero at Normal with no margin.
export function edgeNow(doc = globalThis.document) {
  const out = { t: 0, r: 0, b: 0, l: 0 };
  try { const cs = doc.defaultView.getComputedStyle(doc.documentElement), k = currentK(doc); for (const s of Object.keys(out)) out[s] = Math.max(0, Math.round((parseFloat(cs.getPropertyValue(`--edge-${s}`)) || 0) * k)); } catch { /* none */ }
  return out;
}
// A length measured in page pixels, for a rule that sits inside a zoomed root (CSS multiplies it by the zoom again), in tenths of a pixel.
export const inRoot = (px, k) => Math.round((px / (k || 1)) * 10) / 10;
// Whether a rectangle read from `getBoundingClientRect` is in page pixels, from the probe's two answers (a 10 px box at zoom 2 reads 20 or 10).
export const rectsArePage = (probeWidth) => !(probeWidth > 0 && probeWidth < 15);
// A rectangle { left, top, right, bottom, width, height } in page pixels from one read in the element's own pixels, given its whole zoom.
export function scaleRect(r, z) {
  const f = (v) => v * z;
  return { left: f(r.left), top: f(r.top), right: f(r.right), bottom: f(r.bottom), width: f(r.width), height: f(r.height) };
}

let std = null;
function standard() {
  if (std !== null) return std;
  try {
    if (!globalThis.CSS?.supports?.('zoom', '2') || !document.body) return true;
    const p = document.createElement('div');
    p.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;zoom:2;visibility:hidden;pointer-events:none';
    document.body.append(p); const w = p.getBoundingClientRect().width; p.remove();
    std = rectsArePage(w);
  } catch { return true; }
  return std;
}
// An element's whole zoom: its own and every parent's (only asked of an engine that answers rectangles in own pixels).
function wholeZoom(el) { let z = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const v = parseFloat(getComputedStyle(n).zoom); if (v > 0) z *= v; } return z; }
// An element's rectangle in page pixels, whatever zoom it or its parents have. Use this, not getBoundingClientRect, for what is compared with `innerWidth`,
// `clientX` or another page measure.
export function pageRect(el) {
  const r = el.getBoundingClientRect();
  if (standard()) return r;
  const z = wholeZoom(el);
  return z === 1 ? r : scaleRect(r, z);
}

// The page's part. prefs: { get, set }. Returns { k (the zoom now), margin (page pixels), size(), setSize(id), setMargin(id), sizes(), refresh() }.
// `refresh` is called when the screen's width changes (a size not offered there stops being used); a `hextable-ui` event on window says something changed.
export function initUiScale(prefs, doc = document, win = window) {
  const root = doc.documentElement, body = doc.body;
  const read = (key) => { try { return prefs.get(key); } catch { return null; } };
  const st = { k: 1, id: 'normal', margin: 'none', edge: { t: 0, r: 0, b: 0, l: 0 } };
  const api = {
    get k() { return st.k; }, get id() { return st.id; }, get marginId() { return st.margin; }, get edge() { return st.edge; },
    sizes: () => sizesFor(win.innerWidth),
    setSize(id) { if (SIZES.some((s) => s.id === id)) { prefs.set(KEY.size, id); api.refresh(); } },
    setMargin(id) { if (MARGINS.some((m) => m.id === id)) { prefs.set(KEY.margin, id); api.refresh(); } },
    saved: () => ({ size: SIZES.some((s) => s.id === read(KEY.size)) ? read(KEY.size) : 'normal', margin: marginId(read(KEY.margin)) }),
    refresh(force = false) {
      const w = win.innerWidth, h = win.innerHeight, saved = api.saved(), id = sizeId(saved.size, w), k = scaleOf(id), edge = edgePx(saved.margin, w, h);
      const same = id === st.id && saved.margin === st.margin && edge.t === st.edge.t && edge.l === st.edge.l;
      Object.assign(st, { id, k, margin: saved.margin, edge });
      if (same && !force) return;
      // Normal leaves no attribute, so a page at Normal is exactly the page as it was; the zoom rules of style.css wait for `data-ui`.
      if (id === 'normal') delete body.dataset.ui; else body.dataset.ui = id;
      // The margin as the rules inside a zoomed root read it: page pixels over the zoom (they are multiplied by it again).
      for (const [s, v] of Object.entries(edge)) root.style.setProperty(`--edge-${s}`, v ? `${inRoot(v, k)}px` : '0px');
      win.dispatchEvent(new CustomEvent('hextable-ui', { detail: { id, k, margin: saved.margin, edge } }));
    },
  };
  api.refresh();
  let wlast = win.innerWidth;
  win.addEventListener('resize', () => { if (win.innerWidth !== wlast) { wlast = win.innerWidth; api.refresh(true); } });
  return api;
}
