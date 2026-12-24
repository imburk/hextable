// The shop areas of a map (docs/specs/shops.md, Decision 4 "The shop area", Decision 8 "On the map"; #2125): what the map editor's Shop area
// brush makes of the map's `areas`, and the outlines drawn on the map in play. Pure: the editor sends the lists as `mapEdit`'s `areas` (which
// takes the whole list, and the engine checks it), and app.js gives the outlines to the renderer (`setAreas`).
import * as Gr from './shared/grid.js';

export const areasOf = (map) => (Array.isArray(map?.areas) ? map.areas : []);
export const areaById = (areas, id) => areas.find((a) => a.id === id) ?? null;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'x';
// Only the cells that are tiles of the level, each once: the linter takes no others.
const tilesOnly = (map, level, cells) => { const t = map.levels.find((l) => l.id === level)?.tiles ?? {}; return [...new Set(cells)].filter((k) => Object.hasOwn(t, k)); };

// Each of these gives the next whole `areas` list and changes nothing it is given.
// `taken`: ids that may not be used again though no area has them now: a store points at an area by id, so a new area must not become the
// place of a store that lost its own, or that stands on another map.
export function makeArea(map, areas, { name, level, cells }, taken = []) {
  const hexes = tilesOnly(map, level, cells), called = String(name ?? '').trim();
  if (!called || !hexes.length) return null;
  const used = new Set([...areas.map((a) => a.id), ...taken]), base = `a-${slug(called)}`;
  let id = base, n = 2; while (used.has(id)) id = `${base}-${n++}`;
  return { id, areas: [...areas, { id, name: called, level, hexes }] };
}
export const paintCells = (map, areas, id, cells) => areas.map((a) => (a.id === id ? { ...a, hexes: [...new Set([...a.hexes, ...tilesOnly(map, a.level, cells)])] } : a));
// An area with no cell left is no area.
export const rubOut = (areas, id, cells) => { const gone = new Set(cells); return areas.map((a) => (a.id === id ? { ...a, hexes: a.hexes.filter((k) => !gone.has(k)) } : a)).filter((a) => a.hexes.length); };
export const renameArea = (areas, id, name) => { const called = String(name ?? '').trim(); return called ? areas.map((a) => (a.id === id ? { ...a, name: called } : a)) : areas; };
export const removeArea = (areas, id) => areas.filter((a) => a.id !== id);
// The brush, as the Rooms brush works: a stroke that starts on a cell of the area rubs out, any other paints.
export const brushArea = (map, areas, id, cells, from) => (areaById(areas, id)?.hexes.includes(from) ? rubOut(areas, id, cells) : paintCells(map, areas, id, cells));

// The whole list goes with every change, so a second stroke made before the table has answered the first must be built on the first, not on the
// map as it still is. `now(map)` is the list to build on: the last one sent, until the map shows it, shows something nobody here sent (an undo,
// a refusal followed by another edit), or `wait` ms have passed (it was refused).
export function sentAreas({ wait = 4000, clock = () => Date.now() } = {}) {
  let was = [], last = null, at = 0;
  const now = (map) => {
    const is = JSON.stringify(areasOf(map));
    if (last && (is === JSON.stringify(last) || !was.includes(is) || clock() - at > wait)) last = null;
    if (!last) was = [];
    return last ?? areasOf(map);
  };
  return { now, sent(map, list) { const base = now(map); was.push(JSON.stringify(last ? base : areasOf(map))); last = list; at = clock(); }, forget() { last = null; was = []; } };
}

// ---------- the outline ----------
// The sides of the area that face out of it, each once: { a, b, at } with the two ends in map feet and the cell it belongs to, on hexes and
// squares alike. `z` is the height the cell's floor stands at. `by`: the tile of the same level across the side, if there is one (a floor drawn a little higher would hide the line).
export function boundary(map, { level, hexes }) {
  const G = Gr.gridOf(map), l = map.levels.find((x) => x.id === level), mine = new Set(hexes), out = [];
  if (!l) return out;
  for (const k of mine) {
    const h = Gr.parse(k), at = { q: h.q, r: h.r, z: l.z + (l.tiles[k]?.h ?? 0) };
    G.DIRS.slice(0, G.EDGES).forEach(([dq, dr], e) => {
      const n = { q: h.q + dq, r: h.r + dr }, t = l.tiles[Gr.col(n)];
      if (mine.has(Gr.col(n))) return;
      const [a, b] = G.edgeSegment(h, e);
      out.push({ a, b, at, ...(t ? { by: { ...n, z: l.z + (t.h ?? 0) } } : {}) });
    });
  }
  return out;
}
// The cell of an area nearest its middle: where the map is panned to.
export function middleOf(map, { hexes }) {
  const G = Gr.gridOf(map), at = hexes.map((k) => { const h = Gr.parse(k); return { h, c: G.center(h) }; });
  if (!at.length) return null;
  const mx = at.reduce((n, a) => n + a.c[0], 0) / at.length, my = at.reduce((n, a) => n + a.c[1], 0) / at.length, far = (a) => Math.hypot(a.c[0] - mx, a.c[1] - my);
  const { q, r } = at.reduce((b, a) => (far(a) < far(b) - 1e-9 ? a : b)).h;
  return { q, r };
}
const isShown = (shop) => shop.shown === 'all' || (Array.isArray(shop.shown) && shop.shown.length > 0);
// What this viewer has outlined on the map in play: [{ key, level, hexes, name, dashed }]. The DM (sent the state itself): every area, with the
// names of the stores that stand in it, dashed while none of them is shown to a player; one with no store carries its own name. A player: only the
// cells sent with each shop (`area`), under the store's name; stores in one and the same place share an outline. The map never says more to a player.
export function areasSeen(state, dm) {
  const map = state?.map, shops = Array.isArray(state?.shops) ? state.shops : [];
  if (!map || map.holding) return [];
  if (dm) return areasOf(map).map((a) => {
    const here = shops.filter((s) => s.kind === 'store' && s.at?.area === a.id), on = here.filter(isShown);
    const name = here.length ? [...on.map((s) => s.name), ...here.filter((s) => !isShown(s)).map((s) => (on.length ? `${s.name} (not shown)` : s.name))].join(', ') : a.name;
    return { key: `a:${a.id}`, level: a.level, hexes: a.hexes, name, ...(on.length && on.length < here.length ? { shown: on.map((s) => s.name).join(', ') } : {}), dashed: !on.length };       // `shown`: the name for a DM who looks as the players do
  });
  const by = new Map();
  for (const s of shops) {
    if (!s.area?.hexes?.length) continue;
    const key = `${s.area.level}|${[...s.area.hexes].sort().join(' ')}`, had = by.get(key);
    if (had) had.name += `, ${s.name}`; else by.set(key, { key: `s:${s.id}`, level: s.area.level, hexes: s.area.hexes, name: s.name, dashed: false });
  }
  return [...by.values()];
}
// The same with their sides, as the renderer's `setAreas` takes them.
export const outlines = (state, dm) => areasSeen(state, dm).map(({ hexes, ...a }) => ({ ...a, sides: boundary(state.map, { level: a.level, hexes }) })).filter((a) => a.sides.length);
