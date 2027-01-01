// "Fight here" (docs/specs/travel.md, Decision 7 and "The screens"; #2177): what the chooser lists, the foes named on it, what a check on a journey found, and the action a choice sends.
// Pure: atlas.js draws from it and sends. All of it is the DM's: it reads the DM's world and journey, which no player is sent.
import { MONSTERS } from './shared/content/index.js';
import { goingWith } from './shared/places.js';
import { WORLD_LIMITS } from './shared/worldpack.js';
import { findMonsters } from './spawnfind.js';

const TERRAIN_WORDS = { arctic: 'snow and ice', coastal: 'the coast', desert: 'desert', forest: 'forest', grassland: 'grassland', hill: 'hills', mountain: 'mountains', swamp: 'swamp', underdark: 'underground', urban: 'town streets', waterborne: 'open water' };
export const terrainWords = (t) => TERRAIN_WORDS[t] ?? t ?? '';

// ---------- foes ----------
export const foeName = (id) => MONSTERS[id]?.name ?? String(id).replace(/-/g, ' ');
export const foesText = (list) => list.map((f) => `${foeName(f.monster)} \u00d7 ${f.count ?? 1}`).join(', ');
// Monsters by name or kind, those whose name begins as typed first.
export function searchFoes(query, most = 5) {
  const q = String(query).trim().toLowerCase(); if (!q) return [];
  const rank = (m) => { const n = m.name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : 2; };
  return findMonsters(Object.entries(MONSTERS).map(([id, m]) => ({ id, name: m.name, type: m.type })), { query: q }).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, most);
}
// One more of a monster. A row's count in dice ("1d4+1") is left as the table has it.
export function addFoe(list, id) {
  const i = list.findIndex((f) => f.monster === id);
  if (i >= 0) return stepFoe(list, i, 1);
  return list.length < WORLD_LIMITS.foes ? [...list, { monster: id, count: 1 }] : list;
}
// `by` -1 at one, or on dice, takes it off the list.
export function stepFoe(list, i, by) {
  const f = list[i]; if (!f) return list;
  const n = typeof f.count === 'string' ? (by > 0 ? f.count : 0) : Math.min(WORLD_LIMITS.foeCount, (f.count ?? 1) + by);
  return n === 0 ? list.filter((x, k) => k !== i) : list.map((x, k) => (k === i ? { ...x, count: n } : x));
}

// ---------- those already there ----------
// Creatures that go only together (a mount and its rider, a master and its companion) as one group each, the one the others go with first.
function linked(list) {
  const of = new Map(list.map((e) => [e.id, [e]]));
  const join = (a, b) => { const x = of.get(a), y = of.get(b); if (x && y && x !== y) for (const e of y) { x.push(e); of.set(e.id, x); } };
  for (const e of list) { join(e.id, e.riding?.on); join(e.id, e.bond?.to); }
  return [...new Set(list.map((e) => of.get(e.id)))].map((g) => {
    const ids = new Set(g.map((e) => e.id)), head = g.find((e) => !ids.has(e.riding?.on) && !ids.has(e.bond?.to)) ?? g.find((e) => e.rider) ?? g[0];
    return [head, ...g.filter((e) => e !== head)];
  });
}
// Who of the place in play would come along (`take`, #2405), in those groups, each ticked or not as one: each creature there that is up and neither of the party nor going with it (`who`, the party's group; all of it without), and on a navigation map one at the fight's pin or at
// none. Nobody where the map in play is a battle map (the deck of a vessel: its crew stays).
export function takeable(S, choices, who = null) {
  if (!choices || !S.map?.holding) return [];
  const here = S.entities, set = [...(who ?? Object.values(here).filter((e) => e.side === 'party').map((e) => e.id)), ...(S.journey?.travellers ?? []).filter((id) => Object.hasOwn(here, id))];
  const gone = goingWith(here, set).ids ?? new Set(set), pin = (id) => (S.journey ? null : S.world?.at?.[id] ?? null);
  // Not those that hold on to a hero, in this fight or not (a horse a hero at another pin rides), nor a living companion of a master that is dead or who rides it: the engine would bring the hero, or refuse.
  const held = new Set(linked(Object.values(here)).filter((g) => g.some((e) => e.side === 'party' || gone.has(e.id) || (!e.dead && here[e.bond?.to]?.dead))).flat().map((e) => e.id));
  return linked(Object.values(here).filter((e) => e.side !== 'party' && !e.dead && !held.has(e.id))).filter((g) => g.some((e) => [null, choices.pin].includes(pin(e.id))));
}
// Whether a group of `takeable` starts ticked: on a navigation map one with no pin, or only at another, does not (#2409). The road and a scene map have no pins.
export function startsTicked(S, choices, group) {
  if (S.journey || S.world?.nodes?.[S.place]?.kind !== 'nav') return true;
  return group.some((e) => { const pin = S.world.at?.[e.id] ?? null; return pin !== null && pin === choices.pin; });
}
export const takeName = ([head, ...rest]) => (rest.length ? `${head.name}, with ${rest.map((e) => e.name).join(' and ')}` : head.name);
export const takesText = (groups) => `Takes along: ${groups.map(takeName).join(groups.some((g) => g.length > 1) ? '; ' : ', ') || 'nobody'}`;

// ---------- the maps ----------
const BOUND_MARKS = { place: 'the map at this pin', aboard: 'the deck they are on', map: 'set for this spot' };
// The engine's `fightChoices` as the card lists it: the maps of the spot, then the ready maps that suit the ground, then the rest. `key` names a row's button.
export function groundRows(choices) {
  const bound = choices.bound.map((b) => ({ key: b.kind === 'map' ? `map:${b.bound}` : b.kind, entry: b, name: b.name, mark: BOUND_MARKS[b.kind] }));
  const stock = choices.stock.map((m) => ({ key: `stock:${m.stock}`, entry: { kind: 'stock', ...m }, name: m.name, mark: m.fits ? `fits ${terrainWords(choices.terrain)}` : '' }));
  return { bound, fitting: stock.filter((r) => r.entry.fits), others: stock.filter((r) => !r.entry.fits) };
}

// ---------- drawn now ----------
// A blank battle map of either grid, for the DM to paint the spot (Decision 7, 3). The map itself is the caller's: the editor's `blankMap`.
export const DRAWN_ROWS = [{ grid: 'hex', name: 'Blank hex map' }, { grid: 'square', name: 'Blank square map' }].map((r) => ({ ...r, key: `drawn:${r.grid}` }));

// ---------- the action ----------
// `foes`: the DM's own list, or null: as the check found them, or the table's row `row`. `shown`: how many kinds of foe the card lists. `how`: 'start', 'talk' (set down, no fight yet) or 'hidden'.
// `close`: the foes stand close (an ambush), not at the distance rolled or the map's far side.
// A map drawn now (`entry.kind` 'drawn', with its `map`) is not painted yet: nothing starts on it, and 'start' reads as 'talk'.
// `take`: the ids of those there who come along (`takeable`). Nobody is taken to the deck they stand on.
export function fightAction(entry, { journey = false, who = null, foes = null, row = null, shown = 0, how = 'start', close = false, take = [] } = {}) {
  const map = entry.kind === 'stock' ? { stock: entry.stock } : entry.kind === 'map' ? { bound: entry.bound } : entry.kind === 'drawn' ? { map: entry.map } : {};
  // On a journey an empty list says "none", or the engine would set down what the check found.
  const list = foes !== null ? (foes.length || journey ? { foes } : {}) : row !== null ? { row } : {};
  const along = take.length && entry.kind !== 'aboard' ? { take } : {}, any = shown || along.take;
  // 'hidden' hides the foes named: those taken along stay as they are.
  const first = !any ? {} : how === 'talk' || (entry.kind === 'drawn' && how !== 'hidden') ? { start: false } : how === 'hidden' ? (shown ? { hidden: true } : { start: false }) : {};
  const near = any && close ? { close: true } : {};
  // The pin's own battle map is gone into with `enter`, which takes the same (#2412).
  if (entry.kind === 'place') return { type: 'enter', pin: entry.pin, ...(who ? { who } : {}), ...(list.foes?.length ? list : {}), ...along, ...first, ...near };
  return journey ? { type: 'journeyFight', ...map, ...list, ...along, ...first, ...near } : { type: 'nodeAdd', node: { site: true }, ...map, ...(who ? { who } : {}), ...list, ...along, ...first, ...near };
}

// ---------- a check on the way ----------
const tableOf = (S, id) => (S.world?.tables ?? []).find((t) => t?.id === id) ?? null;
const rollText = ([a, b]) => (a === b ? `${a}` : `${a} to ${b}`);
// How the journey stands for the DM, or null when it is simply under way:
//   { kind: 'wayside' }                      off the road, at the place of a fight
//   { kind: 'fought' }                       a fight aboard the vessel
//   { kind: 'fight' | 'scene', text, foes }  a check found this
//   { kind: 'check', table, rows }           the DM's own roll: `rows` are those with foes, each { row, roll, text, foes }
export function stopOf(S) {
  const j = S.journey; if (!j) return null;
  if (j.wayside) return { kind: 'wayside' };
  if (!['fight', 'scene', 'check'].includes(j.stopped)) return null;
  const t = tableOf(S, j.found?.table ?? (S.world?.routes ?? []).find((r) => r.id === j.route)?.encounters?.table);
  if (j.stopped === 'check') {
    const rows = (t?.rows ?? []).map((r, row) => ({ row, roll: rollText(r.range), text: r.text ?? 'An encounter.', foes: r.foes ?? [] })).filter((r) => r.foes.length);
    return { kind: 'check', table: t ? { name: t.name, die: t.die } : null, rows };
  }
  if (!j.found) return { kind: 'fought' };
  const row = t?.rows?.[j.found.row];
  return { kind: j.stopped, text: row?.text ?? null, foes: row?.foes ?? [] };
}
// The foes the chooser lists: the DM's own, or the row's, or what the check found.
export function foesShown(S, { foes = null, row = null } = {}) {
  if (foes !== null) return foes;
  const j = S.journey; if (!j) return [];
  if (row !== null) return tableOf(S, (S.world?.routes ?? []).find((r) => r.id === j.route)?.encounters?.table)?.rows?.[row]?.foes ?? [];
  return j.found ? tableOf(S, j.found.table)?.rows?.[j.found.row]?.foes ?? [] : [];
}
