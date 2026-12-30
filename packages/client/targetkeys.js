// #1839 (docs/specs/keyboard.md, "A turn by keys"): choosing a target with the keyboard. An attack, an action or a spell that is armed lights the creatures it may be aimed at;
// V and C go through them in a steady order, the one chosen is marked (a ring and a word on its label, not a colour alone) and named in the hint bar, and Enter does what a tap on it does.
// Pure: the page lends the grid's geometry and where things stand, and says what a tap on the marked one would say. Nothing here decides a rule.
import { solidBetween } from './shared/walls.js';

// The lit creatures in the order the keys go through them: nearest to `from` first (in the grid's own distance), those as near as each other going round clockwise from north
// (the way the board is drawn: x east, z south), then by id, so the order is the same whoever asks and does not change while nothing moves. `posOf(id)` is `{ q, r }` or null (such a creature is left out).
export function orderTargets(G, from, ids, posOf) {
  const o = G.toWorld(from), ang = (p) => { const w = G.toWorld(p), a = Math.atan2(w.x - o.x, -(w.z - o.z)); return a < 0 ? a + 2 * Math.PI : a; };
  const rows = [];
  for (const id of ids) { const p = posOf(id); if (p) rows.push({ id: String(id), d: G.dist(from, p), a: ang(p) }); }
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  rows.sort((x, y) => x.d - y.d || (near(x.a, y.a) ? 0 : x.a - y.a) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return rows.map((r) => r.id);
}

// The creature to mark after a press: `dir` +1 (V) or -1 (C) from `mark` (an id or null), round the order and back to its start. With no mark yet V takes the first and C the last.
// Null when there is nobody to mark.
export function stepMark(order, mark, dir) {
  if (!order.length) return null;
  const at = order.indexOf(mark == null ? null : String(mark));
  if (at < 0) return dir < 0 ? order.at(-1) : order[0];
  return order[(at + (dir < 0 ? -1 : 1) + order.length) % order.length];
}

// The mark `{ id, aim, turn, sel }` as it stands after the page is drawn again: kept while the same creature is still lit, the same aim is armed, it is the same turn and the same creature is selected;
// gone otherwise (the aim put away, the turn changed, the creature no longer lit). `now` is `{ lit, aim, turn, sel }`.
export function keepMark(mark, now) {
  if (!mark) return null;
  return mark.aim === now.aim && mark.turn === now.turn && mark.sel === now.sel && now.lit.includes(mark.id) ? mark : null;
}

// What the hint bar says of the marked creature, with what a tap on it would say: `{ name, feet, cover, why, friend }` (`why` the engine's own refusal, `friend`: it is no foe and a tap asks first, `taken`: it was chosen and the die waits).
// `touch` (#1874): the last thing used was a finger, which has no Enter: it taps the creature (or the die).
export function markWords({ name, feet, cover, why, friend, taken, touch = false }) {
  const far = Number.isFinite(feet) ? `, ${feet} ft` : '';
  const head = `Marked: ${name}${far}${cover ? `, ${cover}` : ''}`, says = String(why ?? '').replace(/\.$/, '');
  if (taken) return touch ? `${head}. Tap the die to cast it.` : `${head}. Enter casts, V or C mark another.`;
  if (why) return touch ? `${head}. A tap would say: ${says}.` : `${head}. Enter would say: ${says}.${solidBetween(says) ? ' V for the next foe.' : ''}`;       // #1924 (2): the first V can mark a foe behind a wall, and Enter then only repeats that: the words say V goes on (words only; the order of V is as it was)
  if (friend) return touch ? `${head}. Not an enemy: a tap asks first.` : `${head}. Not an enemy: Enter asks first.`;
  return touch ? `${head}. Tap it to take it.` : `${head}. Enter takes it.`;
}

// The key a mark is tied to: the aim that is armed. Another aim (or none) puts the mark away.
export const aimKey = (mode) => (mode && mode.kind !== 'move' ? `${mode.kind}:${mode.id ?? mode.name ?? ''}` : '');
