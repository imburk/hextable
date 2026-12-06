// Naming Earthquake's fissures as it is cast (issue #1408; engine #1403, docs/specs/rules-expansion.md "Build notes: #1403, Earthquake's fissures"; client: docs/specs/table-ui.md "Naming Earthquake's fissures").
// Once the circle's centre is chosen (the ordinary area aim) the caster may name up to six fissures: a tap on one cell of the circle's edge, then another, is one fissure, drawn as the 10-foot band the engine
// would open between them. Done sends the cast with the fissures named (a half-named one is left out); Skip sends it with none. Pure: plain data in, plain data out; it decides no rule. Which cells are an
// edge, what a band covers and what a cast may name are the rules package's own (`onEdge`, `fissureBand`, `FISSURES`, `namedFissures`), and the engine still refuses what it will not take, in its own words.
import { areaHexes } from './shared/engine.js';       // first: the engine is the entry the rules' older import cycles are safe from
import { key as cellKey, col as cellCol } from './shared/grid.js';
import { onEdge, fissureBand, FISSURES, namedFissures } from './shared/zones.js';
import { tileSent } from './shared/vision.js';
import { surfaces } from './shared/space.js';

// The spell lets its caster name fissures (its zone says `fissures: true`) and has an area to name them in.
export const isFissureSpell = (sp) => sp?.def?.zone?.fissures === true && !!sp.area;
export const fissureMost = FISSURES.most;
export const newFissures = () => ({ list: [], from: null });
const same = (a, b) => !!a && !!b && a.q === b.q && a.r === b.r;
const pt = (h) => ({ q: h.q, r: h.r });

// The circle and its edge, as the engine reads them for this caster: `cells` the circle's cells (a Set of "q,r"), `edge` those of them with a neighbour outside it. A player is offered only ground the party
// has explored (the engine's own rule: `tileSent`), so what is an edge to a player is where explored ground ends; the DM's is the circle's real edge. `G` is the map's grid.
export function fissureEdge(S, e, sp, aim, G, { player = false } = {}) {
  if (!aim || !e) return { cells: new Set(), edge: [] };
  let hexes = areaHexes(S, e, sp, aim);
  const sent = (c) => surfaces(S.map, c).some((sf) => tileSent(S, sf.level.id, c));
  if (player) hexes = hexes.filter(sent);
  const cells = new Set(hexes.map(cellCol));
  return { cells, edge: hexes.filter((h) => onEdge(G, cells, h)).map(pt), sent: player ? sent : null };
}

// The state after a tap on `hex`. `st` is { list, from }; `edge` is the list of edge cells offered. The first tap on an edge cell is a fissure's start (the same cell again takes it back); the next is its end.
// A tap on a cell that is no edge changes nothing and says why. `why` is empty when the tap did something.
export function fissureTap(st, hex, edge) {
  const h = pt(hex);
  if (!edge.some((c) => same(c, h))) return { st, why: 'Tap a lit space on the edge of the circle, or Done.' };
  if (st.from) {
    if (same(st.from, h)) return { st: { list: st.list, from: null }, why: '' };
    return { st: { list: [...st.list, { from: pt(st.from), to: h }], from: null }, why: '' };
  }
  if (st.list.length >= fissureMost) return { st, why: `${fissureMost} fissures is the most. Undo the last one, or tap Done.` };
  return { st: { list: st.list, from: h }, why: '' };
}
// Take back the last thing named: a start waiting for its end, else the last whole fissure.
export const fissureUndo = (st) => (st.from ? { list: st.list, from: null } : { list: st.list.slice(0, -1), from: null });
export const fissureBegun = (st) => !!st && (st.list.length > 0 || !!st.from);
// What the cast carries: the whole fissures only, and nothing at all when none is named.
export const fissureArgs = (st) => (st?.list?.length ? { fissures: st.list.map((f) => ({ from: pt(f.from), to: pt(f.to) })) } : {});

// The cells to light: the band of each whole fissure (the engine's own), and the start of one waiting for its end. Keys "q,r".
export function fissureKeys(st, cells, G) {
  const out = new Set();
  for (const f of st?.list ?? []) for (const h of fissureBand(G, cells, f.from, f.to)) out.add(cellKey(h));
  if (st?.from) out.add(cellKey(st.from));
  return [...out];
}
// The engine's own words for what it would refuse in these fissures, or '' (the rules' check, on the circle's cells as the engine reads them).
export function fissureProblem(G, cells, st, name, sent = null) {
  if (!st?.list?.length) return '';
  const r = namedFissures(G, cells, fissureArgs(st).fissures, name, sent);
  return r.problem ?? '';
}
export function fissureWords(name, st, why = '') {
  if (why) return `${name}: ${why}`;
  const n = st.list.length, next = Math.min(n + 1, fissureMost);
  if (n >= fissureMost && !st.from) return `${name}: ${n} fissures named, the most. Undo last, or tap Done`;
  if (st.from) return `${name}: fissure ${next} of up to ${fissureMost}: tap the edge space where it ends`;
  if (n) return `${name}: ${n} fissure${n === 1 ? '' : 's'} named. Fissure ${next} of up to ${fissureMost}: tap an edge space where it starts, or Done`;
  return `${name}: fissure 1 of up to ${fissureMost}: tap an edge space where it starts, or Done / Skip to open none. Tap the centre again to cast`;
}

// The two buttons beside Done in the hint bar, made here and put before the Done button. `host` is the bar, `before` the Done button.
export function mountFissureBar(host, before, { onUndo, onSkip }) {
  const bar = document.createElement('span');
  bar.id = 'fissure-bar'; bar.hidden = true;
  const mk = (id, text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.textContent = text; b.addEventListener('click', fn); bar.append(b); return b; };
  const undo = mk('fissure-undo', 'Undo last', onUndo), skip = mk('fissure-skip', 'Skip', onSkip);
  host.insertBefore(bar, before);
  return { show(on, { canUndo = false } = {}) { bar.hidden = !on; undo.disabled = !canUndo; } };
}
