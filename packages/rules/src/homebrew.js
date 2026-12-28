// Which creatures carry a homebrew monster's block (#457; docs/specs/homebrew.md, the build notes on #457). Pure, and it imports nothing, so
// any module of the rules may use it. Homebrew is told by the id, which the strict linter makes begin `hb-` for every entry of a pack.
export const hbId = (id) => typeof id === 'string' && id.startsWith('hb-');
// Does this creature carry a homebrew monster's block: made from one (`tpl`) or in the form of one (`form.block`)?
export const homebrewBlock = (e) => !!e && (hbId(e.tpl) || hbId(typeof e.form === 'string' ? e.form : e.form?.block));
// The field a `save` event gets for the creature whose Difficulty Class it is, when that creature carries a homebrew block: `src`. The DC is a
// number of the block, so view.js tells it to the player who runs that creature and to no other. Nothing for any other creature, a trap or
// the DM: an event is then as it always was. `fx` (a lasting effect or a zone, by id) is the effect this save belongs to: one made by a
// homebrew creature remembers it (`hbSrc`, durations.js, startEffect), so that its saves still name their source when the creature no longer
// carries the block (its form ended) or is no longer on the map.
export const srcOf = (s, id, fx) => {
  if (typeof id !== 'string') return {};
  if (homebrewBlock(s.entities[id])) return { src: id };
  return typeof fx === 'string' && (s.effects ?? []).some((x) => x.id === fx && x.hbSrc?.id === id) ? { src: id } : {};
};

// ---------- a companion that came with a character (homebrew.md, Decision 4; B8) ----------
// The game keeps who brought what, `state.brought`: { entity id of a character: [monster ids] } (`admit` writes it), so undo, redo, rewind, a save and an export carry it.
// `masters`: { monster id: [entity ids of the characters it came with] }, for each of `monsters`, the monsters of a table's guest store; null when there is none.
export function mastersIn(state, monsters) {
  if (!monsters.length) return null;
  const brought = Object.entries(state.brought ?? {});
  return Object.fromEntries(monsters.map((id) => [id, brought.filter(([, list]) => list.includes(id)).map(([hero]) => hero)]));
}
// Only its master may make one of them: the master
// in that form, or a creature bonded to the master. Every creature of the game, of the place in play and the parked ones, that is one or in the form of one:
export function madeOf(state, masters) {
  const out = new Map();
  for (const place of [state, ...Object.values(state.parked ?? {})]) for (const e of Object.values(place?.entities ?? {})) {
    for (const id of [e?.tpl, typeof e?.form === 'string' ? e.form : e?.form?.block]) if (typeof id === 'string' && Object.hasOwn(masters, id)) out.set(`${e.id} ${id}`, { e, id });
  }
  return out;
}
// Whether the state has made one, since `before` (a `madeOf`), for anyone else. One already there may be released, re-bonded or moved.
export const madeByStranger = (state, masters, before) => [...madeOf(state, masters)].some(([key, { e, id }]) => !before.has(key) && !masters[id].includes(e.id) && !masters[id].includes(e.bond?.to));
